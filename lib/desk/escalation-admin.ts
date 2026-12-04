/**
 * Editing the escalation ladders (Module 60): each step's time, who it tells,
 * and which step escalates. Operating rules administrators (`settings.operations`:
 * the COO and the Director of Virtual Operations by default, client:
 * "operational escalations"). Every change is audited, before and after.
 *
 * Changes apply from the next check. A request already past a step stays past
 * it: moving a step later doesn't send it again.
 */
import { Prisma, type DeskEscalationStep, type EscalationLadder, type PrismaClient } from '@prisma/client';
import { DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform } from './agency-setup';
import { recordAudit } from './audit';
import { ESCALATION_LADDERS } from './escalation-ladder';
import {
  ESCALATION_EXPIRING_DAYS, LADDER_DESCRIPTIONS, LADDER_LABELS, POSITION_PREFIX, RELATIONAL_LABELS, RELATIONAL_RECIPIENTS, whenLabel,
} from './escalation-view';

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

const ADMIN = ['settings.operations'] as const;
/** Earliest and latest a step may be: 5 business days before, 20 after (business minutes). */
export const STEP_MIN_MINUTES = -5 * 8 * 60;
export const STEP_MAX_MINUTES = 20 * 8 * 60;
export const STEPS_PER_LADDER_MAX = 10;
export const RECIPIENTS_PER_STEP_MAX = 10;
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);
const notFound = () => new DeskAccessError(404, 'Not found');
const CHANGED_ELSEWHERE = 'Someone else just changed this. Reload and try again.';

const isLadder = (v: unknown): v is EscalationLadder => typeof v === 'string' && (ESCALATION_LADDERS as string[]).includes(v);

async function inTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2034' || err.code === 'P2002')) throw conflict(CHANGED_ELSEWHERE);
    throw err;
  }
}

/** Who a step may tell: the three relations, then every active position. */
async function recipientChoices(db: Db) {
  const positions = await db.deskPosition.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { code: true, name: true } });
  return [
    ...RELATIONAL_RECIPIENTS.map((key) => ({ key, label: RELATIONAL_LABELS[key], group: 'On the request' })),
    ...positions.map((p) => ({ key: `${POSITION_PREFIX}${p.code}`, label: p.name, group: 'Everyone holding' })),
  ];
}

/** The three ladders and their steps, with who each step tells, in words. */
export async function getEscalationSetup(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, ADMIN);
  const [steps, choices, allPositions] = await Promise.all([
    db.deskEscalationStep.findMany({ orderBy: [{ ladder: 'asc' }, { minutes: 'asc' }] }),
    recipientChoices(db),
    db.deskPosition.findMany({ select: { code: true, name: true } }),
  ]);
  const label = new Map<string, string>([...choices.map((c) => [c.key, c.label] as const), ...allPositions.map((p) => [`${POSITION_PREFIX}${p.code}`, `${p.name} (switched off)`] as const).filter(([k]) => !choices.some((c) => c.key === k))]);
  return {
    expiringDays: ESCALATION_EXPIRING_DAYS,
    recipients: choices,
    ladders: ESCALATION_LADDERS.map((ladder) => {
      const own = steps.filter((s) => s.ladder === ladder);
      return {
        ladder, label: LADDER_LABELS[ladder], description: LADDER_DESCRIPTIONS[ladder],
        // An empty urgent or expiring ladder follows the standard one.
        followsStandard: ladder !== 'STANDARD' && own.length === 0,
        steps: own.map((s) => ({
          id: s.id, minutes: s.minutes, when: whenLabel(s.minutes), escalates: s.escalates,
          recipients: s.recipients.map((key) => ({ key, label: label.get(key) ?? key })),
        })),
      };
    }),
  };
}

export interface StepInput { id?: unknown; ladder?: unknown; minutes?: unknown; recipients?: unknown; escalates?: unknown }
type Values = { minutes: number; recipients: string[]; escalates: boolean };
const describe = (s: Values & { ladder: EscalationLadder }) => ({ ladder: s.ladder, minutes: s.minutes, recipients: s.recipients, escalates: s.escalates });

async function parse(db: Db, input: StepInput, current?: DeskEscalationStep): Promise<Values> {
  const minutes = input.minutes === undefined && current ? current.minutes : input.minutes;
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < STEP_MIN_MINUTES || minutes > STEP_MAX_MINUTES) {
    throw bad('Choose when the step is sent: up to 40 business hours before the due time, or up to 160 after.');
  }
  const recipients = input.recipients === undefined && current ? current.recipients : input.recipients;
  if (!Array.isArray(recipients) || !recipients.length) throw bad('Choose who the step tells.');
  if (recipients.length > RECIPIENTS_PER_STEP_MAX || recipients.some((r) => typeof r !== 'string')) throw bad('Choose who the step tells.');
  const unique = [...new Set(recipients as string[])];
  const allowed = new Set((await recipientChoices(db)).map((c) => c.key));
  // A switched-off position already on the step may stay; a new one must be active.
  const kept = new Set(current?.recipients ?? []);
  const unknown = unique.find((r) => !allowed.has(r) && !kept.has(r));
  if (unknown) throw bad(unknown.startsWith(POSITION_PREFIX) ? 'That position is switched off or doesn\'t exist.' : 'Choose who the step tells.');
  const escalates = input.escalates === undefined ? current?.escalates ?? false : input.escalates;
  if (typeof escalates !== 'boolean') throw bad('Choose whether this step escalates the request.');
  if (escalates && minutes < 0) throw bad('Only a step at or after the due time can escalate the request.');
  return { minutes, recipients: unique, escalates };
}

const audit = (tx: Tx, scope: DeskScope, ctx: GuardContext, id: string, metadata: Record<string, unknown>) => recordAudit(tx, {
  actor: { id: scope.userId, role: scope.role }, action: 'escalation_step.changed', entityType: 'DeskEscalationStep', entityId: id,
  metadata, ip: ctx.ip, userAgent: ctx.userAgent,
});

/** Only one step per ladder escalates: choosing another one moves it. */
async function moveEscalation(tx: Tx, scope: DeskScope, ctx: GuardContext, ladder: EscalationLadder, except: string) {
  const others = await tx.deskEscalationStep.findMany({ where: { ladder, escalates: true, id: { not: except } } });
  for (const o of others) {
    await tx.deskEscalationStep.update({ where: { id: o.id }, data: { escalates: false, updatedById: scope.userId } });
    await audit(tx, scope, ctx, o.id, { from: describe(o), to: describe({ ...o, escalates: false }) });
  }
}

/** Adds a step to a ladder, or edits one when `id` is given. Returns its id. */
export async function saveEscalationStep(db: Db, scope: DeskScope, input: StepInput, ctx: GuardContext = {}): Promise<{ id: string }> {
  assertDeskPlatform(scope, ADMIN);
  const taken = (ladder: EscalationLadder, minutes: number, except?: string) =>
    db.deskEscalationStep.findFirst({ where: { ladder, minutes, ...(except ? { id: { not: except } } : {}) }, select: { id: true } });

  if (input.id !== undefined) {
    if (!isObjectId(input.id)) throw notFound();
    const id = input.id;
    const current = await db.deskEscalationStep.findUnique({ where: { id } });
    if (!current) throw notFound();
    if (input.ladder !== undefined && input.ladder !== current.ladder) throw bad('A step stays on its ladder. Add a new one to the other ladder instead.');
    const values = await parse(db, input, current);
    if (JSON.stringify(describe({ ...current, ...values })) === JSON.stringify(describe(current))) return { id };
    if (await taken(current.ladder, values.minutes, id)) throw conflict('That ladder already has a step at that time. Edit that one instead.');
    await inTransaction(db, async (tx) => {
      const { count } = await tx.deskEscalationStep.updateMany({ where: { id, updatedAt: current.updatedAt }, data: { ...values, updatedById: scope.userId } });
      if (count !== 1) throw conflict(CHANGED_ELSEWHERE);
      if (values.escalates) await moveEscalation(tx, scope, ctx, current.ladder, id);
      await audit(tx, scope, ctx, id, { from: describe(current), to: describe({ ...current, ...values }) });
    });
    return { id };
  }

  if (!isLadder(input.ladder)) throw bad('Choose a ladder.');
  const ladder = input.ladder;
  const values = await parse(db, input);
  if (await db.deskEscalationStep.count({ where: { ladder } }) >= STEPS_PER_LADDER_MAX) throw conflict(`A ladder can have up to ${STEPS_PER_LADDER_MAX} steps.`);
  if (await taken(ladder, values.minutes)) throw conflict('That ladder already has a step at that time. Edit that one instead.');
  return inTransaction(db, async (tx) => {
    const created = await tx.deskEscalationStep.create({ data: { ladder, ...values, updatedById: scope.userId } });
    if (values.escalates) await moveEscalation(tx, scope, ctx, ladder, created.id);
    await audit(tx, scope, ctx, created.id, { from: null, to: describe({ ladder, ...values }) });
    return { id: created.id };
  });
}

/** Removes a step. The standard ladder keeps at least one. */
export async function removeEscalationStep(db: Db, scope: DeskScope, id: unknown, ctx: GuardContext = {}): Promise<void> {
  assertDeskPlatform(scope, ADMIN);
  if (!isObjectId(id)) throw notFound();
  const current = await db.deskEscalationStep.findUnique({ where: { id } });
  if (!current) throw notFound();
  if (current.ladder === 'STANDARD' && (await db.deskEscalationStep.count({ where: { ladder: 'STANDARD' } })) <= 1) {
    throw conflict('The standard ladder needs at least one step.');
  }
  await inTransaction(db, async (tx) => {
    const { count } = await tx.deskEscalationStep.deleteMany({ where: { id, updatedAt: current.updatedAt } });
    if (count !== 1) throw conflict(CHANGED_ELSEWHERE);
    await audit(tx, scope, ctx, id, { from: describe(current), to: null });
  });
}
