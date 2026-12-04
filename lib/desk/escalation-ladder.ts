/**
 * The configurable escalation ladders (Module 60, client: "2 business hours
 * before: assigned VA. Missed: VA and Pod Leader. 4 business hours over: Pod
 * Leader and AM. 1 business day over: Director of Virtual Operations and AM.
 * 2 business days over: Operations Manager. Separate rules for urgent requests
 * and approaching expirations").
 *
 * Three ladders, each a list of steps measured in business time from the
 * request's working due date (negative before, 0 when missed, positive after).
 * A step tells people by their relation to the request (the VA working it, its
 * pod's leaders, its Account Manager) or by position (everyone holding it who
 * can open the request). One step per ladder may mark the request escalated.
 *
 *  - URGENT: requests with Urgent priority.
 *  - EXPIRING: requests whose policy expires within ESCALATION_EXPIRING_DAYS.
 *  - STANDARD: the rest. An urgent or expiring ladder with no steps falls back to it.
 *
 * The ladders are seeded once (the client's values for the standard one; the
 * urgent and expiring ones are proposals to confirm). After that the Operating
 * rules administrators own them: a removed step stays removed.
 *
 * The scheduled check (lib/desk/alerts.ts) climbs each request.
 */
import type { DeskEscalationStep, EscalationLadder, PrismaClient, Task } from '@prisma/client';
import { businessMinutesBetween, type BusinessCalendar } from './business-time';
import { ESCALATION_EXPIRING_DAYS, positionKey } from './escalation-view';

type Db = PrismaClient;

export const ESCALATION_LADDERS: readonly EscalationLadder[] = ['STANDARD', 'URGENT', 'EXPIRING'];
export const ESCALATION_MARKER = 'escalation-ladders:60';

/** A business day in the default calendar (9:00–17:00). */
const DAY = 8 * 60;
const COO = positionKey('COO');
const DVO = positionKey('DIRECTOR_VIRTUAL_OPS');

export interface StepDefault { minutes: number; recipients: string[]; escalates?: boolean }

/**
 * The client's standard ladder ("Operations Manager" is now the COO). The
 * fourth step escalates the request, as the ladder did before (4 business
 * hours overdue). Urgent and expiring: shorter proposals, to be confirmed.
 */
export const DEFAULT_LADDERS: Record<EscalationLadder, readonly StepDefault[]> = {
  STANDARD: [
    { minutes: -120, recipients: ['ASSIGNEE'] },
    { minutes: 0, recipients: ['ASSIGNEE', 'POD_LEADER'] },
    { minutes: 240, recipients: ['POD_LEADER', 'ACCOUNT_MANAGER'], escalates: true },
    { minutes: DAY, recipients: [DVO, 'ACCOUNT_MANAGER'] },
    { minutes: 2 * DAY, recipients: [COO] },
  ],
  URGENT: [
    { minutes: -60, recipients: ['ASSIGNEE', 'POD_LEADER'] },
    { minutes: 0, recipients: ['ASSIGNEE', 'POD_LEADER', 'ACCOUNT_MANAGER'] },
    { minutes: 60, recipients: ['POD_LEADER', 'ACCOUNT_MANAGER'], escalates: true },
    { minutes: 240, recipients: [DVO, 'ACCOUNT_MANAGER'] },
    { minutes: DAY, recipients: [COO] },
  ],
  EXPIRING: [
    { minutes: -240, recipients: ['ASSIGNEE', 'ACCOUNT_MANAGER'] },
    { minutes: 0, recipients: ['ASSIGNEE', 'POD_LEADER', 'ACCOUNT_MANAGER'] },
    { minutes: 120, recipients: ['POD_LEADER', 'ACCOUNT_MANAGER'], escalates: true },
    { minutes: DAY, recipients: [DVO, 'ACCOUNT_MANAGER'] },
    { minutes: 2 * DAY, recipients: [COO] },
  ],
};

/**
 * Fills each empty ladder with its defaults, once (a marker records it), so a
 * step an administrator removed never comes back. Returns the ladders filled.
 */
export async function ensureEscalationLadders(db: Db, marker = ESCALATION_MARKER, defaults = DEFAULT_LADDERS): Promise<string[]> {
  if (await db.deskJobRun.findUnique({ where: { id: marker }, select: { id: true } })) return [];
  const filled: string[] = [];
  for (const ladder of ESCALATION_LADDERS) {
    if (await db.deskEscalationStep.count({ where: { ladder } })) continue;
    await db.deskEscalationStep.createMany({ data: defaults[ladder].map((s) => ({ ladder, minutes: s.minutes, recipients: s.recipients, escalates: !!s.escalates })) });
    filled.push(ladder);
  }
  const now = new Date();
  await db.deskJobRun.upsert({ where: { id: marker }, create: { id: marker, startedAt: now, finishedAt: now, result: { filled } }, update: {} });
  return filled;
}

export type Ladders = Record<EscalationLadder, DeskEscalationStep[]>;

/** Every ladder's steps, earliest first. An empty urgent or expiring ladder uses the standard one. */
export async function loadLadders(db: Db): Promise<Ladders> {
  const steps = await db.deskEscalationStep.findMany({ orderBy: [{ ladder: 'asc' }, { minutes: 'asc' }] });
  const of = (l: EscalationLadder) => steps.filter((s) => s.ladder === l);
  const standard = of('STANDARD');
  return { STANDARD: standard, URGENT: of('URGENT').length ? of('URGENT') : standard, EXPIRING: of('EXPIRING').length ? of('EXPIRING') : standard };
}

/** How long before a due time the earliest step of any ladder fires, in business minutes. */
export function longestLead(ladders: Ladders): number {
  return Math.max(0, ...ESCALATION_LADDERS.flatMap((l) => ladders[l].map((s) => -s.minutes)));
}

/** The ladder a request is on: urgent first, then an expiring policy, else standard. Pure. */
export function ladderFor(task: Pick<Task, 'priority'>, policyExpiresAt: Date | null | undefined, now: Date): EscalationLadder {
  if (task.priority === 'URGENT') return 'URGENT';
  if (policyExpiresAt && policyExpiresAt.getTime() <= now.getTime() + ESCALATION_EXPIRING_DAYS * 86_400_000) return 'EXPIRING';
  return 'STANDARD';
}

/** Has a step's time come? Before the due time by business minutes; after it only once the due time has passed. Pure. */
export function stepReached(minutes: number, now: Date, dueAt: Date, cal: BusinessCalendar): boolean {
  if (now.getTime() > dueAt.getTime()) return minutes <= 0 || businessMinutesBetween(dueAt, now, cal) >= minutes;
  return minutes < 0 && businessMinutesBetween(now, dueAt, cal) <= -minutes;
}

/** Alerts sent before Module 60 (rung 1, 2, 3) as ladder minutes. */
const LEGACY_RUNG_MINUTES: Record<number, number> = { 1: -120, 2: 0, 3: 240 };

/** The step already sent for the request's current due date, as its minutes; null when none. */
export function sentMinutes(task: Pick<Task, 'dueAt' | 'alertDueAt' | 'alertMinutes' | 'alertLevel'>): number | null {
  if (!task.dueAt || !task.alertDueAt || task.alertDueAt.getTime() !== task.dueAt.getTime()) return null;
  if (task.alertMinutes !== null && task.alertMinutes !== undefined) return task.alertMinutes;
  return task.alertLevel ? LEGACY_RUNG_MINUTES[task.alertLevel] ?? null : null;
}

/**
 * The steps to send now: every step whose time has come and that is later than
 * the one already sent. The last is the request's new place on the ladder; the
 * people of the earlier ones (missed while the check wasn't running) are told
 * with it. Pure.
 */
export function stepsDue<S extends Pick<DeskEscalationStep, 'minutes'>>(steps: readonly S[], sent: number | null, now: Date, dueAt: Date, cal: BusinessCalendar): S[] {
  return steps.filter((s) => (sent === null || s.minutes > sent) && stepReached(s.minutes, now, dueAt, cal));
}
