/**
 * Module 64: an agency's own business calendar. Its own time zone, working
 * days and hours (or the Desk's), whether the Desk holidays apply to it, and
 * its own days off. Its requests' targets, alerts, follow-ups and turnaround
 * run on it; billing months stay on the Desk's time zone.
 *
 * Set by Desk operations (`settings.operations`, as for the Desk calendar);
 * agencies don't change it. Every change is audited. As with the Desk
 * calendar, changes apply from the next calculation: open requests keep the
 * due dates they have.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform } from './agency-setup';
import { recordAudit } from './audit';
import { agencyCalendar, describeHours, hasOwnHours, loadBusinessCalendar } from './business-time';
import { examples, HOLIDAY_RUNWAY_DAYS, parseCalendar, parseDate } from './calendar-admin';

type Db = PrismaClient;

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const NEED = ['settings.operations'] as const;
const LIST_MAX = 500;

const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);
const notFound = () => new DeskAccessError(404, 'Not found');
const CHANGED_ELSEWHERE = "Someone else just changed this agency's calendar. Reload and try again.";

async function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') throw conflict(CHANGED_ELSEWHERE);
    throw err;
  }
}

type Action = 'agency_calendar.changed' | 'agency_holiday.added' | 'agency_holiday.removed';
const audit = (tx: Prisma.TransactionClient, scope: DeskScope, ctx: GuardContext, action: Action, agencyId: string, entityId: string, metadata: Record<string, unknown>) =>
  recordAudit(tx, {
    actor: { id: scope.userId, role: scope.role }, action, entityType: action === 'agency_calendar.changed' ? 'AgencyCalendar' : 'AgencyHoliday',
    entityId, agencyId, metadata, ip: ctx.ip, userAgent: ctx.userAgent,
  });

async function findAgency(db: Db, agencyId: unknown) {
  if (!isObjectId(agencyId)) throw notFound();
  const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true, deskEnabled: true } });
  if (!agency) throw notFound();
  return agency;
}

/** Desk agencies, and any other with settings, with what their requests run on. */
export async function listAgencyCalendars(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, NEED);
  const [rows, days, desk] = await Promise.all([
    db.agencyCalendar.findMany(),
    db.agencyHoliday.groupBy({ by: ['agencyId'], _count: { _all: true } }),
    loadBusinessCalendar(db),
  ]);
  const settings = new Map(rows.map((r) => [r.agencyId, r]));
  const counts = new Map(days.map((d) => [d.agencyId, d._count._all]));
  const agencies = await db.agency.findMany({
    where: { OR: [{ deskEnabled: true }, { id: { in: [...new Set([...settings.keys(), ...counts.keys()])] } }] },
    select: { id: true, name: true, deskEnabled: true },
    orderBy: { name: 'asc' },
    take: LIST_MAX,
  });
  return {
    desk: describeHours(desk),
    agencies: agencies.map((a) => {
      const s = settings.get(a.id) ?? null;
      const own = hasOwnHours(s);
      return {
        id: a.id, name: a.name, deskEnabled: a.deskEnabled,
        own, hours: own ? describeHours(agencyCalendar(desk, s, [])) : null,
        deskHolidays: s?.useDeskHolidays !== false, ownHolidays: counts.get(a.id) ?? 0,
      };
    }),
  };
}

export async function getAgencyCalendar(db: Db, scope: DeskScope, agencyId: string, now: Date = new Date()) {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, agencyId);
  const [row, holidays, desk] = await Promise.all([
    db.agencyCalendar.findUnique({ where: { agencyId: agency.id } }),
    db.agencyHoliday.findMany({ where: { agencyId: agency.id }, orderBy: { date: 'asc' }, select: { id: true, date: true, name: true } }),
    loadBusinessCalendar(db),
  ]);
  const own = hasOwnHours(row);
  const useDeskHolidays = row?.useDeskHolidays !== false;
  const cal = agencyCalendar(desk, row, holidays.map((h) => h.date));
  const lastHoliday = holidays.at(-1)?.date ?? null;
  const runwayEnds = new Date(now.getTime() + HOLIDAY_RUNWAY_DAYS * 86_400_000).toISOString().slice(0, 10);
  return {
    agency,
    version: row?.updatedAt.toISOString() ?? null,
    own,
    timeZone: own ? row!.timeZone! : desk.timeZone,
    workDays: own ? row!.workDays : desk.workDays,
    dayStartMinute: own ? row!.dayStartMinute! : desk.dayStartMinute,
    dayEndMinute: own ? row!.dayEndMinute! : desk.dayEndMinute,
    useDeskHolidays,
    desk: { hours: describeHours(desk), holidays: desk.holidays.length },
    holidays,
    lastHoliday,
    /** Off the Desk list, its own list needs next year's dates soon, or days off would count as worked. */
    holidaysRunningOut: !useDeskHolidays && (!lastHoliday || lastHoliday < runwayEnds),
    hours: describeHours(cal),
    examples: examples(cal, now),
  };
}

export interface AgencyCalendarInput {
  /** The `version` the form was loaded with (null when the agency had no settings). */
  version?: unknown;
  /** True: the hours below. False: the Desk's hours (the fields below are ignored). */
  own?: unknown;
  timeZone?: unknown;
  workDays?: unknown;
  dayStartMinute?: unknown;
  dayEndMinute?: unknown;
  useDeskHolidays?: unknown;
}

/** Saves an agency's calendar. Returns false when nothing changed. */
export async function saveAgencyCalendar(db: Db, scope: DeskScope, agencyId: string, input: AgencyCalendarInput, ctx: GuardContext = {}): Promise<boolean> {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, agencyId);
  if (typeof input.own !== 'boolean') throw bad('Choose the Desk hours or the agency’s own.');
  if (typeof input.useDeskHolidays !== 'boolean') throw bad('Choose whether the Desk holidays apply.');
  type Stored = { timeZone: string | null; workDays: number[]; dayStartMinute: number | null; dayEndMinute: number | null; useDeskHolidays: boolean };
  const hours: Omit<Stored, 'useDeskHolidays'> = input.own
    ? parseCalendar(input)
    : { timeZone: null, workDays: [], dayStartMinute: null, dayEndMinute: null };
  const next: Stored = { ...hours, useDeskHolidays: input.useDeskHolidays };

  const current = await db.agencyCalendar.findUnique({ where: { agencyId: agency.id } });
  const currentVersion = current?.updatedAt.toISOString() ?? null;
  if (input.version !== undefined && input.version !== currentVersion) throw conflict(CHANGED_ELSEWHERE);
  const describe = (c: Stored) => ({
    own: hasOwnHours(c), timeZone: c.timeZone, workDays: c.workDays, dayStartMinute: c.dayStartMinute, dayEndMinute: c.dayEndMinute, useDeskHolidays: c.useDeskHolidays,
  });
  const before = current
    ? describe({ timeZone: current.timeZone, workDays: current.workDays, dayStartMinute: current.dayStartMinute, dayEndMinute: current.dayEndMinute, useDeskHolidays: current.useDeskHolidays })
    : describe({ timeZone: null, workDays: [], dayStartMinute: null, dayEndMinute: null, useDeskHolidays: true });
  const after = describe(next);
  if (JSON.stringify(before) === JSON.stringify(after)) return false;

  try {
    await inTransaction(db, async (tx) => {
      let id: string;
      if (current) {
        // Only if nobody saved since this one read it.
        const { count } = await tx.agencyCalendar.updateMany({ where: { id: current.id, updatedAt: current.updatedAt }, data: next });
        if (count !== 1) throw conflict(CHANGED_ELSEWHERE);
        id = current.id;
      } else {
        id = (await tx.agencyCalendar.create({ data: { agencyId: agency.id, ...next }, select: { id: true } })).id;
      }
      await audit(tx, scope, ctx, 'agency_calendar.changed', agency.id, id, { from: before, to: after });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw conflict(CHANGED_ELSEWHERE);
    throw err;
  }
  return true;
}

export async function addAgencyHoliday(db: Db, scope: DeskScope, agencyId: string, input: { date?: unknown; name?: unknown }, ctx: GuardContext = {}): Promise<{ id: string }> {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, agencyId);
  const date = parseDate(input.date);
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw bad('Enter the name of the day off.');
  if (name.length > 100) throw bad('The name must be 100 characters or fewer.');
  try {
    return await inTransaction(db, async (tx) => {
      const holiday = await tx.agencyHoliday.create({ data: { agencyId: agency.id, date, name }, select: { id: true } });
      await audit(tx, scope, ctx, 'agency_holiday.added', agency.id, holiday.id, { date, name });
      return holiday;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw conflict('That date is already a day off for this agency.');
    throw err;
  }
}

export async function removeAgencyHoliday(db: Db, scope: DeskScope, agencyId: string, id: unknown, ctx: GuardContext = {}): Promise<void> {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, agencyId);
  if (!isObjectId(id)) throw notFound();
  // Only this agency's own day: another agency's id is not found here.
  const holiday = await db.agencyHoliday.findFirst({ where: { id, agencyId: agency.id } });
  if (!holiday) throw notFound();
  await inTransaction(db, async (tx) => {
    const { count } = await tx.agencyHoliday.deleteMany({ where: { id, agencyId: agency.id } });
    if (count !== 1) throw notFound();
    await audit(tx, scope, ctx, 'agency_holiday.removed', agency.id, id, { date: holiday.date, name: holiday.name });
  });
}
