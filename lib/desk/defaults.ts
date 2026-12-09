import type { PriceBasis, PrismaClient, ServiceCategory, TaskComplexity, TaskPriority, TaskStatus, TaskType } from '@prisma/client';
import { ensureDocumentCategories } from './document-categories';
import { ensureEscalationLadders } from './escalation-ladder';
import { ensureDefaultPods, type DefaultPodCode } from './pods';

/**
 * Starting routing: which pod each request type goes to. Turnaround is not
 * here — it lives in DEFAULT_SERVICE_LEVELS. OTHER has no rule on purpose: it
 * stays unrouted for the AM to triage. Admins edit routing in Module 18.
 */
export const DEFAULT_ROUTING: ReadonlyArray<{
  taskType: TaskType;
  pod: DefaultPodCode;
  defaultPriority?: TaskPriority;
}> = [
  { taskType: 'COI', pod: 'SERVICE_AMS' },
  { taskType: 'ENDORSEMENT', pod: 'SERVICE_AMS' },
  { taskType: 'ACORD', pod: 'SERVICE_AMS' },
  { taskType: 'AMS_ENTRY', pod: 'SERVICE_AMS' },
  { taskType: 'POLICY_UPDATE', pod: 'SERVICE_AMS' },
  { taskType: 'DOCUMENT_UPLOAD', pod: 'SERVICE_AMS' },
  { taskType: 'RENEWAL', pod: 'RENEWALS' },
  { taskType: 'REMARKETING', pod: 'RENEWALS' },
  { taskType: 'LOSS_RUNS', pod: 'RENEWALS' },
  { taskType: 'NEW_BUSINESS', pod: 'NEW_BUSINESS' },
  { taskType: 'SUBMISSION', pod: 'NEW_BUSINESS' },
  { taskType: 'PROPOSAL_PREP', pod: 'NEW_BUSINESS' },
  { taskType: 'QA_REVIEW', pod: 'QA' },
];

/** Starting follow-ups. The first is the client's own example. */
export const DEFAULT_FOLLOW_UPS: ReadonlyArray<{
  triggerType: TaskType;
  triggerStatus: TaskStatus;
  createType: TaskType;
  titleTemplate: string;
}> = [
  { triggerType: 'RENEWAL', triggerStatus: 'COMPLETED', createType: 'AMS_ENTRY', titleTemplate: 'Update AMS for completed renewal #{reference}' },
  { triggerType: 'NEW_BUSINESS', triggerStatus: 'COMPLETED', createType: 'AMS_ENTRY', titleTemplate: 'Enter new business from #{reference} into AMS' },
];

/**
 * The client's tiers (27 Oct 2026). Allowances are deliberately not seeded:
 * the per-tier numbers are still to come from the client (plan detail D1), and
 * a guessed allowance would misclassify real work as included or overage.
 */
export const DEFAULT_PLANS = [
  { code: 'CORE', name: 'Desk Core', monthlyPriceCents: BigInt(150_000), priceIsStartingAt: false, sortOrder: 1 },
  { code: 'GROWTH', name: 'Desk Growth', monthlyPriceCents: BigInt(250_000), priceIsStartingAt: false, sortOrder: 2 },
  { code: 'COMPLETE', name: 'Desk Complete', monthlyPriceCents: BigInt(400_000), priceIsStartingAt: true, sortOrder: 3 },
] as const;

/**
 * The client's plan figures (24 Nov 2026), entered once by the seed into plans
 * still as first created (lib/desk/plan-admin.ts applyPlanFigures). Credits:
 * monthly and maximum balance. New business and general service have no
 * allowance yet: the client gave none, and a guessed one would misclassify
 * real work as included or overage, so that work waits unclassified.
 */
export const CLIENT_PLAN_FIGURES: ReadonlyArray<{
  code: string; managedAccounts: number; monthlyCredits: number; maxCreditBalance: number; implementationFeeCents: number;
  allowances: ReadonlyArray<{ category: ServiceCategory; monthlyUnits: number | null }>;
}> = [
  { code: 'CORE', managedAccounts: 100, monthlyCredits: 1, maxCreditBalance: 3, implementationFeeCents: 100_000,
    allowances: [{ category: 'COI', monthlyUnits: 30 }, { category: 'ENDORSEMENT', monthlyUnits: 15 }, { category: 'RENEWAL', monthlyUnits: 10 }] },
  { code: 'GROWTH', managedAccounts: 250, monthlyCredits: 3, maxCreditBalance: 9, implementationFeeCents: 100_000,
    allowances: [{ category: 'COI', monthlyUnits: 75 }, { category: 'ENDORSEMENT', monthlyUnits: 30 }, { category: 'RENEWAL', monthlyUnits: 25 }] },
  { code: 'COMPLETE', managedAccounts: 500, monthlyCredits: 6, maxCreditBalance: 18, implementationFeeCents: 100_000,
    allowances: [{ category: 'COI', monthlyUnits: 150 }, { category: 'ENDORSEMENT', monthlyUnits: 60 }, { category: 'RENEWAL', monthlyUnits: 50 }] },
];

/**
 * Module 55: the client's overage prices (24 Nov 2026), in cents, entered once
 * by `db:seed:desk` while the price list is empty. Rush adds 50 %.
 *
 * The client labelled COIs and endorsements standard / complex, and renewals
 * small commercial / middle-market. Remarketing goes by classification too, as
 * its credits do (1 for small commercial, generally 3 for middle-market). The
 * two amounts for new-business submissions and full quote management weren't
 * labelled; they are taken as small commercial / middle-market, like the other
 * account-level work, and can be switched on the Plans page. Which request
 * types they cover is also an assumption: new business and submissions, and
 * proposal preparation.
 */
export const CLIENT_PRICES: ReadonlyArray<{
  code: string; name: string; taskTypes: readonly TaskType[]; basis: PriceBasis;
  lowCents: number; highCents: number; highIsFrom?: boolean;
  plans?: ReadonlyArray<{ code: string; lowCents: number; highCents: number }>;
}> = [
  { code: 'COI', name: 'COI', taskTypes: ['COI'], basis: 'COMPLEXITY', lowCents: 700, highCents: 1_500 },
  { code: 'ENDORSEMENT', name: 'Endorsement', taskTypes: ['ENDORSEMENT'], basis: 'COMPLEXITY', lowCents: 1_500, highCents: 3_000 },
  { code: 'RENEWAL', name: 'Renewal', taskTypes: ['RENEWAL'], basis: 'CLASSIFICATION', lowCents: 7_500, highCents: 17_500, highIsFrom: true },
  { code: 'REMARKETING', name: 'Remarketing', taskTypes: ['REMARKETING'], basis: 'CLASSIFICATION', lowCents: 17_500, highCents: 45_000,
    plans: [{ code: 'COMPLETE', lowCents: 15_000, highCents: 40_000 }] },
  { code: 'NEW_BUSINESS_SUBMISSION', name: 'New-business submission', taskTypes: ['NEW_BUSINESS', 'SUBMISSION'], basis: 'CLASSIFICATION', lowCents: 10_000, highCents: 25_000 },
  { code: 'QUOTE_MANAGEMENT', name: 'Full quote management', taskTypes: ['PROPOSAL_PREP'], basis: 'CLASSIFICATION', lowCents: 25_000, highCents: 60_000 },
];

type DefaultTarget = {
  taskType: TaskType;
  complexity: TaskComplexity | null;
  note: string;
  /** Module 62: follow-ups while waiting on the carrier or insured. */
  followUpBusinessDays?: number;
} & (
  | { kind: 'BUSINESS_TIME'; businessHours?: number; businessDays?: number }
  | { kind: 'BEFORE_EXPIRATION'; opensDaysBeforeExpiration: number; dueDaysBeforeExpiration: number }
);

/**
 * The client's internal targets — internal goals, not customer guarantees:
 * the first eleven from 27 October 2026, and (Module 62) those received on
 * 24 November for ACORD, loss runs (initiation 4 business hours, then a
 * follow-up every 3 business days while waiting), proposals, QA review and
 * other work. The seed adds any that are missing, so an admin's own target
 * for the same type and complexity is left alone.
 */
export const DEFAULT_SERVICE_LEVELS: ReadonlyArray<DefaultTarget> = [
  { taskType: 'COI', complexity: 'STANDARD', kind: 'BUSINESS_TIME', businessHours: 4, note: 'Standard COI' },
  { taskType: 'COI', complexity: 'COMPLEX', kind: 'BUSINESS_TIME', businessDays: 1, note: 'Complex COI' },
  { taskType: 'ENDORSEMENT', complexity: 'STANDARD', kind: 'BUSINESS_TIME', businessDays: 2, note: 'Standard endorsement' },
  { taskType: 'ENDORSEMENT', complexity: 'COMPLEX', kind: 'BUSINESS_TIME', businessDays: 3, note: 'Complex endorsement; time waiting on the carrier is paused' },
  { taskType: 'AMS_ENTRY', complexity: null, kind: 'BUSINESS_TIME', businessDays: 1, note: 'AMS data entry / update' },
  { taskType: 'POLICY_UPDATE', complexity: null, kind: 'BUSINESS_TIME', businessDays: 1, note: 'AMS data entry / update' },
  { taskType: 'SUBMISSION', complexity: null, kind: 'BUSINESS_TIME', businessDays: 2, note: 'New-business submission prep; clock paused while waiting on complete information' },
  { taskType: 'NEW_BUSINESS', complexity: null, kind: 'BUSINESS_TIME', businessDays: 2, note: 'New-business submission prep; clock paused while waiting on complete information' },
  { taskType: 'DOCUMENT_UPLOAD', complexity: null, kind: 'BUSINESS_TIME', businessDays: 1, note: 'Routine document request' },
  { taskType: 'RENEWAL', complexity: null, kind: 'BEFORE_EXPIRATION', opensDaysBeforeExpiration: 120, dueDaysBeforeExpiration: 90, note: 'Renewal outreach begins 90–120 days before expiration' },
  { taskType: 'REMARKETING', complexity: null, kind: 'BEFORE_EXPIRATION', opensDaysBeforeExpiration: 60, dueDaysBeforeExpiration: 45, note: 'Remarketing preparation 45–60 days before expiration' },
  // Module 62 (24 Nov 2026).
  { taskType: 'ACORD', complexity: null, kind: 'BUSINESS_TIME', businessDays: 1, note: 'ACORD form' },
  { taskType: 'LOSS_RUNS', complexity: null, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: 3, note: 'Loss-run request sent within 4 business hours; follow up every 3 business days while waiting' },
  { taskType: 'PROPOSAL_PREP', complexity: 'STANDARD', kind: 'BUSINESS_TIME', businessDays: 1, note: 'Standard proposal' },
  { taskType: 'PROPOSAL_PREP', complexity: 'COMPLEX', kind: 'BUSINESS_TIME', businessDays: 2, note: 'Complex proposal' },
  { taskType: 'QA_REVIEW', complexity: 'STANDARD', kind: 'BUSINESS_TIME', businessHours: 4, note: 'Standard QA review' },
  { taskType: 'QA_REVIEW', complexity: 'COMPLEX', kind: 'BUSINESS_TIME', businessDays: 1, note: 'Complex QA review' },
  { taskType: 'OTHER', complexity: null, kind: 'BUSINESS_TIME', businessDays: 2, note: 'Other work' },
];

/** Placeholder calendar until the client confirms hours and zone (plan detail D2). */
export const DEFAULT_CALENDAR = {
  id: 'default',
  timeZone: 'America/New_York',
  workDays: [1, 2, 3, 4, 5],
  dayStartMinute: 9 * 60,
  dayEndMinute: 17 * 60,
};

/**
 * Placeholder holidays (plan detail D2): US federal holidays on their observed
 * dates — a Saturday holiday is observed the Friday before, a Sunday one the
 * Monday after.
 */
export const DEFAULT_HOLIDAYS: ReadonlyArray<{ date: string; name: string }> = [
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-01-19', name: 'Martin Luther King Jr. Day' },
  { date: '2026-02-16', name: "Presidents' Day" },
  { date: '2026-05-25', name: 'Memorial Day' },
  { date: '2026-06-19', name: 'Juneteenth' },
  { date: '2026-07-03', name: 'Independence Day (observed)' },
  { date: '2026-09-07', name: 'Labor Day' },
  { date: '2026-10-12', name: 'Columbus Day' },
  { date: '2026-11-11', name: 'Veterans Day' },
  { date: '2026-11-26', name: 'Thanksgiving Day' },
  { date: '2026-12-25', name: 'Christmas Day' },
  { date: '2027-01-01', name: "New Year's Day" },
  { date: '2027-01-18', name: 'Martin Luther King Jr. Day' },
  { date: '2027-02-15', name: "Presidents' Day" },
  { date: '2027-05-31', name: 'Memorial Day' },
  { date: '2027-06-18', name: 'Juneteenth (observed)' },
  { date: '2027-07-05', name: 'Independence Day (observed)' },
  { date: '2027-09-06', name: 'Labor Day' },
  { date: '2027-10-11', name: 'Columbus Day' },
  { date: '2027-11-11', name: 'Veterans Day' },
  { date: '2027-11-25', name: 'Thanksgiving Day' },
  { date: '2027-12-24', name: 'Christmas Day (observed)' },
  { date: '2027-12-31', name: "New Year's Day 2028 (observed)" },
];

/**
 * Creates any missing default pod, routing rule, follow-up rule, plan,
 * service-level target, calendar or holiday. Create-only: an existing record
 * is never changed, so admin edits survive re-seeding.
 */
export async function ensureDeskDefaults(prisma: PrismaClient) {
  const { created: pods } = await ensureDefaultPods(prisma);
  const podIds = new Map(
    (await prisma.pod.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id])
  );

  const routing: string[] = [];
  for (const r of DEFAULT_ROUTING) {
    if (await prisma.taskRoutingRule.findUnique({ where: { taskType: r.taskType }, select: { id: true } })) continue;
    const podId = podIds.get(r.pod);
    if (!podId) throw new Error(`Pod ${r.pod} missing`);
    await prisma.taskRoutingRule.create({
      data: { taskType: r.taskType, podId, defaultPriority: r.defaultPriority ?? 'NORMAL' },
    });
    routing.push(r.taskType);
  }

  const followUps: string[] = [];
  for (const f of DEFAULT_FOLLOW_UPS) {
    const key = { triggerType: f.triggerType, triggerStatus: f.triggerStatus, createType: f.createType };
    if (await prisma.taskFollowUpRule.findUnique({ where: { triggerType_triggerStatus_createType: key }, select: { id: true } })) continue;
    await prisma.taskFollowUpRule.create({ data: { ...key, titleTemplate: f.titleTemplate } });
    followUps.push(`${f.triggerType}→${f.createType}`);
  }

  const plans: string[] = [];
  for (const plan of DEFAULT_PLANS) {
    if (await prisma.deskPlan.findUnique({ where: { code: plan.code }, select: { id: true } })) continue;
    await prisma.deskPlan.create({ data: { ...plan } });
    plans.push(plan.code);
  }

  // Compared in memory: Prisma reads an unset optional field as null, so this
  // matches existing defaults whether their nulls were written or omitted.
  const existingTargets = await prisma.serviceLevelTarget.findMany({
    select: { taskType: true, complexity: true, priority: true, agencyId: true },
  });
  const serviceLevels: string[] = [];
  for (const t of DEFAULT_SERVICE_LEVELS) {
    // A Desk-wide target already there for this type (or a removed one, kept switched off) wins:
    // one for any complexity covers both, and one for this complexity covers it.
    const exists = existingTargets.some((e) =>
      e.taskType === t.taskType && e.priority === null && e.agencyId === null
      && (e.complexity === t.complexity || e.complexity === null || t.complexity === null));
    if (exists) continue;
    // Nulls written explicitly so every default row is stored the same way.
    await prisma.serviceLevelTarget.create({
      data: {
        taskType: t.taskType, complexity: t.complexity, priority: null, agencyId: null, kind: t.kind, note: t.note,
        followUpBusinessDays: t.followUpBusinessDays ?? null,
        ...(t.kind === 'BUSINESS_TIME'
          ? { businessHours: t.businessHours ?? null, businessDays: t.businessDays ?? null }
          : { opensDaysBeforeExpiration: t.opensDaysBeforeExpiration, dueDaysBeforeExpiration: t.dueDaysBeforeExpiration }),
      },
    });
    serviceLevels.push(t.complexity ? `${t.taskType}/${t.complexity}` : t.taskType);
  }

  let calendar = false;
  if (!(await prisma.deskCalendar.findUnique({ where: { id: DEFAULT_CALENDAR.id } }))) {
    await prisma.deskCalendar.create({ data: DEFAULT_CALENDAR });
    calendar = true;
  }

  // Only into an empty list: once holidays exist the admin owns them, and a
  // holiday they removed on purpose must not come back on the next seed.
  const holidays = (await prisma.deskHoliday.count()) === 0 ? DEFAULT_HOLIDAYS : [];
  if (holidays.length) await prisma.deskHoliday.createMany({ data: [...holidays] });

  // Module 59: the client's eleven document categories; Module 60: the escalation ladders (once).
  const documentCategories = await ensureDocumentCategories(prisma);
  const escalationLadders = await ensureEscalationLadders(prisma);

  return { pods, routing, followUps, plans, serviceLevels, calendar, holidays: holidays.length, documentCategories, escalationLadders };
}
