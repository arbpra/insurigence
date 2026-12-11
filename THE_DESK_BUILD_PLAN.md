# The Desk — Outsourced Insurance Operations
## Build Plan & Module Breakdown

**Document version:** 1.1 — revised after the client's answers (Section 9)
**Date:** 26 October 2026 · revised 28 October 2026
**Source:** Client brief — *"An agency can upload its book of business, submit work to The Desk, and track everything in one place, while our AMs and specialized VA pods handle the work behind the scenes."*
**Purpose:** Scope the Desk foundation (architecture, four user views, insured account upload/management, task assignment) and break it into work modules of 2–3 hours each.

---

## 1. Objective

Build The Desk as a module inside the existing Insurigence platform, using the same login, database and design system. The foundation covers:

- Four role-based views: **Agency Portal**, **Account Manager Portal**, **Pod / VA Portal**, **Insurigence Admin**
- Agency **insured account** management, including Excel/CSV import
- A **task system** with automatic pod routing, VA assignment, subtasks, documents, notes and full activity history
- **Permissions** so agencies see only their own data and VAs see only the agencies and tasks they are authorized for
- **Agency-side roles** (Owner/Admin, Producer, CSR) with account-level assignment, managed by the agency admin
- **Need-to-know access** for Desk staff: VAs see only the information their assigned work requires, and every action is logged
- **Service levels** in business hours, with holidays, paused clocks while waiting, overdue alerts and an escalation ladder
- **Billable-activity tracking** against each agency's plan allowances (no invoicing yet)
- A service layer designed so **Insurigence AI** can later create and progress tasks through the same rules as a person

Individual workflows (renewal pipeline, COI workflow, endorsements, new business, QA) are built **after** this foundation and are not part of this plan.

### Target workflow

```
Agency uploads book → Agency submits request → Auto-routed to pod (AM attached)
     → VA assigned → Work in progress → (Waiting on agency / carrier)
     → QA review (optional) → Completed → Follow-up subtask created (if rule applies)
     → Agency sees completed work
```

---

## 2. Current State Audit

### 2.1 What already exists and will be reused

| Area | Where | How The Desk uses it |
|---|---|---|
| Auth, sessions, roles | `lib/auth.ts`, `middleware.ts` | Extended with new internal roles. Not rebuilt. |
| Invite + password reset | `InviteToken`, `PasswordResetToken`, `app/(auth)/invite` | Onboarding for AMs and VAs |
| Agency model + Super Admin agency/user screens | `Agency`, `app/(main)/super-admin/agencies` | Desk enablement and AM assignment are added to these screens |
| Document storage (Cloudflare R2) | `lib/storage/r2.ts` | Task and insured documents. Same private-bucket, presigned-URL model |
| Email | `lib/email/` (Resend) | Desk notifications |
| Activity logging pattern | `ActivityEvent`, `ProposalActivityEvent` | Template for `TaskEvent` |
| AI layer + audit trail | `lib/ai/`, `AiRun` (with agent review fields) | Future AI task creation / document extraction. Already follows "AI drafts, human approves" |
| ACORD generation, COI assist | `lib/acord/`, `app/api/ai/coi` | Future Pod 1 workflows |
| App shell + UI components | `AppLayout`, `DataTable`, `StatCard`, `Badge` | All four portals |

### 2.2 What is missing

| Gap | Detail |
|---|---|
| Internal staff roles | `UserRole` is only `SUPER_ADMIN / ADMIN / AGENT`. No AM, VA, or Desk Admin. |
| Multi-agency access | `User.agencyId` is a single value. An AM spans many agencies; a VA is scoped by pod and authorized agencies. |
| Insured accounts | `Lead` models prospects only. There is no model for an agency's serviced book or its policies. |
| Tasks | No task, queue, routing, subtask or SLA concept anywhere. |
| Spreadsheet parsing | No CSV/XLSX library installed. |

### 2.3 Infrastructure notes

- **Database is MongoDB via Prisma**, not PostgreSQL as `replit.md` states. Multi-document writes (task + subtask + event) use Prisma transactions, which require the MongoDB deployment to run as a replica set. Atlas does by default. This needs to be confirmed for the production environment before Module 12.
- **Tenant isolation is currently one rule:** `requireAgencyAccess` compares `user.agencyId`. The Desk adds a central access layer (Modules 9–10) instead of extending that check screen by screen.

---

## 3. Module Breakdown

Modules are sized for **one 2–3 hour working session each**, ordered so each builds on the previous.

**Revision 1.1:** the client's answers (Section 9) added 11 new modules, split the access layer into two, and expanded 11 others. In the **Change** column, 🆕 marks a new module and ✏️ an expanded one. Modules 1–4 were already complete. **None of them needs rework:** every change is additive, apart from the placeholder turnaround hours on routing rules, which Module 7 replaces with proper service-level targets. Modules after 4 have been renumbered.

### Phase 0 — Foundation (37.5 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 1 | Internal roles: add `ACCOUNT_MANAGER`, `DESK_VA`, `DESK_ADMIN`; `Agency.deskEnabled`; audit every existing role / `agencyId` check so new roles gain no unintended access | 2.5 | | ✅ Done |
| 2 | Desk org models: `Pod`, `PodMember`, `AgencyDeskAssignment` (primary + backup AM), `AgencyPodAccess` (authorized pods / VAs per agency); seed the 4 pods | 2.5 | | ✅ Done |
| 3 | Book-of-business models: `InsuredAccount`, `Policy`, `ImportBatch` | 2.5 | | ✅ Done |
| 4 | Task models: `Task`, `TaskEvent`, `TaskDocument`, `TaskRoutingRule`, `TaskFollowUpRule`, plus type / status / priority / source / visibility enums | 3.0 | | ✅ Done |
| 5 | Agency-side roles and account assignment: add the `CSR` agency role, label the existing `AGENT` role "Producer", per-user book access (all accounts / assigned only) set by the agency admin, `InsuredAssignment` (several producers / service staff per account) | 2.5 | 🆕 Q3 | ✅ Done |
| 6 | Agency Desk profile and billing data: agency AMS system + agency-specific instructions + password-vault reference (never passwords); `DeskPlan` (Core / Growth / Complete) with monthly allowances, agency plan + overrides; task billing fields (service category, units, complexity, included / overage / non-billable, billing status) | 3.0 | 🆕 Q1, Q6 | ✅ Done |
| 7 | Service levels and business calendar: task complexity (standard / complex), `WAITING_ON_INSURED` status, `ServiceLevelTarget` (by type × complexity × priority, with per-agency agreement overrides; business-time or days-before-expiration), business hours + holidays; seed the client's targets; replaces the placeholder turnaround on routing rules | 3.0 | 🆕 Q5 | ✅ Done |
| 8 | Need-to-know and audit models: document sensitivity category, VA sensitive-data permissions, task restriction to named staff, `DeskAuditLog` for every action including document views and downloads | 2.5 | 🆕 Q4 | ✅ Done |
| 9 | Access layer, part 1 — `lib/desk/access.ts` for agency users (admin / producer / CSR, book access, account assignment) and Account Managers; cross-tenant returns 404 | 2.5 | ✏️ Q3 | ✅ Done |
| 10 | Access layer, part 2 — VAs on a need-to-know basis: agency authorization × pod × named restrictions × task; VAs reach insureds and policies only through tasks they can work; sensitive documents only with explicit permission | 2.5 | ✏️ Q4 | ✅ Done |
| 11 | Business-hours SLA engine (pure, unit-tested): add business time across nights, weekends and holidays; elapsed time excluding waiting periods; expiration-anchored targets | 3.0 | 🆕 Q5 | ✅ Done |
| 12 | Task service layer `lib/desk/tasks.ts`: create (routing + AM attach + SLA target), status state machine, assign, note; every action writes a `TaskEvent` and an audit entry; internal → agency status mapping | 3.0 | ✏️ | ✅ Done |
| 13 | Task service, part 2 — SLA clock pause / resume on waiting statuses; billing capture at completion (classified as included or overage against the month's allowance, or non-billable) | 2.5 | 🆕 Q5, Q6 | ✅ Done |
| 14 | Navigation shell: role-aware sidebar and post-login landing; route areas `/desk` (agency), `/desk-ops` (AM / VA), `/super-admin/desk`; placeholder pages | 2.5 | | ✅ Done |

**Module 1 — Internal roles (✅ complete, 26 Oct 2026)**

**Delivered:**

- `UserRole` extended with `DESK_ADMIN`, `ACCOUNT_MANAGER`, `DESK_VA`. Existing roles are unchanged.
- `Agency.deskEnabled` (default `false`) and `Agency.deskEnabledAt`. The Desk is off for every agency until an admin turns it on (Module 15).
- `lib/roles.ts`: one shared definition of all roles, the agency / Desk role groups, display labels, and the rule `agencyIdForRole`. Agency roles must have an agency; every other role is forced to have none. Usable from both server and browser code.
- Super Admin user **create** now validates the role (an unknown role returned a server error before; it now returns a clear 400), and stores no agency for Desk staff even if one is sent.
- Super Admin user **update** now resolves role and agency together. **Existing bug fixed:** changing a user's role without also sending an agency left the old agency in place. Under the new roles, a promoted agent would have kept their former agency's access.
- Super Admin Users screen: role filter and create form list all six roles (grouped Agency / The Desk / Platform), with labels and colours. The agency field only appears for agency roles.
- Five screens that hard-coded the three-role list now use the shared type.

**Access audit — result:** all 40+ existing role and agency checks were reviewed. Every agency-data API either compares the record's agency with the user's, or rejects users with no agency. Desk staff have no agency, so **they cannot reach any existing agency data**. No existing API needed a change. The only changes were the Super Admin user routes above.

**Data:** the 3 existing agencies were backfilled with `deskEnabled: false`. MongoDB treats a missing field differently from `false`, so without this, a future "Desk not enabled" filter would have skipped them. All existing users already satisfy the new agency rule (0 agency users without an agency).

**Verified:** `prisma validate` passed · `tsc --noEmit` exit 0 · **21 tests passed** (`script/verify-desk-roles.ts`): 5 unit tests on the role rules, 7 on Super Admin create/update, and 9 calling the real APIs as an Account Manager (leads, lead archive, quotes, proposals, agency settings, team, intake, Super Admin), all denied, with the lead confirmed unchanged. Test users, sessions and audit events were removed afterwards.

**Not changed yet (by design):** Desk staff who log in currently land on the agency dashboard, which shows "No agency assigned". The Desk landing pages and navigation are Module 14.

**Module 2 — Organisation models (✅ complete, 26 Oct 2026)**

**Delivered:**

- `Pod`: a specialised team with a stable `code` (used by routing rules) and an editable display name, description, active flag and display order.
- `PodMember`: a staff member in a pod, with an optional "pod lead" flag. One person can be in several pods.
- `AgencyDeskAssignment`: one per agency, holding its primary Account Manager and an optional backup. One AM can be primary for many agencies.
- `AgencyPodAccess`: which pods may work an agency. A row without a user authorizes the **whole pod**. A row with a user authorizes **only that person**, which gives an allow-list for sensitive agencies. Nothing is authorized until a row exists.
- Eligibility rules in `lib/roles.ts`: only Account Managers can be assigned as AM; VAs and AMs can join pods (AMs cover QA initially).
- **4 default pods seeded** in the live database: Pod 1 Service & AMS (`SERVICE_AMS`), Pod 2 Renewals & Remarketing (`RENEWALS`), Pod 3 New Business & Marketing (`NEW_BUSINESS`), Pod 4 Quality Assurance (`QA`).
- `npm run db:seed:desk`: a separate, repeatable pod seeder. It only creates missing pods and never overwrites a pod an admin has renamed. It is kept separate from `npm run db:seed` because that script also resets the demo users' passwords. The main seed now creates the pods too, for fresh databases.

**Delete behaviour:** deleting an agency removes its assignment and pod access. Deleting a staff member removes their pod memberships and named access. Deleting a backup AM clears the backup slot but keeps the agency's assignment.

**Issue caught during testing:** a "whole pod" access row is stored with the user field **missing**, and MongoDB does not match a missing field when searching for "no user". Every whole-pod authorization would have been invisible to the access checks in Module 10. Fixed with one shared filter (`WHOLE_POD_ACCESS`) that matches both forms, with tests proving the plain search misses it and the shared filter finds it. Duplicate protection was unaffected, because the unique index treats the two forms the same.

**Verified:** `prisma validate` passed · `prisma db push` created 4 collections and 9 indexes · `tsc --noEmit` exit 0 · **22 tests passed** (`script/verify-desk-org.ts`) covering eligibility, default pods, seeding idempotency, every uniqueness rule and delete behaviour, on temporary agencies and users that were removed afterwards · Module 1 suite re-run: 21 passed.

**Module 3 — Book-of-business models (✅ complete, 26 Oct 2026)**

**Delivered:**

- `InsuredAccount`: an agency's serviced client. Name and DBA, active / inactive status, contact (name, email, phone, website), mailing address, industry, description, notes, and the agency's own AMS client code. It also records how the account was created (manual, import, or converted from a lead), which import created it, and who created it. It is kept separate from `Lead`, which stays the prospect pipeline.
- `Policy`: belongs to an insured. Policy number, line of business, carrier, effective and expiration dates, premium, status (active / pending / expired / cancelled), notes and AMS reference. Premiums are stored in whole cents, as with quotes.
- `ImportBatch`: one spreadsheet upload. File details, the column mapping chosen, row and result counts, and committed / undone timestamps for the one-click undo in Module 27.
- `ImportRow`: each uploaded row exactly as parsed, with its row number, validation status and error messages. Rows are stored separately because a large book embedded in the batch could exceed MongoDB's 16 MB document limit.
- `lib/desk/insureds.ts` → `insuredNameKey()`: a normalized name for duplicate detection. "ABC Plumbing, L.L.C.", "abc plumbing llc" and "ABC Plumbing" all match. It ignores punctuation, accents, "&" vs "and", a leading "The" and legal suffixes (LLC, Inc, Co, Ltd …), while keeping genuinely different names apart.

**Design decisions:**

- **Line of business and carrier are free text.** The existing line-of-business list only contains Commercial GL, and agency AMS exports label lines inconsistently. Carrier follows the quote pattern: a free-text name plus an optional link to the agency's carrier list. Standard lists can be added once the client's AMS answer (Q1) is known.
- **Optional identifiers are indexed, not unique.** MongoDB's unique index allows only one record with a missing value, which would block the second insured imported without an AMS code. Duplicates are detected by the importer (Module 26), where the user can decide what to do with them.
- **Indexed for the queries that come next:** duplicate lookup (agency + name key), AMS code lookup, renewals (agency + expiration date), and undo (import batch).
- **Undo is explicit.** Deleting an import record removes its rows but never the clients it created. Removing those is a deliberate action with its own safety checks (Module 27).

**Pending client input (Q2):** core fields are in place. Extra columns from the client's real exports can be added without affecting existing data.

**Verified:** `prisma validate` passed · `prisma db push` created 4 collections and 12 indexes · `tsc --noEmit` exit 0 · **28 tests passed** (`script/verify-desk-book.ts`): 9 on name matching, and 19 against the database covering agency separation, multiple clients without AMS codes, exact premium storage for very large amounts, the 90-day renewal query, import rows and undo lookup, and delete behaviour, on temporary agencies removed afterwards · Module 1 and 2 suites re-run: 21 and 22 passed.

**Module 4 — Task models (✅ complete, 26 Oct 2026)**

**Delivered:**

- `Task`: the backbone. Every task carries its agency, and optionally the insured and policy. It also holds type, title, description, priority, status, pod, Account Manager, assigned VA, working due date, the original target date, source (agency / internal / system / AI), escalation details, start / complete / cancel times, last activity, and a parent task for subtasks.
- **Reference numbers:** every task gets a short number (#1001, #1002 …) that agencies and staff can quote to each other. It is issued by an atomic counter, so two requests submitted at the same moment can never receive the same number.
- **14 request types:** COI, Endorsement, ACORD, AMS Entry, Policy Update, Document Upload, Renewal, Remarketing, Loss Runs, New Business, Submission, Proposal Prep, QA Review, Other.
- **8 internal statuses:** New, Assigned, In Progress, Waiting on Agency, Waiting on Carrier, QA Review, Completed, Cancelled. The simplified agency view is built on top of these in Module 12.
- `TaskEvent`: the task's permanent history (status changes, assignments, routing, priority / due-date changes, notes, documents, escalations, subtasks). Each entry is marked **internal** or **agency-visible**, and is **internal by default**, so a mistake hides information rather than leaking it.
- `TaskDocument`: files on a task, stored privately in the existing secure storage, also internal by default. Removing a file hides it but keeps the record for the history.
- `TaskRoutingRule`: which pod each request type goes to, its default priority and its turnaround. **Seeded with 13 rules** (below).
- `TaskFollowUpRule`: "when a task of type X reaches status Y, create a task of type Z". **Seeded with the client's example:** Renewal completed → AMS update for Pod 1. Also New Business completed → AMS entry.
- `npm run db:seed:desk` now seeds pods, routing and follow-up rules. It is create-only, so an admin's edits are never overwritten.

**Default routing** *(the turnaround hours below were placeholders; Module 7 replaces them with the client's business-hours targets from Section 9)*:

| Pod | Request types | Turnaround |
|---|---|---|
| Pod 1 – Service & AMS | COI | 24 h |
| | Endorsement, ACORD, AMS Entry, Policy Update, Document Upload | 48 h |
| Pod 2 – Renewals & Remarketing | Renewal, Remarketing | 120 h |
| | Loss Runs | 72 h |
| Pod 3 – New Business & Marketing | New Business | 120 h |
| | Submission, Proposal Prep | 72 h |
| Pod 4 – Quality Assurance | QA Review | 24 h |
| *(none — Account Manager triages)* | Other | — |

**Design decisions:**

- **Two due dates.** The *working* due date can be moved by the AM. The *target* date is set once at creation and never changes, so turnaround reporting (Module 42) measures against what was originally committed.
- **Work history is protected.** An insured, policy or parent task that has tasks against it cannot be deleted. This also covers import undo (Module 27), which can never wipe out a client that already has work.
- **AI-ready:** each task records whether it was created by an agency, staff, an automatic rule or AI, and can link to the existing AI audit trail.

**Issue prevented:** the same MongoDB gap found in Module 2 applies to tasks. A task with no pod or no assignee stores those fields as missing, so the "waiting for AM triage" and "unassigned in the pod queue" lists would have silently shown nothing. Shared filters (`UNROUTED`, `UNASSIGNED`, `TOP_LEVEL` in `lib/desk/task-filters.ts`) are in place before any screen uses them, with a test proving the plain filter misses these tasks.

**Verified:** `prisma validate` passed · `prisma db push` created 6 collections and 14 indexes · `tsc --noEmit` exit 0 · seeding re-run creates nothing · **26 tests passed** (`script/verify-desk-tasks.ts`): seeded rules, 25 simultaneous reference requests all receiving distinct consecutive numbers, task defaults, subtasks, queue filters, internal-vs-agency timeline, document soft delete, and delete protection, on temporary records removed afterwards · Module 1–3 suites re-run: 21, 22, 28 passed.

**Module 5 — Agency-side roles and account assignment (✅ complete, 29 Oct 2026)**

**Delivered:**

- **Three agency roles, as the client described:**
  - **Owner / Admin** (the existing agency admin role) always sees the whole book.
  - **Producer** (the existing agent role, renamed on screen; producers keep using leads and proposals exactly as before).
  - **CSR** (new).
- **Book access per user:** each Producer or CSR either sees **only their assigned accounts** (the default) or **the whole book**, as granted by the agency admin. The default is the narrower view, so wider access is always a deliberate choice by the admin. The screen to manage it is Module 23.
- `InsuredAssignment`: links agency users to the accounts they're responsible for, as **producer** or **service** (CSR). An account can have several producers and service staff, as requested. This is also where an imported "assigned producer" column will land (Module 26).
- Agency admins can now **invite CSRs** from the Team page. They still cannot create Desk staff or platform roles. Role names display as Owner / Admin, Producer, CSR and Operations Manager (Desk Admin) across the Team, Super Admin Users and Agency screens.
- The rules live in `lib/roles.ts`: `effectiveBookAccess`, `canBeAssignedToInsured`, `defaultAssignmentRole`. The access layer (Module 9) builds on them.

**Issue fixed:** changing agency settings was blocked only for the `AGENT` role, a block-list. Any new agency role, such as CSR, would have been allowed to change the agency's settings, branding and disclaimer. It is now an allow-list (Owner / Admin and Super Admin only), and a test confirms a CSR is refused.

**Data:** existing users have no stored book-access value, which correctly means "use the role default", so no backfill was needed. All existing agents now show as Producers, with no change to what they can do in the existing tools.

**Verified:** `prisma validate` passed · `prisma db push` created 1 collection and 2 indexes · `tsc --noEmit` exit 0 · **31 tests passed** (`script/verify-desk-agency-roles.ts`): role and book-access rules; CSR invitation through the real invite endpoint with emails switched off; agency admins unable to create Desk or platform roles; settings admin-only; CSR and Producer read access unchanged; several producers per account; "my accounts" lookup; delete behaviour; temporary records removed · Module 1–4 suites re-run: 21, 22, 28, 26 passed (the Module 1 role count updated from six to seven).

**Module 6 — Agency Desk profile and billing data (✅ complete, 29 Oct 2026)**

**Delivered — agency profile:**

- **AMS system** on each agency: Applied Epic, AMS360, HawkSoft, EZLynx, QQCatalyst, or Other with the agency's own system name.
- **Agency-specific instructions** for Desk staff.
- **Password-vault reference:** where the agency's AMS and carrier logins live in the password manager (for example "1Password › Desk › Acme Insurance"). A pointer only.
- **Credential guard** (`lib/desk/profile.ts`): text that reads like a password, PIN, API key or security answer ("Epic password: …", "pwd=…") is recognized and will be refused when saved (screen in Module 15). Ordinary mentions such as "logins are in 1Password" or "reset the password via the portal" are allowed. This puts the client's rule into practice: credentials are never stored in The Desk.

**Delivered — billing data (tracked now; invoicing later):**

- `DeskPlan`: **Desk Core $1,500 · Desk Growth $2,500 · Desk Complete from $4,000**, seeded. Each has a managed-accounts allowance and per-service monthly allowances. Prices and allowances are data, editable without code.
- **Allowances per service category:** COIs, Endorsements, Renewals, Remarketing credits, New business, General service. Each allowance can be a number of units or unlimited.
- `AgencyDeskPlan`: the plan each agency is on, its start date, and any **negotiated price** (needed for "Complete from $4,000"), managed-accounts override or per-category allowance overrides.
- **Billing fields on every task:**
  - complexity (standard / complex)
  - service category
  - billable units
  - a non-billable flag for internal work
  - billing class (included / overage / non-billable, decided once at completion in Module 13)
  - invoicing status (unbilled / billed / waived / not applicable)
  - the month it counted toward
- **Type → category mapping** (`lib/desk/billing.ts`): Submission and Proposal Prep count as New business, Loss Runs as Renewal, AMS entry / ACORD / policy updates / documents as General service. QA review is internal and never billed. Follow-up tasks (such as the AMS update after a renewal) are non-billable by default, configurable per rule.
- **Billing month is computed in the Desk's time zone.** A COI completed at 9:59pm New York time on 31 October counts toward October, even though it is already November in UTC.

**Pending client input (D1):** allowances are **deliberately not seeded**. A guessed allowance would mark real work as included or overage incorrectly. The system reports "not configured" until the numbers are entered. **D1 is needed before Module 13**, where completed tasks are classified.

**Data:** the 2 existing follow-up rules were backfilled as non-billable (same MongoDB reason as before). No tasks existed, so nothing else needed backfilling. A new shared filter, `BILLING_UNCLASSIFIED`, finds tasks awaiting classification, with a test proving the plain filter misses them.

**Verified:** `prisma validate` passed · `prisma db push` created 4 collections and 6 indexes · `tsc --noEmit` exit 0 · **33 tests passed** (`script/verify-desk-billing.ts`): AMS names; the credential guard refusing 9 credential-like texts with no false alarms on 7 ordinary instructions; every request type mapped; billing month across time zones; allowance resolution (override over plan, unlimited, not configured) both in memory and from stored records; seeded plans and prices; one plan per agency; plans in use protected from deletion; task billing defaults and filters; temporary records removed · Module 1–5 suites re-run: 21, 22, 28, 26, 31 passed.

**Module 7 — Service levels and business calendar (✅ complete, 29 Oct 2026)**

**Delivered:**

- `ServiceLevelTarget`: an internal turnaround target for a request type. It can be narrowed by complexity and / or priority, and an agency's own service agreement can override the Desk default. A target takes one of three forms:
  - **N business hours** (e.g. 4 for a standard COI)
  - **N business days** (e.g. 2 for a standard endorsement). Days stay days, so if the Desk's hours change from 9–5 to 8–6, "1 business day" still means one day.
  - **Anchored to the policy's expiration date** (renewal work): when the work opens and when it is due.
- **The client's targets, seeded:**

  | Request | Target |
  |---|---|
  | COI — standard / complex | 4 business hours / 1 business day |
  | Endorsement — standard / complex | 2 / 3 business days (time waiting on the carrier is paused) |
  | AMS entry, policy update | 1 business day |
  | New business, submission | 2 business days (paused while waiting on complete information) |
  | Document request | 1 business day |
  | Renewal | Opens 120 days before expiration, due by 90 |
  | Remarketing | Opens 60 days before expiration, due by 45 |

- **Which target applies:** the most specific one wins. An agency's own agreement beats any Desk default. Then priority beats complexity, so a future "Urgent COI" target applies to every urgent COI. A target naming both beats either.
- **Each task keeps a copy of its target** when created. Editing a target later never changes what an open task was promised.
- **New status "Waiting on Insured"**, alongside Waiting on Agency and Waiting on Carrier. The clock pauses in all three (Module 13). Agencies see it as "In Progress".
- `DeskCalendar` (working days, hours, time zone) and `DeskHoliday` (dates stored as plain calendar dates, so they can't shift with time zones). Seeded with the **placeholder Mon–Fri 9:00–17:00 US Eastern and 23 US federal holidays for 2026–2027** on their observed dates.
- The placeholder turnaround hours from Module 4 were **removed** from routing rules, including from the 13 stored records.
- Helpers in `lib/desk/service-levels.ts`: target selection, plain-English wording ("4 business hours", "due 90 days before expiration (opens at 120)"), validation for the editor in Module 18, and the task snapshot. `npm run db:seed:desk` now also prints each request type's pod and target.

**For the client:** five request types have **no target yet** because none was given: **ACORD, Loss Runs, Proposal Prep, QA Review and Other**. Those tasks will have no target date until one is set (detail D5).

**Verified:** `prisma validate` passed · `prisma db push` created 3 collections and 3 indexes · `tsc --noEmit` exit 0 · **31 tests passed** (`script/verify-desk-service-levels.ts`): target selection across agency / priority / complexity / type, inactive and missing targets; wording and validation; all 11 client targets stored correctly; duplicate defaults refused whether empty fields were written or left out; agency agreements beside defaults; calendar values and a valid time zone; every observed holiday on a weekday; re-seeding creating nothing; the new status and target snapshot on a task; temporary records removed · Module 1–6 suites re-run: 21, 22, 28, 26, 31, 33 passed.

**Module 8 — Need-to-know and audit models (✅ complete, 29 Oct 2026)**

**Delivered:**

- **Document sensitivity:** every task document is classified as **General, Policy documents, Financial or Personal information** (placeholder categories, D3). There is **no default**: the uploader must choose, so an unclassified bank statement can never land in the open category.
- **Who sees which category** (`lib/desk/need-to-know.ts`):
  - **Desk VAs:** General and Policy, plus Financial and / or Personal only if individually granted.
  - **Account Managers, Operations Managers and Super Admin:** everything for the agencies they oversee.
  - **Agency users:** all of their own agency's documents.
- `DeskStaffPermission`: one record per Desk staff member, holding the extra categories they've been granted. No record means defaults only. (Granting screen: Module 17.)
- **Restricting a task to named staff:** a task can be limited to specific people, with a reason (for example "VIP client"). Only those people, the agency's Account Manager and Operations Managers can see it. Agency users are unaffected. This works alongside the agency-level restriction from Module 2 (authorizing only named VAs for an agency).
- `DeskAuditLog`: the security trail. Every create, change, view, download and **refused attempt**, with who, their role, what, which agency, IP address and browser, plus context. It is separate from the task history agencies see, and is never shown to agencies.
  - **It fails closed:** if an entry can't be written, the action doesn't happen, so "all actions are logged" holds.
  - **Values under secret-looking names** (password, token, API key, PIN) are redacted before saving, at any depth.

**Issue found and solved:** a task stored without its restriction list (possible after a raw database write or migration) **cannot be matched by any Prisma filter**. Tests showed "is empty", "equals empty" and even "NOT non-empty" all skip it, so such a task would silently vanish from every queue. Normal code always stores the list. As a safeguard, an integrity check and repair (`lib/desk/integrity.ts`) now runs with `npm run db:seed:desk`, and it found nothing to repair in the live data.

**Verified:** `prisma validate` passed · `prisma db push` created 2 collections and 5 indexes · `tsc --noEmit` exit 0 · **37 tests passed** (`script/verify-desk-need-to-know.ts`): the full sensitivity matrix by role and grant; restriction rules; restriction as a database filter, including the missing-list trap, detection, repair and idempotency; documents refused without a category; one permission record per person, applied to a real financial document; audit redaction, request context, a recorded download and a recorded refusal; and a simulated database failure proving the audit log fails closed · Module 1–7 suites re-run: 21, 22, 28, 26, 31, 33, 31 passed.

**Module 9 — Access layer, part 1 (✅ complete, 29 Oct 2026)**

**Delivered:**

- `lib/desk/access.ts`: the single place that decides what a user may see in The Desk. Every Desk screen and API from here on asks it, so no page writes its own permission check.
- **What each role sees:**
  - **Owner / Admin:** the agency's whole book.
  - **Producer and CSR:** the accounts they're assigned to, unless the agency admin granted them the whole book. They also see requests they submitted themselves, including general requests not tied to an account.
  - **Account Manager:** every agency where they are primary or backup AM, including tasks restricted to named staff (Module 8).
  - **Operations Manager and Super Admin:** every agency.
  - **Desk VA:** nothing yet. VA need-to-know scoping is Module 10, and until then VAs are refused everywhere, so nothing is exposed early.
  - **Agencies without The Desk switched on:** no access for their users or their AM.
- **One rule applied three ways:** the same scope filters account lists, policy lists and task lists, and guards opening a single account, policy or task.
- **Out of scope is "not found":** another agency's record, an unassigned account, a nonexistent id and a malformed id all return the same 404. A user can't tell whether a record exists. Responses carry no detail.
- **Every refusal is audited** with who, their role, the record, the record's real agency, IP address and browser. A logging failure still refuses the request.
- **Submitting requests (D4 default):** a user may submit only for accounts they can see. The agency is always taken from the account or the user's own agency, never from what the browser sends, so a request can't be filed into another agency. A policy must belong to the chosen account. AMs can file on behalf of agencies they cover.
- **Managing access:** only the agency's Owner / Admin (for their own agency), Operations Managers and Super Admin may change book access and account assignments. Producers, CSRs and AMs can't (client answer Q3).
- **Changes apply on the next request:** permissions are read from the database each time, not from the login session. Granting the whole book, removing a backup AM or switching The Desk off takes effect immediately, without signing out.

**Design decisions:**

- **404, not 403,** for anything outside a user's scope, so record ids can't be probed across agencies.
- **Producers see requests they submitted,** even on accounts later reassigned, so they can follow their own work. They don't see colleagues' general requests.
- **VAs are denied by default** until Module 10 defines their scope, rather than given temporary broad access.

**Issues:** none. All tests passed on the first run.

**Verified:** `tsc --noEmit` exit 0 · **61 tests passed** (`script/verify-desk-access.ts`) on three temporary agencies (two with The Desk, one without) with 12 users across every role: scope resolution; account, policy and task lists by role; single-record 404s for cross-agency, unassigned, nonexistent and malformed ids; refusals audited with the real agency; submission rules; who may manage access; changes taking effect immediately; generic error responses; temporary records removed · Module 1–8 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37 passed (**290 in total**).

**Module 10 — Access layer, part 2: VA need-to-know (✅ complete, 30 Oct 2026)**

**Delivered:**

- **A VA sees a task only when all four checks pass** (client answer Q4):
  1. **Pod:** the VA is a member of the task's pod, and the pod is active.
  2. **Agency authorization:** the agency authorized that pod as a whole, or this VA by name, and has The Desk switched on.
  3. **Restriction:** the task isn't restricted to other named staff.
  4. **Task:** the task is open, or the VA is its assignee. A VA keeps their own completed work history but doesn't see colleagues' finished or cancelled tasks.
- **Unrouted tasks are invisible to every VA** until an AM sends them to a pod.
- **Accounts and policies only through tasks:** a VA sees an insured account only while they can see a task on it. For policies:
  - a task about one policy (for example an endorsement) shows that policy only;
  - a task on the account with no specific policy (for example a COI) shows that account's policies.
- **Sensitive documents:** VAs see General and Policy documents. Financial and Personal documents need an individual grant, per category. Refusals are audited with the document's category, so attempts on sensitive files stand out.
- **Agency side:** agency users now see only documents and history entries marked as shared with the agency, never internal notes or internal files. Removed documents are hidden from everyone.
- **VAs can't file requests;** they work them. (Subtasks come in Module 38.)
- **Changes apply on the next request.** Removing a VA from a pod, deactivating a pod, withdrawing a named authorization, switching The Desk off or adding a VA to a restricted task all take effect immediately.

**Design decisions:**

- **Authorization beats assignment.** A VA assigned to a task loses sight of it if their pod or agency authorization is removed. The AM reassigns the work.
- **Named authorization is an allow-list.** When an agency authorizes only named VAs from a pod, other members of that pod see nothing from that agency.

**Issues:** one type-checking issue, caught before testing. The shared whole-pod filter was declared read-only, so it couldn't be combined with other conditions. I fixed it at the source in `lib/desk/pods.ts`, with no change in behaviour, and the Module 2 suite still passes. One Module 9 test was updated: a VA with no pod now resolves to a VA scope with no grants, instead of "no access", and still sees nothing.

**Verified:** `tsc --noEmit` exit 0 · **46 tests passed** (`script/verify-desk-va-access.ts`) on three temporary agencies (one without The Desk), three temporary pods (one inactive) and six VAs:
- authorization by whole pod, by name, inactive pod and Desk switched off;
- task visibility across every check;
- accounts and policies reached only through tasks;
- documents by category and agency visibility;
- internal history hidden from agencies;
- single-record 404s;
- a refused financial document audited with its category;
- five live permission changes;
- temporary records removed.

Module 1–9 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61 passed (**336 in total**).

**Module 11 — Business-hours SLA engine (✅ complete, 30 Oct 2026)**

**Delivered:** `lib/desk/business-time.ts`, the arithmetic behind every target date. It is pure calculation with no database access, so it is fully testable and can run in the browser too.

- **Business hours and days** run on the Desk calendar: working days, opening and closing times, one time zone, and holidays. Nights, weekends and holidays never count.
  - A request arriving in the evening or at the weekend starts the clock at the next opening time.
  - Work that ends exactly at closing time is due that day, not the next morning.
- **"1 business day" means a full working day of time:**
  - received Monday 10:00, due Tuesday 10:00;
  - received Friday 16:00, due Monday 16:00;
  - received on a Saturday, due Monday at closing time.
- **Waiting periods** (on the agency, carrier or insured) are taken out of elapsed time. Overlapping waits aren't double-counted, and a wait still in progress counts up to now. When a task resumes, its due time moves out by the business time spent waiting. Module 13 uses this.
- **Renewal and remarketing windows** are counted in calendar days before the policy's expiration. Work opens at the start of business on the opening day and is due at closing time on the due day. A due date on a weekend or holiday moves **earlier**, never later. Expiration dates are treated as dates, so they don't shift a day because of the time zone.
- **Applying a target** gives the due date for any of the 11 client targets. A renewal without a policy expiration date gets **no** due date rather than a guessed one.
- **On track, due soon or overdue**, with remaining time counted in business minutes. A task due Monday 10:00 that is checked on Friday evening has one business hour left, not three days. This is the basis for the alerts in Module 41.
- **Time zones and daylight saving** are handled with the browser and server's built-in time-zone data, with no extra library. Any time zone and any working week can be configured, for example a six-day week in India.
- **Unusable calendars** (no working days, or closing before opening) are refused with an error instead of searching forever.
- **Loads the live calendar and holidays** from the database, and falls back to the defaults if none are stored.

**Design decisions:**

- **Business days are counted as working time** (8 hours per day on the current calendar), not as "end of the Nth day". Days and hours then behave the same way, and pauses subtract cleanly.
- **Renewal due dates round earlier** when they land on a non-working day, so a renewal is never late because of a weekend.

**Issues:** none in the engine. A deliberate fault test (breaking the code on purpose to confirm a test fails) found a gap in the **tests**. The extra time-zone check needed on daylight-saving change days had no test covering it, because it only matters at night and never during business hours. I added a test for 3:30 a.m. on the March clock-change day, and the fault test now fails as expected.

**Verified:** `tsc --noEmit` exit 0 · **58 tests passed** (`script/verify-desk-business-time.ts`):
- time zones either side of both 2026 clock changes;
- hours and days across nights, weekends, Thanksgiving and Christmas;
- business time counted for a normal week, Thanksgiving week and a full year (computed in about 0.14 s);
- **300 random requests over four months** where adding time and counting it back always matched exactly;
- waiting periods, including overlapping and open waits;
- renewal windows with weekend and holiday due dates;
- the client's COI, endorsement, renewal and remarketing targets applied to real dates;
- due-soon and overdue;
- another time zone with a six-day week;
- refusal of bad calendars;
- the live calendar and its 23 holidays.

Module 1–10 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46 passed (**394 in total**).

**Module 12 — Task service layer (✅ complete, 30 Oct 2026)**

**Delivered:** `lib/desk/tasks.ts` is the only code that creates or changes tasks. The API routes in Module 28 will be thin wrappers around it. Each change, its timeline entry and its audit entry are saved together in one database transaction, so a change that can't be logged doesn't happen.

- **Filing a request** (`createTask`):
  - The agency, account and policy come from the access layer, so a user can submit only for accounts they can see (D4). A policy fills in its account.
  - **Routed automatically** to the pod for the request type. "Other", or a type with no active rule, stays unrouted for the AM to triage.
  - **The agency's primary AM is attached**, or the backup when there is no primary.
  - **The matching target is applied and the due date set:** agency agreement first, then priority, then complexity. The target is copied onto the task, so later edits never change what an open task was promised.
    - Renewals use the policy's expiration date. Without one, the task gets no due date rather than a guessed one.
    - ACORD, Loss Runs, Proposal Prep, QA Review and Other get no due date (D5).
  - **Billing category and billable flag** are set from the type (QA Review is non-billable).
  - The request is checked: valid type, a title (up to 200 characters), complexity and priority.
- **Status changes** (`changeTaskStatus`) follow a fixed set of allowed moves, for example In Progress → Waiting / QA Review / Completed. Anything else is refused with a clear message.
  - **VAs** change only tasks assigned to them.
  - **Agency users** may only cancel, and only before work starts.
  - **Only AMs and Operations Managers** reopen a completed or cancelled task.
  - **A reason is required** for waiting, cancelling and reopening. A "waiting on agency" reason is shown to the agency, because it says what's needed.
  - **Start, completion and cancellation times are recorded.** The first start time is kept when a task is reopened.
- **Assignment** (`assignTask`):
  - A VA picks up an unassigned task or releases their own. AMs assign and reassign anyone eligible.
  - **The new assignee must be authorized for that agency, pod and task under their own need-to-know rules**, so work can't be handed to someone the agency hasn't approved.
  - New ⇄ Assigned follows automatically.
- **Notes** (`addTaskNote`): staff notes are internal by default and can be shared with the agency. Agency notes are always shared. **When the agency replies to a task waiting on them, it resumes automatically:** back to In Progress, or back to the queue if nobody has picked it up yet. Notes are audited without their text.
- **Agency view** (`agencyTaskView`): the simplified status (Received / In Progress / Needs Your Attention / Completed / Cancelled), with no internal fields such as pod, assignee, restriction, billing or target details.
- **Timeline visibility:** a status change is shown to the agency only when the agency's simplified status changes. Internal moves, such as In Progress → Waiting on Carrier, stay internal.

**Design decisions:**

- **Two people changing the same task at once:** exactly one change wins. The other person is told the task was changed and to refresh, with no silent overwrite and no server error. This holds whether the second request races the first or arrives just after it.
- **Role refusals are audited too.** Out-of-scope requests were already logged as "not found" by the access layer. Refused actions on a task the user can see, such as a VA changing a task they haven't picked up, are now logged with the reason. Invalid input and conflicts aren't access attempts, so they aren't logged.

**Issues caught and fixed:**

- **The missing-field trap again (found while writing).** The pick-up check matched "no assignee" with a plain null. A new task stores no assignee field at all, so every first pick-up would have failed as "changed by someone else". It now uses the shared filter from Module 4, and a test proves a first pick-up works.
- **Agency reply on an unassigned task:** it would have moved the task to In Progress with nobody working it. It now returns to the queue.
- **Two race tests would have been flaky:** two status changes can both succeed if they arrive one after the other. The tests now use moves that conflict either way (complete vs cancel), and three consecutive runs gave the expected result with different winners.
- **Audit gap:** see "Role refusals are audited too" above.

**Verified:** `tsc --noEmit` exit 0 · **76 tests passed** (`script/verify-desk-task-service.ts`) using the seeded pods and routing rules, with temporary agencies, users and pod memberships:
- the status rules and agency mapping;
- creation: routing, AM and backup AM, standard and complex COI targets, an agency agreement overriding the default, a renewal from its policy's expiration, D5 types, unrouted "Other", priority, AM filing on an agency's behalf, billing defaults, every validation error;
- pick-up, assignment rules and authorization of the assignee;
- the full lifecycle including waiting, the agency reply, QA, completion and reopening;
- agency cancelling;
- notes and their visibility;
- 404s out of scope;
- the agency view hiding internal fields;
- one audit entry per action and audited refusals;
- simultaneous changes and simultaneous pick-ups;
- temporary records removed.

Module 1–11 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58 passed (**470 in total**).

**Module 13 — Clock pause / resume and billing capture (✅ complete, 30 Oct 2026)**

**Delivered:**

- **The service-level clock stops while waiting** (on the agency, carrier or insured) and restarts when work resumes:
  - Two new task fields: when the current wait began, and the business minutes waited so far.
  - **On resuming, the working due date moves out by exactly the business time spent waiting.** A wait from Friday 16:00 to Monday 10:00 counts 2 business hours, not 66.
  - **Switching from one wait to another** (carrier → insured) keeps the clock stopped from the original moment.
  - **Several waits add up.**
  - **The original commitment (`slaDueAt`) never moves,** so turnaround reporting (Module 42) can measure against what was promised, minus recorded waiting.
  - **Renewal and remarketing due dates stay tied to the policy's expiration;** the wait is recorded but the date doesn't move. A task cancelled while waiting records the wait without moving its date.
  - **An agency reply** that resumes a task waiting on them restarts the clock the same way.
  - Each resume records the minutes waited and the old and new due dates on the timeline and in the audit log.
- **Billing captured at completion** (`lib/desk/billing-capture.ts`), in the month of completion in the Desk time zone:
  - **Included:** within the agency's monthly allowance for the category. Agency overrides beat the plan, and "unlimited" is supported.
  - **Overage:** the allowance is used up, so it is marked as unbilled overage.
  - **Non-billable:** internal work such as QA Review, which never touches the allowance.
  - **Not yet classified:** the agency has no plan, or its plan has no allowance for that category yet (D1). The month is recorded, the reason is stored, and nothing is guessed.
  - **A task is included only if all its units fit;** it's never split across included and overage.
  - **Reopening a completed task clears its billing and returns its allowance units,** so the next completion can use them.
  - **Invoiced work can't be reopened** (a new request is filed instead).
  - **Cancelled work is never billed.**
- **Late classification (`classifyPendingBilling`):** once the client confirms allowances (D1), one run classifies all pending completed work, oldest first, in the month it was completed. Each one is logged as a system action, and re-running changes nothing.
- **Repair step extended:** `npm run db:seed:desk` also fills the new waiting counter on any task stored without it. Prisma refuses to read a task that's missing a required field.

**Design decisions:**

- **Allowance use is counted atomically** (a counter per agency, month and category, using the same mechanism as task numbers). It isn't recounted on each completion, so two tasks completed at the same moment can never both take the last included unit.
- **When a completion fails to save,** for example because two people completed the same task at once, the allowance unit it took is returned.
- **Expiration-anchored targets don't move when paused,** because a policy expires on its date regardless of waiting.

**Issues:** none. All tests passed on the first run. Two deliberate faults confirmed the key tests aren't passing by accident:
- **Removing the "give the unit back" step** was caught by the double-completion test.
- **Making the allowance counter non-atomic** was caught by ten tests, including three simultaneous completions all being marked "included".

**Verified:** `prisma validate` passed · `prisma db push` in sync · `tsc --noEmit` exit 0 · **43 tests passed** (`script/verify-desk-clock-billing.ts`):
- the clock rules on fixed dates (stop, switch, resume, weekend, accumulation, expiration-anchored, cancelled, no due date, old data);
- real tasks paused for a week of business time and resumed (due date moved by exactly the wait, original commitment unchanged, audit and timeline details);
- the agency-reply resume;
- billing on a temporary plan: included, overage, reopening and returned units, agency override, multi-unit tasks, unlimited, non-billable, no plan, not configured, cancelled, late classification and re-run;
- invoiced work protected;
- three simultaneous completions with one unit left;
- the same task completed twice at once;
- temporary records removed.

Module 1–12 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76 passed (**513 in total**).

**Module 14 — Navigation shell (✅ complete, 30 Oct 2026)**

**Delivered:**

- **Three Desk areas, each with its own sidebar**, from one shared shell (`app/components/desk/DeskShell.tsx`):
  - **`/desk` (Agency Portal):** Overview, Requests, New request, Accounts, Messages. Agency admins also see Import and Team access.
  - **`/desk-ops` (Account Manager / Pod / VA Portal):**
    - VAs see Overview, Pod queue and My tasks.
    - Account Managers also see Agencies, Messages and Turnaround.
    - Operations Managers and Super Admin also see Workload and Usage & audit.
  - **`/super-admin/desk` (Insurigence Admin, Desk setup):** Overview, Agencies, Staff, Pods, Routing & targets, Business calendar, Follow-up rules.
- **24 placeholder pages.** Each one names the module that will build it. The three overview pages already show real facts:
  - **Agency:** the agency's name, whether the user sees the whole book or only assigned accounts, and their Account Manager.
  - **Account Manager:** how many agencies they manage.
  - **VA:** their pods and how many agencies they can work for.
  - **Setup:** agencies using The Desk, active pods and active Desk staff.
- **Access is checked on the server for every page,** using the same Desk scope as the access layer, so it's never just a link hidden from the sidebar:
  - Users who belong in another area are sent there. For example, a VA opening `/desk` lands on `/desk-ops`.
  - Pages limited to some roles are enforced. A CSR opening Import, or a VA opening Workload, is sent back to their overview.
  - Agency users whose agency hasn't turned The Desk on see a clear "not set up for your agency yet" page.
- **Post-login landing by role:** Super Admin goes to Super Admin. Operations Managers, Account Managers and VAs go to `/desk-ops`. Agency users go to the dashboard as before, with a new "The Desk" link in the header and sidebar when their agency uses it.
- **Desk staff no longer see the agency app** (leads, intake, proposals). If they open it, they're sent to their own area.
- **Login redirect hardened:** the `?redirect=` after sign-in is followed only if it's a page on this site. Before, any address was followed, so a crafted link could send a user to another site after login.

**Design decisions:**

- **Operations Managers can use Desk setup** (`/super-admin/desk`) but no other Super Admin page. The access layer already treats them as platform-wide, and setup is their job. All other Super Admin pages and APIs remain Super Admin only.
- **Agency users still land on the dashboard,** because the placement tools remain their main product. The Desk is one click away.
- **Import and Team access are for agency admins only.** Q3 makes the agency admin responsible for permissions, and loading the book of business is the same kind of decision. This can be widened later.
- **One list of pages drives everything:** the sidebars, the role limits, the placeholders and the tests. A page can't be added to the sidebar without a role rule, or the other way round.

**Issues:**

- **Redirects inside the existing Super Admin frame are streamed rather than sent as a 307 header.** That frame is drawn in the browser, so when an AM or VA opens a Desk setup page, the redirect arrives in the page body instead. I confirmed the response contains no setup content, only the redirect, and the browser follows it. The `/desk` and `/desk-ops` areas give a normal 307.
- **An early version shared a constant with the access layer in a way that would have put server code in the browser bundle.** Caught before testing. The constant now lives in a small pure file, and a test guards against it happening again.

**Verified:** `tsc --noEmit` exit 0 · **80 tests passed** (`script/verify-desk-navigation.ts`):
- the landing page for all 7 roles;
- the exact sidebar for each role;
- every sidebar entry has a page, inside its own area, rendering its own entry;
- every area has a server-side layout;
- the navigation rules contain no server code;
- active highlighting;
- role-limited pages refused;
- agency-app and Super Admin rules, including a look-alike path;
- safe login redirects (`//`, `https://` and backslash tricks refused);
- links between areas;
- who gets into which area, against real scopes for 9 temporary users, including "not enabled", a deactivated user and the no-redirect-loop guard;
- overview facts;
- temporary records removed.

**Live check:** the app was started and 22 requests were made as real signed-in users of every role (anonymous, CSR, agency admin, agency without The Desk, VA, AM, Operations Manager, Super Admin). Pages render or redirect as expected, and the session reports whether the agency uses The Desk. The temporary users, sessions and agencies were removed afterwards.

Module 1–13 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43 passed (**593 in total** with this module).

### Phase 1 — Admin Setup (13 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 15 | Enable The Desk per agency; assign primary / backup AM; Desk profile (AMS system, instructions, plan and allowance overrides) | 3.0 | ✏️ Q1, Q6 | ✅ Done |
| 16 | Internal staff management: create / invite / deactivate AMs, VAs, Desk Admins / Operations Managers (reuses invite flow) | 2.5 | | ✅ Done |
| 17 | Pod management: create / edit pods, add / remove VAs, authorize pods and named VAs per agency, VA sensitive-data permissions | 3.0 | ✏️ Q4 | ✅ Done |
| 18 | Routing and service-level editor: request type → pod, default priority; targets by type, complexity and priority; per-agency agreement overrides | 2.5 | ✏️ Q5 | ✅ Done |
| 19 | Business calendar editor: business hours, time zone, holidays | 2.0 | 🆕 Q5 | ✅ Done |

**Module 15 — Per-agency Desk setup (✅ complete, 5 Nov 2026)**

**Delivered:**

- **Agencies list** (`/super-admin/desk/agencies`): every agency with its Desk status, Account Managers, plan and AMS, with search and an on / off filter.
- **Setup form for each agency,** with a checklist of what's still missing (primary Account Manager, plan, AMS, an authorized pod):
  - **Turn The Desk on or off.** Access changes immediately for the agency's users, its Account Managers and VAs. Turning it off while requests are open needs a confirmation that states how many.
  - **Primary and backup Account Manager.** Each must be an active Account Manager, they must be different people, and a backup needs a primary.
  - **AMS and profile (Q1):** the AMS (or "Other" with its name), instructions for Desk staff, and where the logins are kept in the password manager.
  - **Credential guard in force.** Text that reads like a password is refused in the instructions, the login location, the AMS name and the plan notes. This applies the client's rule that passwords are never stored in The Desk.
  - **Plan (Q6):** plan, start date, negotiated price (required for "Complete from $4,000"), managed-accounts override, notes.
  - **Allowance overrides per service:** use the plan's allowance, set a number, or unlimited.
- **When the Account Manager changes,** open requests move to the new one. Completed work keeps who handled it. If a request is still assigned to the person removed, the admin is told, because that person can no longer see it.
- **Waiting billing is classified automatically.** When a plan is saved, work completed earlier without an allowance is classified, oldest first, and the admin is told how many.
- **Every save is logged once,** with who, when, the IP address and which fields changed. Instructions and the login location are never copied into the log. Saving a form with no changes writes nothing.
- **Access:** Super Admin and Operations Managers only. Other roles get a 403, and the refusal is logged.

**Design decisions:**

- **The checklist advises and doesn't block.** An agency can be turned on before it has a plan or Account Manager. Staff and pod screens arrive in Modules 16–17, and missing billing data leaves work unclassified rather than wrong.
- **Two admins editing the same agency:** the second save is refused with "someone else just changed this agency", rather than silently overwriting the first.
- **Allowance changes don't reclassify work already classified.** They apply to what's completed from then on, and to work still waiting.

**Issues:**

- **Audit accuracy:** the form sends every field on each save, so the first version logged fields as changed when they weren't. It now compares against stored values.
- **Test gap found by deliberate faults:** removing the protection against overwriting another admin's save wasn't caught, because two truly simultaneous saves are also stopped by the database. A new test forces another save to land between this one's read and write.
- **Not yet clicked through in a browser.** The pages compile and are served, and the API behind them was exercised over HTTP as real users. The form's on-screen behaviour gets its walkthrough in Module 45, unless checked sooner.
- **Open point: no screen for plan-level allowances.** Module 15 sets them per agency. When the client's numbers arrive (D1), the plan-wide allowances need a screen or a one-time data entry. No module currently covers this.

**Verified:** `tsc --noEmit` exit 0 · **98 tests passed** (`script/verify-desk-agency-setup.ts`):
- who may read and save;
- list search and filters;
- turning on and off, and the effect on access;
- Account Manager rules, open work moving, access removed;
- AMS rules and the credential guard in all four text fields, with ordinary mentions allowed;
- plan rules, price and overrides;
- no-change saves;
- removing a plan;
- late billing classification (allowance of 1: oldest included, next overage);
- out-of-date, simultaneous and interleaved saves;
- audit contents;
- temporary records removed.

**Deliberate faults:** six were introduced one at a time (race guard, open work moving, credential guard, platform check, no-change detection, late classification). All six were caught, and the file was restored.

**Live check:** the app was started and 20 requests were made as real signed-in users (anonymous, agency admin, Account Manager, VA, Operations Manager, Super Admin): refusals, a full save over HTTP, an out-of-date form, a refused credential, and both pages served. No server errors. Temporary records were removed.

Module 1–14 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80 passed (**691 in total** with this module).

**Module 16 — Internal staff management (✅ complete, 5 Nov 2026)**

**Delivered** (`/super-admin/desk/staff`):

- **Staff list:** Account Managers, VAs and Operations Managers, with search and filters by role and status. Each row shows invite status (sent or expired) and how many agencies, pods and open requests the person has.
- **Invite:** the existing single-use link, valid for 72 hours. The invitee sets their own password, so no password is ever sent or seen. If the email can't be delivered, the invite still exists and the admin is given the link to share.
- **Resend invite:** a new link, and the old one stops working.
- **Edit name.**
- **Deactivate,** which takes effect immediately and never waits for a handover:
  - The person is signed out and can't log in, and any unused invite link stops working.
  - Their open requests return to the queue. Work in progress restarts as New. Work waiting on the agency, carrier or insured stays waiting, with the clock still stopped. The task history records this.
  - Open requests under them as Account Manager move to the agency's backup, or to nobody if there's no active backup.
  - The admin is told which agencies now have no active Account Manager.
- **Reactivate:** agency and pod assignments come back, because they're kept on record.
- **Logging:** every action is in the audit log. Invite links are never logged.

**Bug fixed in Module 12's code:** new requests were attached to an agency's primary Account Manager without checking that person was still active. They now go to the first active one, primary then backup, or to nobody.

**Design decisions:**

- **Only a Super Admin can manage Operations Managers.** They hold platform-wide access, so they can't create or remove their own peers.
- **No role changes on this screen.** Moving someone from VA to Account Manager has consequences for agencies and pods, and the plan doesn't call for it. The existing Super Admin users page can still change a role.

**Issues:**

- **Simultaneous invites:** two invites for the same email at the same moment caused a server error. Found by a test; now a clear "already exists" message.
- **Old invite links weren't being revoked** in the first version, because of the known MongoDB rule that a filter on "empty" misses a field that was never set. Found by the tests before commit and now fixed.
- **Open point: the older Super Admin users page bypasses these rules.** Deactivating Desk staff there sets them inactive and they lose access at once, but their open requests aren't returned to the queue. It should send Desk staff to this screen, or use the same code.
- **Limits of the live check:**
  - Successful invites used a stand-in sender, so **no real invite email has been sent or seen in an inbox.**
  - The `/staff/[id]` route ran directly with real signed-in requests, not through the web server, and the invite page itself wasn't loaded. The test server's worker for such addresses had failed, and its restart wasn't possible.
  - The screen has not been clicked through in a browser.

**Verified:** `tsc --noEmit` exit 0 · **86 tests passed** (`script/verify-desk-staff.ts`):
- who may manage whom;
- invite rules, tidy email, no password, link lifetime, audit without the link;
- email failure;
- simultaneous invites;
- resend replacing the old link;
- invite states;
- rename;
- deactivating a VA (session ended, each status handled, history, audit);
- deactivating an Account Manager (backup cover, agencies flagged);
- new work skipping someone who left;
- reactivation;
- temporary records removed.

**Deliberate faults:** six were introduced one at a time (peer management, sessions, invite revocation, returning work, Account Manager cover, new-work routing). All six were caught, and the code was restored.

**Journey check:** 27 checks with real signed-in users: refusals, invite, cannot log in before accepting, accept and sign in, link can't be reused, lands in operations, deactivate (session ends, login refused), reactivate (login works). No real email was sent, and temporary records were removed.

Module 1–15 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98 passed (**777 in total** with this module).

**Module 17 — Pod management (✅ complete, 5 Nov 2026)**

**Delivered** (`/super-admin/desk/pods`, three tabs):

- **Pods and members:** create, rename, describe and switch pods off or on; add and remove VAs and Account Managers. A pod still in use (request types routed to it, follow-up rules, open requests) can't be switched off, and the message says what's using it.
- **Agency access:** for each agency and pod, one of **Not authorized, Whole pod, or Named VAs only** (Q4: "restrict certain agencies or tasks to specific employees"). Only VAs in the pod can be named.
- **VA permissions:** Financial and Personal documents are granted per VA. General and Policy documents are open to every VA on work they're authorized for.
- **All changes apply immediately,** because the access layer reads these settings on every request. Each is in the audit log, with before and after where relevant.
- **Work follows access.** When a change means a VA can no longer see a task assigned to them, it returns to the queue in the same step (work in progress restarts as New; waiting work keeps waiting with the clock stopped), and the admin is told how many. Account Managers keep their tasks, because their access comes from the agency, not the pod.
- **Leaving a pod also removes access naming that person in it,** so adding them back later doesn't quietly restore it.
- **Older Super Admin users page fixed** (open point from Module 16): deactivating or reactivating Desk staff there now follows the same rules as the Staff screen. Agency users behave as before.

**Design decisions:**

- **Named access means only those VAs.** Whole pod and named VAs are alternatives for each agency and pod, not combined, so a restriction can't be undone by a leftover whole-pod setting.
- **Seeded pods can't be switched off yet,** because request types route to them. Module 18's routing editor is where they can be moved.

**Issues:**

- **My test run switched off a real pod in the shared database.** One deliberate fault removed the "pod in use" guard while a test aimed at a seeded pod, so Pod 1 (Service & AMS) was switched off from 14:58 UTC on 5 Nov until the regression exposed it. I restored it. **Nothing was affected:** the database has no tasks, and Pod 1 has no members or agency access. The test design was the fault: it now uses a temporary pod with a simulated routing count, and a new check confirms all seeded pods stay active. Re-running that fault caught it and left every seeded pod active.
- **Leftover test records removed:** a Module 9 test run on 30 Oct had left 3 agencies and 6 users, tagged as test data with nothing attached. They were deleted. The database has no remaining test agencies or `@example.test` users.
- **Limits of the live check:** a test server is still running and its worker for addresses such as `/pods/[id]` has failed (see Module 16). Those routes ran directly with real signed-in requests. The screen has not been clicked through in a browser.

**Verified:** `tsc --noEmit` exit 0 · **99 tests passed** (`script/verify-desk-pods.ts`):
- who may do what;
- pod rules (names, permanent code, no-change saves);
- member rules;
- all three access states against real VA scopes;
- work returning to the queue on narrowing, removal and leaving a pod, for each status;
- Account Managers' work untouched;
- switching pods off;
- VA grants and revocations applying immediately;
- the older users route, including agency users unchanged;
- seeded pods untouched;
- temporary records removed.

**Deliberate faults:** seven were introduced one at a time. All seven were caught.

**Live check:** 22 checks with real signed-in users: refusals, listing, creating a pod, a duplicate name, granting a permission, adding a member, authorizing a named VA and reading it back.

Module 1–16 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86 passed (**876 in total** with this module).

**Module 18 — Routing and service-level editor (✅ complete, 5 Nov 2026)**

**Delivered** (`/super-admin/desk/routing`):

- **Routing per request type:** choose the pod, or "Unrouted" so the Account Manager triages it, and the default priority.
- **Targets per request type (Q5):**
  - Set by complexity and priority, or left to apply to all.
  - Measured in business hours, business days, or days before expiration.
  - Add, edit and remove, with validation such as "hours or days, not both" and "work must open on or before its due date".
- **Per-agency agreements:** a selector switches from the Desk defaults to one agency. A target added there replaces the default for that agency only.
- **What applies today:** each request type shows the target a normal-priority request would get, for standard and complex, so an admin can see the effect of an agreement. Types with no target stand out.
- **D5 can now be entered without code:** ACORD, Loss Runs, Proposal Prep, QA Review and Other can be given targets as soon as the client confirms them.
- **Every change is in the audit log** with before and after in plain words ("2 business days" to "4 business hours"). Saving with no change writes nothing.
- **Access:** Super Admin and Operations Managers only.

**Design decisions:**

- **Changes apply to new requests only.** Open requests stay in their pod and keep the target and due date they started with, so a date already set never changes silently.
- **Routing is the same for every agency.** Only targets vary by agreement, as the plan describes.
- **Nothing is deleted.** The Desk seeder recreates any missing default, so a deleted rule would come back. "Unrouted" and "removed" switch the record off, and saving the same combination later switches it back on.
- **The target list by agency shows normal priority only.** Priority-specific targets are listed on the type but aren't reflected in the "what applies" line.

**Issues:**

- **Three bugs found by the tests and fixed before commit:** unrouting a request type crashed; a default priority with no pod was accepted silently instead of refused; editing a target without sending a note wiped the existing note.
- **Tests write only to safe data** (lesson from Module 17). They touch only request types with nothing seeded, or temporary agencies. A snapshot of all seeded routing and targets is compared at the end of every run.
- **Fault-check script under-reported.** Two faults first showed as missed because the script counted failure lines only, and those faults stop the suite with an error. Checked again using the exit code: both were caught.
- **Not yet clicked through in a browser.**

**Verified:** `tsc --noEmit` exit 0 · **91 tests passed** (`script/verify-desk-routing.ts`):
- who may read and change;
- what the editor shows, including the client's targets;
- routing rules, unrouting and re-routing, what new requests actually get;
- open requests unchanged after routing and target edits;
- the seeder not undoing an edit;
- target validation;
- priority and complexity targets;
- agency agreements beating defaults for that agency only;
- removing and re-adding;
- seeded data unchanged;
- temporary records removed.

**Deliberate faults:** six were introduced one at a time. All six were caught.

**Live check:** 26 checks over real HTTP with signed-in users: refusals for each role, reading the editor data, saving and clearing routing, an agreement target added, edited and removed, validation and duplicate errors, the page served. Seeded data was confirmed unchanged afterwards.

Module 1–17 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99 passed (**967 in total** with this module).

**Module 19 — Business calendar editor (✅ complete, 6 Nov 2026). Phase 1, Admin Setup, is now complete.**

**Delivered** (`/super-admin/desk/calendar`):

- **Business hours:** time zone, opening and closing times, and working days. D2 can now be entered without code.
- **Worked examples:** the page shows what the saved calendar means for a request made now: when the clock starts, and when a 4-hour and a 1-day target would be due.
- **Holidays:** add and remove, listed by year. These days never count toward a target.
- **Running-out warning:** when the list ends within 90 days, the page says so, because days off would otherwise count as worked. The seeded list ends on 31 Dec 2027.
- **Every change is in the audit log** with before and after. Saving with no change writes nothing.
- **Access:** Super Admin and Operations Managers only.

**Design decisions:**

- **Changes apply from the next calculation.** Open requests keep the due date they already have. Time waited is measured with the calendar in force when the wait ends.
- **Named time zones only.** Fixed offsets such as "+05:30" are refused, because they ignore daylight saving.
- **Hours must open and close on the same day.** An overnight shift can't be entered. If the client needs one, it's a change to the business-time engine.
- **Two admins editing:** the second save is refused rather than overwriting the first.
- **The seeder now fills the holiday list only when it's empty.** Before this, it would have brought back any default holiday an admin removed on purpose. It also means future default holidays won't be added automatically; the warning above covers that.

**Issues:**

- **Business-time code assumed hours never fall inside the daylight-saving jump.** That was safe with fixed hours but not with editable ones. New tests cover opening inside the spring jump, hours inside the repeated autumn hour, nearly round-the-clock days, one-minute days, one-day weeks, and zones with half-hour daylight saving. All passed with no code change, and the outdated comment was corrected.
- **Tests never write to the real calendar** (lesson from Module 17). It's one shared record, so saves go to an in-memory stand-in, holidays use dates in 2099 only, and the real calendar and holidays are compared against a snapshot on every run.
- **Session ended during the fault and regression run.** A killed run skips its own cleanup, so I checked for faults left in the code (none) and for damage to real data (none). It had left one staff test's records (4 agencies, 13 users, 2 tasks, 2 insureds), which I deleted by that run's tag after confirming no other tasks existed. The four suites that hadn't run were then completed.
- **Limits of the live check:** no real calendar change was saved over HTTP, to avoid altering shared data; that path is covered by the tests through the stand-in. The screen has not been clicked through in a browser.

**Verified:** `tsc --noEmit` exit 0 · **72 tests passed** (`script/verify-desk-calendar.ts`):
- who may read and change;
- time-zone, hours and working-day rules;
- no-change saves;
- worked examples;
- audit contents;
- out-of-date, simultaneous and interleaved saves;
- an unseeded Desk;
- open requests keeping their dates while new ones use the new hours;
- holiday rules, and the arithmetic skipping a holiday;
- the running-out warning;
- the seeder leaving an existing list alone;
- unusual hours across daylight saving;
- real data unchanged;
- temporary records removed.

**Deliberate faults:** seven were introduced one at a time. All seven were caught.

**Live check:** 25 checks over real HTTP with signed-in users: refusals for each role, reading the calendar, a no-change save, invalid hours and zone, an out-of-date form, adding and removing a 2099 holiday, the page served. The real calendar and holidays were confirmed unchanged afterwards.

Module 1–18 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91 passed (**1,039 in total** with this module).

### Phase 2 — Insured Accounts (22.5 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 20 | Insured accounts API: CRUD with policies and staff assignments, scoped through the access layer | 3.0 | ✏️ Q3 | ✅ Done |
| 21 | Agency Portal: insured list (search, filter, paging, "my accounts") + add / edit form | 3.0 | | ✅ Done |
| 22 | Insured detail page: profile, assigned producer / CSR, policies, open tasks, documents | 2.5 | | ✅ Done |
| 23 | Agency user permissions: agency admin sets each user's role and book access, and assigns producers / CSRs to accounts (single and bulk) | 2.5 | 🆕 Q3 | ✅ Done |
| 24 | Import engine: server-side CSV / XLSX parsing, header detection, staging rows in an `ImportBatch` | 3.0 | | ✅ Done |
| 25 | Import mapping UI: map any export's columns to Desk fields, with mappings remembered per agency for the next upload | 3.0 | ✏️ Q2 | ✅ Done |
| 26 | Import validation and grouping: several policy rows per insured, insured-only rows, producer matched to agency users, date / premium / policy-status parsing, duplicate detection, preview | 3.0 | 🆕 Q2 | ✅ Done |
| 27 | Import commit, one-click undo of a batch, downloadable import template | 2.5 | | ✅ Done |

**Module 20 — Insured accounts API (✅ complete, 6 Nov 2026)**

This module is the server side only. There is no screen yet; Modules 21 and 22 build the list, form and detail page on top of it.

**Delivered:**

- `lib/desk/book.ts`: list, view, add and edit accounts; add, edit and remove policies; assign and unassign agency staff.
- `app/api/desk/insureds` (list, add), `insureds/[id]` (view, edit), `insureds/[id]/policies` (add), `insureds/[id]/assignments` (assign, unassign), `policies/[id]` (edit, remove).
- `deskUserRequest` in `lib/desk/admin-api.ts`: a guard for Desk APIs open to any Desk user, with what they can reach decided by the access layer.
- New audit actions for policies. Opening an account, each change and each refusal are logged. Logs list field names, never the text entered. The one exception is a removed policy's number, kept so the log shows which policy went.
- New rule in `lib/desk/access.ts`: a new request can't be sent on an inactive account, either directly or through one of its policies.

**Who can do what:**

| | See | Add / edit accounts and policies | Deactivate, assign staff |
|---|---|---|---|
| Agency Owner / Admin | Whole book | Yes | Yes |
| Producer / CSR | Assigned accounts, or the whole book if granted | Yes, on what they can see | No |
| Account Manager | Covered agencies | Yes | Yes |
| Super Admin / Operations Manager | All Desk agencies | Yes | Yes |
| VA | Only what the access layer allows | No (read-only) | No |

**Design decisions:**

- **Another agency's account returns "not found", not "forbidden",** so the answer doesn't confirm the account exists. The attempt is logged.
- **VAs get less detail (Q4, need-to-know).** They don't receive account notes, premiums, policy notes, the staff list or open-request totals, because the server leaves those fields out of the response. Of an account's policies, they see only the one on their request.
- **Agency users can only add to their own agency,** whatever the request says. An Account Manager or platform user must name a covered, Desk-enabled agency.
- **Someone who sees only assigned accounts is assigned to anything they add.** Otherwise a new account would vanish from their own list as soon as they saved it.
- **Protected fields can't be set through the API:** agency, source, import batch, creator and carrier link. Only listed fields are accepted.
- **Duplicate names are refused unless confirmed.** Matching ignores differences in how a name is written. The message says only that a same-named account exists. The form in Module 21 can offer "save anyway". The same policy number can't appear twice on one account.
- **Accounts are deactivated, never deleted,** and not while they have open requests; the refusal gives the count. A policy can be removed only if no request has ever been made on it.
- **Changing a policy's expiration date leaves open requests' due dates alone,** in line with Module 19's rule that existing dates aren't recalculated.
- **Passwords (Q4):** text that looks like a credential is refused in account notes, account descriptions and policy notes. This is a screen for obvious cases, not a guarantee.

**Issues:**

- **Type error in the list view,** from returning the staff list conditionally. Staff are now always read and removed for VAs before the response is built. A test confirms the VA's list still comes back without staff or totals.
- **Two mistakes in my tests, not the code:** an `await` in a non-async function, and one test expecting "forbidden" for a CSR who isn't on the account. The correct answer is "not found". It's now two tests: not on the account gives "not found", on the account but not allowed to assign gives "forbidden".
- **Limits of the check:** the route handlers were called directly in the test process with real signed-in sessions, not through a running web server. The rest of that path is exercised when Module 21's screens are built.

**Verified:** `tsc --noEmit` exit 0 · **155 tests passed** (`script/verify-desk-insureds.ts`), on temporary agencies and users only, none left behind:
- each role's reach, and agency separation;
- VA read-only access and the fields withheld;
- adding, editing and the protected fields;
- duplicates, credentials in notes, deactivation rules;
- policies and removal rules;
- staff assignment, including refusing other agencies' users and Desk staff;
- out-of-date and interleaved saves;
- audit contents, and no entry when nothing changed;
- requests refused on inactive accounts;
- the real route handlers, with signed-in requests.

**Deliberate faults:** ten were introduced one at a time. All ten were caught, and the code was confirmed restored afterwards.

Module 1–19 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72 passed (**1,194 in total** with this module).

**Module 21 — Agency Portal account list and form (✅ complete, 6 Nov 2026)**

**Delivered:**

- **Accounts list** (`/desk/accounts`): search by name, DBA, contact, email, AMS reference or policy number; status filter; "My accounts"; 25 per page. Filters are kept in the address, so a reload or Back returns to the same view.
- **Add and edit** (`/desk/accounts/new`, `/desk/accounts/[id]/edit`): business, contact, address and other details.
- **Deactivate and reactivate** on the edit page, for those allowed to, with the reason shown when it isn't possible.
- `lib/desk/account-form.ts`: the form and filter logic and the field limits, shared by the screens and the server.
- `lib/desk/literal-match.ts`: makes user text safe to search with (see Issues).
- `deskPageAccess` in `DeskAreaLayout`: the server-side access check for built pages. Placeholder pages use it too.

**Design decisions:**

- **Rows open the edit page for now.** Module 22 adds the account's own page, with policies and assigned staff, and rows will open that instead.
- **Default view is active accounts.** Inactive ones are one filter away and labelled.
- **"My accounts" appears only for people who see the whole book.** For anyone else it would change nothing.
- **Duplicate names can be saved after confirming.** The refusal offers "It's a different business: continue anyway". Changing any field withdraws the offer, so it can't save values other than those on screen.
- **If someone else saved first,** the save is refused, what was typed stays on screen, and reloading is a separate choice.
- **Refusals carry a code** (`DUPLICATE_NAME`, `CHANGED_ELSEWHERE`), so screens don't depend on the wording of a message. "Not found" answers carry none.
- **Filters don't go back to the server for the page,** only for the rows, so they respond immediately.
- **Leaving with unsaved changes asks first** from the form's own links, and on closing or reloading the tab. Sidebar links don't ask yet.

**Issues:**

- **Search text was treated as a pattern (found by this module's tests).** Prisma on MongoDB sends `contains`, and `equals` with `mode: 'insensitive'`, to the database as a regular expression without escaping it. Typing "(" gave a server error, ".*" matched everything the user could see, and a crafted pattern could tie up the database. None of this crossed agencies, because the access filter still applied. Fixed in the account, agency and staff searches and the pod name check, which came from earlier modules.
- **The same problem existed outside The Desk.** Fixed straight after this module in a separate commit, with its own test (`script/verify-text-matching.ts`, 11 tests, 9 of which failed before the fix):
  - `app/api/auth/signup/route.ts` checked the agency name this way on the public signup page. An agency name such as "Smith & Co (East)" could sign up, but the same name could then sign up again, because the duplicate check missed it (an earlier draft of this report wrongly said such a name fails). An unclosed bracket was a server error; ".*" reported that an agency exists; a crafted pattern could test which agency names exist or tie up the database, with no sign-in.
  - `app/api/super-admin/users/route.ts` search failed on "(" (Super Admin only).
- **A VA could confirm a policy number through search** on a policy of that account outside their work (a Module 20 gap). Search now covers only policies they may see.
- **Reactivating an account skipped the duplicate check** (a Module 20 gap), which could give two active accounts the same name. It now asks first.
- **An absurd `?page=` value gave a server error** (a Module 20 gap). It now gives an empty page, and the screen steps back to the last real one.
- **Found by the browser check:** the range label changed before the new rows arrived, and each filter click re-rendered the page on the server, so checkboxes lagged. Both fixed.
- **Two mistakes in my tests, not the code:** a wrong session helper call, and a test expecting no match for a search that reduces to the word "a".
- **Limits of the check:** the browser check script is not in the repo, because the project has no browser test tooling and I didn't add a dependency. The check ran in Chrome only, and no person has tried these screens yet.

**Verified:** `tsc --noEmit` exit 0 · **99 tests passed** (`script/verify-desk-accounts.ts`), on temporary records, none left behind:
- form values, changed-field detection and cleared fields;
- filters, the address round trip and bad `?page=` values;
- every form field reaching the server and returning;
- browser code importing nothing from the server;
- paging, status filters, "my accounts" and agency separation;
- odd search input, and literal matching in all four places;
- VA policy-number search;
- refusal codes and reactivation rules.

**Deliberate faults:** fifteen were introduced one at a time. All fifteen were caught, and the code was confirmed restored afterwards.

**Browser check:** 51 checks in real Chrome against a temporary dev server, using temporary agencies and users, with no script errors. This is the first time a Desk screen has been clicked through. Covered: paging; typing a search with a bracket; status and "My accounts"; reload; an old link past the end; adding; a refused password; the duplicate flow; editing; someone else saving first; leaving with unsaved changes; deactivate and reactivate; Back to a filtered list; another agency's account; a producer's narrower view; an agency without The Desk; not signed in; phone width. The screens were also checked by eye from screenshots. The server was stopped afterwards and no records were left. The admin screens from Modules 15–19 are still not clicked through.

Module 1–20 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72, 155 passed (**1,293 in total** with this module).

**Module 22 — Account page (✅ complete, 6 Nov 2026)**

**Delivered:**

- **The account's own page** (`/desk/accounts/[id]`): details, assigned staff, policies, open requests and documents. List rows and a newly added account now open it, and the edit form's back link returns to it.
- **Policies:** add, change and remove on the page.
- `GET /api/desk/insureds/[id]/overview`: the account with the open requests and documents this user may see, through the access layer's filters.
- `lib/desk/policy-form.ts`: the policy form's logic and field limits, shared by the screen and the server.

**Design decisions:**

- **Agency users see the simplified status only.** A request waiting on a carrier or in QA reads "In progress"; one waiting on the agency reads "Needs your attention" and stands out. Due dates, pods, assignees, billing and restrictions are not sent.
- **Documents:** agency users see only files shared with the agency; VAs only the categories they hold, on work they can see. Removed files are hidden from everyone. Storage locations are never sent. The log records which documents were listed.
- **Assigned staff is display only here.** Assigning people is Module 23, as planned.
- **Documents can't be opened yet, and requests aren't links.** Opening a file, with its logging, is Module 30; the request page is Module 33. Documents can't be uploaded until Module 30, so that section is empty on real accounts until then.
- **A subtask is part of its parent's request,** so it isn't listed or counted separately, here or in the account list.
- **The page shows the newest 50 requests and 50 documents,** with the true total. The full tracker is Module 33.
- **A policy must name something:** a number, line of business or carrier. This is checked in the form and on the server. Imports have their own rules (Module 26).
- **Premiums are worked out in whole cents from the digits, and policy dates are read as text,** so rounding and time zones can't change them.
- **The website field is only a link if it is http or https.** A stored "javascript:" address is shown as plain text.

**Issues:**

- **Found by the browser check:** a hidden table heading stretched the page sideways by 210 px at phone width, and file names broke into fragments on a phone. Both fixed.
- **My test's cleanup failed on the first run** because tasks with subtasks can't be deleted first, leaving that run's temporary records in the shared database (2 agencies, 8 users, 1 pod, 59 tasks, 3 accounts). I checked that they were only that run's records, deleted them by tag, and fixed the cleanup. Another test mistake counted a view logged by an earlier step.
- **A small mismatch remains:** deactivating an account is refused while any task on it is open, subtasks included, but the page counts top-level requests only. If a request closes while its subtask stays open, the refusal's count won't match the page. Subtasks arrive in Module 38, which should settle this.
- **Limits of the check:** Chrome only, the browser script is not in the repo, and no person has tried this page yet. Sidebar links still don't warn about unsaved changes.

**Verified:** `tsc --noEmit` exit 0 · **154 tests passed** (`script/verify-desk-account-detail.ts`), on temporary records, none left behind:
- premium parsing and exact cents, the policy form, links, dates in other time zones;
- browser code importing nothing from the server;
- what an agency admin, an assigned or unassigned producer, another agency, an Account Manager and a VA each get;
- nothing internal reaching an agency user; no storage location reaching anyone;
- restricted requests and ungranted categories hidden from a VA;
- logging, long lists, policy rules, out-of-date saves, and refusals over HTTP.

**Deliberate faults:** twenty were introduced one at a time. All twenty were caught, and the code was confirmed restored afterwards.

**Browser check:** 65 checks in real Chrome against a temporary dev server, using temporary agencies and users, with no script errors. Covered: list to page and Back to the filtered list; everything the page shows; internal files absent; adding a policy, with empty, bad-premium, wrong-order-date and password refusals; changing; someone else saving first; leaving with unsaved changes; removing; edit and back; a new account; a stored script link not running; inactive accounts; another agency; assigned and unassigned producers; not signed in; phone width. The screens were also checked by eye from screenshots. The server was stopped afterwards and no records were left.

Module 1–21 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72, 155, 99 passed (**1,447 in total** with this module).

**Module 23 — Agency user permissions and assigning staff (✅ complete, 6 Nov 2026)**

**Delivered:**

- **Team access screen** (`/desk/team`): everyone in the agency, with their role, book access and how many accounts they hold. The Owner / Admin changes role and book access there. "Invite someone" links to the existing `/team` page, which still handles invites and deactivating people.
- **A person's page** (`/desk/team/[id]`): their accounts, plus adding or removing accounts in bulk, by ticking rows or by acting on everything in the current list.
- **Assigned staff on the account page:** add and remove people, for those allowed to manage the account.
- `lib/desk/team.ts`, `lib/desk/team-form.ts` and the `/api/desk/team` routes. The account list gains `assignedTo` / `notAssignedTo` filters, and `GET /api/desk/insureds/[id]/assignments` lists who can be assigned.

**Design decisions:**

- **Who may change access (Q3):** the agency's Owner / Admin and Insurigence admins. Account Managers may assign people to accounts (the Module 20 rule) but may not change roles or book access.
- **Guards on changing access:** nobody can change their own access. Only Owner / Admin, Producer and CSR can be set. An agency always keeps one active Owner / Admin, even if two admins demote each other at the same moment. An admin demoted a moment ago can't act on an old session. A screen that is out of date is refused.
- **Book access is cleared when someone becomes an Owner / Admin,** so an old grant doesn't come back if they are later demoted.
- **Bulk changes are all or nothing.** If any account is outside the person's scope or agency, nothing changes and the refusal is logged. The limit is 5,000 accounts at a time. A bulk change writes one log entry with the count and the account ids.
- **Need-to-know (Q4):** people in another agency read as not found. VAs can't filter by person, so the list can't reveal assignments. No password or hash is sent.
- **Logged:** access changes (with from and to), assignments and refusals. Viewing the team list is not logged.

**Issues:**

- **Open question for the client:** Q3 says "the agency admin manages these permissions", but Account Managers can assign people to accounts under the Module 20 rule. The comment on `canManageAgencyAccess` in `lib/desk/access.ts` says Account Managers don't manage access. Roles and book access are admin only; whether an Account Manager may assign people needs the client's answer.
- A test proved nothing: the VA filter check passed because that VA could see no accounts at all. A deliberate fault exposed this. The VA now has real work on two accounts, and the check covers both filters.
- A Module 22 test listed the imports allowed in `AccountDetail.tsx` and needed the new `AssignedStaff` added. That was a test update, not an app fault.
- Demoting an admin updates the agency record, so an Agency setup form open at that moment gets a "changed elsewhere" refusal. This is rare and safe.
- Filters on a person's page aren't kept in the address, so Back resets them.
- On a phone, the team table scrolls sideways inside its card to reach book access. The page itself doesn't overflow.
- Sidebar links don't warn about unsaved changes.
- The first load of the team screen took 29 s in the development server while the route compiled. Other loads weren't timed, and a production build hasn't been measured.

**Verified:**

- `script/verify-desk-team.ts`: 143 tests passed.
- 27 deliberate faults, one at a time: 26 caught the first time, and the VA filter fault after the test was fixed (see Issues). The code was restored and compared afterwards.
- 60 browser checks in Chrome only, with temporary agencies and users, at desktop and phone widths, and screenshots viewed. The browser script isn't in the repo, and no person has tried the screens.
- No test records left behind.
- Type check clean.

Module 1–22 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72, 155, 99, 154 passed (**1,590 in total** with this module). The team and account page suites were re-run after their final test edits; no app code changed after the full run.

**Module 24 — Import engine (✅ complete, 7 Nov 2026)**

**Delivered:**

- **Reading files** (`lib/desk/import-parse.ts`): CSV, TSV and text exports, and `.xlsx` / `.xlsm` workbooks. CSV handles Windows and UTF-16 encodings and comma, tab, semicolon or pipe separators. Workbooks keep dates as dates, leading zeros (`00742`) and long id numbers intact, and hidden sheets are not offered.
- **Finding the column names** (`lib/desk/import-headers.ts`): looks through the first 25 rows, so a report title above the table doesn't matter. Columns with no name or a repeated name get a unique one.
- **Staging** (`lib/desk/imports.ts`): each row is stored as an `ImportRow`, in an `ImportBatch` the next modules work from. Nothing reaches the book of business until the import is committed (Module 27).
- **Routes** under `/api/desk/imports`: upload and list; read, correct the header row and discard one import; read its rows in pages.
- **Limits:** 9 MB file, 96 MB unpacked, 50,000 rows, 200 columns, 10,000 characters a cell, 10 unfinished imports per agency. Each refusal says what was wrong.
- **No screen in this module.** `/desk/import` stays a placeholder until Module 25.

**Design decisions:**

- **Passwords are left out before anything is saved (Q4).** A column labelled like a password, in the first 25 rows, is blanked in full. So is any cell that reads like a credential. The upload reports the affected column letters and a count, never the values, and changing the header row can't bring them back.
- **Who may import:** the agency's Owner / Admin and Insurigence admins, as line 529 of this plan says. Account Managers, Producers, CSRs and VAs are refused. Someone in another agency gets a 404, and the refusal is logged.
- **Everything is logged with counts only:** staged, refused, viewed, header changed, discarded. Client data and file names stay out of the log.
- **The original file is not kept.** Only its rows are.
- **Rows are stored as a list of cells lined up with the column names,** not keyed by column name, because a file can name a column `__proto__` or `$where`. Rows above the header are stored too, so the user can pick a different row. This replaces the earlier description of `ImportRow` in Module 3 and adds format, sheet, header and screening fields to `ImportBatch`.
- **Header detection is a best guess.** The batch records whether it is confident, so the Module 25 screen knows when to ask.
- **Two small new libraries instead of a spreadsheet package:** `fflate` for unzipping and `saxes` for reading the XML. The npm `xlsx` package is stuck on an old version and `exceljs` has had no release since 2023 and no defence against zip bombs. Unpacked size is counted as it unpacks, and XML document types are refused.
- **Direct database commands for writing and deleting rows.** Prisma's `createMany` managed about 326 rows a second here, too slow for a full book inside one request; direct inserts managed about 3,445. Cells stay plain strings, and the write count is checked because these commands report failure in their result.
- **A batch stays marked FAILED until all its rows are in,** so one that stops halfway is never taken for a finished one. If saving fails, its rows and batch are removed.

**Issues:**

- **Upload failed on many-entry zip files for the wrong reason:** `fflate` overflowed the stack before the 5,000-entry limit. The limit is now 2,000, tested at 1,990, 2,001 and 50,000 entries.
- **Full-size uploads were too slow** (found when a 50,000-row test ran past my time limit), which led to the direct inserts above.
- **Deliberate-fault run, interrupted:** the session ended during the first run and left one fault in `lib/desk/imports.ts`, plus 3 agencies, 7 users, 3 batches and 13 rows of test data under one run tag. The fault was reversed and confirmed by checksum, and the records removed by that exact tag. Results after the machine ran out of memory had been counted as caught when the process had simply died. They were discarded, and the fault script now counts only runs that finish. The suite wasn't identified as the cause of the memory shortage.
- **Faults that first went uncaught:** 7 in all. 5 were test gaps, now covered: title-row and data-row detection, an Account Manager naming their own agency, the status while rows are being written, and a change landing between the check and the write. The other 2 led to a test for harmless document types and the removal of a redundant guard. No test gap hid an app bug.

**Limits to know about:**

- **No genuine Microsoft Excel file or real AMS export has been tested.** Workbooks came from `exceljs` and `openpyxl`, plus hand-built test files. Sample exports from the client are needed before this can be called proven.
- **Old `.xls` files are refused,** with instructions to re-save as `.xlsx`. AMS exports are often `.xls`, so the client should confirm whether theirs are.
- **Staged rows have no automatic expiry.** They stay until discarded or committed, limited to 10 unfinished imports per agency. They are client data, so an expiry may be wanted.
- **The upload runs inside one request,** and parsing a large file briefly blocks the server. Timings are from the dev server on this machine; production has not been measured.
- **Password detection has limits.** A column label is matched on the whole cell in the first 25 rows, so an unusual label can slip past, and a false match drops a real column (which is reported).
- **A cell starting with `=` stays as text.** That matters if rows are ever exported back to a spreadsheet.

**Verified:**

- `script/verify-desk-imports.ts`: 259 tests passed.
- 52 deliberate faults, one at a time: all caught after the changes above. The code was restored and compared by checksum.
- Real dev server with a temporary agency: a 50,000-row, 5.13 MB CSV uploaded in 20.2 s with all rows stored, and discarded in 15.6 s. A 9.000 MB file (27,026 rows) arrived whole. 9.20 MB and 12 MB files were refused. A workbook uploaded, and the server kept answering.
- Workbooks written by `exceljs` and `openpyxl` read correctly: dates, rich text, formula results, `00742`, a hidden sheet not offered, and column names on row 3. A formula with no saved result reads as blank.
- No test records left behind: 0 import batches and 0 import rows in the database afterwards.
- Type check clean.

Module 1–23 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72, 155, 99, 154, 143 passed (**1,849 in total** with this module), plus the text-matching (11) and user-responses (13) suites. Only the import tests changed after the full run, and that suite was re-run.

**Module 25 — Import mapping screen (✅ complete, 7 Nov 2026)**

**Delivered:**

- **Import page** (`/desk/import`): upload a CSV or Excel file, pick the sheet if a workbook has several, and see earlier imports with their status, row count, Continue and Discard. A file over the 9 MB limit is refused before it is sent.
- **Mapping page** (`/desk/import/[id]`): every column in the file is listed with example values and a dropdown of Desk fields, plus a label saying where the suggestion came from (saved, remembered, or guessed from the name). Choosing a field already in use moves it to the new column.
- **Header row:** shows which row was read as the column names, and lets the user pick another from the first 25 rows or say the file has no column names. It opens by itself when the system isn't confident.
- **Fields** (`lib/desk/import-fields.ts`): the Q2 list. Account: named insured (required), DBA, contact name, email and phone, website, address, industry, description, notes, the AMS's client reference and assigned producer. Policy: number, line, carrier, effective and expiration dates, premium, status, notes and reference.
- **Remembered per agency** (new `ImportColumnMemory`): saving a mapping remembers each column name's field, and the next upload starts from that, even when columns have moved or changed case. Columns the agency turned down stay turned down. Another agency never sees it.
- **Saving** (`GET` / `PUT /api/desk/imports/[id]/mapping`): checked against the file's real columns, refused if someone else changed the import first, and logged as `import.mapped` with field names only, never the file's text.
- **Notes on screen:** says when no policy column is chosen (accounts only) and when no expiration date is chosen, since renewal work relies on it. Insured-only files are allowed, as Q2 asks.

**Design decisions:**

- **Memory is by column name, not by whole file layout.** A client export and a policy export from one AMS share one memory, and a new column doesn't throw away what was learned. Generated names such as "Column B" aren't remembered, and neither are columns simply left out, unless the system would otherwise have suggested them. Otherwise stray names from a client's file would be kept.
- **Memory is saved when the mapping is saved, and stays after a discard.** The choice is what's being learned, so it doesn't wait for the import to finish.
- **Guesses need an exact known name.** "Company" suggests carrier and "Company Name" suggests named insured. These are suggestions the user confirms, and nothing is imported without that.
- **Saving stops at "saved".** The screen says plainly that checking rows and previewing aren't available yet. Those come in Modules 26 and 27, and nothing reaches the book until then.
- **Only Owner/Admin has the screen.** Insurigence admins can reach the same actions through the API with `?agencyId`, but have no screen for picking an agency. Account managers are refused.
- **A different sheet means uploading again.** The file stays in browser memory while the choice is made, and the earlier sheet's import is removed first, so it doesn't count against the limit on unfinished imports.

**Issues found and fixed:**

- **A Module 24 bug:** two changes colliding on the header row or a discard gave a server error instead of "changed elsewhere". The Module 24 test only counted the winners, so it missed this. Changing the header row, discarding and saving now share one fix, tested for both database error types.
- **Choices being reset:** in the browser run, a slow second page load overwrote what the user had picked, and those choices were then saved as suggestions. Only the latest load now applies.
- **A heading far too large:** "Upload a file" picked up the site's global heading style. Only a screenshot showed this. It's fixed and reconfirmed by a new screenshot.
- **A test gap from the deliberate faults:** nothing checked that correcting a remembered choice replaces the old one. A test was added and now catches that fault.

**Known limits:**

- A wrongly chosen header row could store a mapped data value as a column name in the agency's memory. This is a small risk: it needs the user to confirm the wrong row and map that value.
- Only the assigned producer is mapped, as Q2 lists. A CSR column isn't offered, though it would be easy to add.
- The header picker shows the first 25 rows only.
- Each visit to the mapping page logs `import.viewed`, so a repeat visit adds an entry.
- One browser run gave a single 404 on `/desk/import` from the dev server. It didn't happen again on later runs. It looks like a dev-server cache glitch, but the cause isn't confirmed.
- Tested in Chrome only, by script. No person has used these screens yet, and no real AMS export or genuine Excel file from an agency has been tried. **Sample exports from the client are still needed.**

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-import-mapping.ts`: **125 passed**, against the shared database using temporary agencies and users, removed afterwards. 36 deliberate faults were put into the code: 35 caught (one after the test above was added). The other doesn't change behaviour: a list sent to the route is still refused with a 400, by validation instead of the first check, so no test could tell them apart. Checksums confirm all the faults were removed.

Browser run in Chrome: **40 checks passed** against the running app, covering upload, mapping, remembering on the next upload, the header picker, password screening, several sheets, two people changing one import, another agency being refused, and phone width with no sideways scrolling. Screenshots were viewed.

Module 1–24 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72, 155, 99, 154, 143, 259 passed (**1,974 in total** with this module), plus the text-matching (11) and user-responses (13) suites. Only the mapping tests changed after the full run, and that suite was re-run.

**Module 26 — Import validation, grouping and preview (✅ complete, 7 Nov 2026)**

**Delivered:**

- **Reading the cells** (`lib/desk/import-plan.ts`, no server code, so the rules can be tested alone): dates (YYYY-MM-DD, M/D/YYYY, M/D/YY, month names, DD-Mon-YY, with any time removed; years 1950–2150), premium (whole cents worked out from the digits; `$`, commas and USD allowed; a third decimal rounds; negatives refused), and policy status (a list of common AMS words). Blank, `-`, `N/A`, `none` and `null` count as empty.
- **Grouping:** several policy rows become one account with several policies, and insured-only rows become accounts with no policy (Q2). The client code decides the group. A row with no code joins the only code used for that name. If a name has two codes, they stay separate accounts with a warning.
- **Producer:** matched to the agency's active users by email, "Jane Smith" or "Smith, Jane". Two people with the same name match neither. Names that match nobody are listed for the user, and the account goes in with no producer.
- **Matching the book:** by client code, then by the same name. A same-named account with a different code becomes a new account with a warning. Two possible matches mean the row is left out rather than guessed.
- **Duplicates:** a policy number repeated within an account keeps the latest expiration. Rows with no number compare line, carrier and dates. A policy already on the book's account is skipped.
- **Preview** (`/desk/import/[id]/preview`, `GET /api/desk/imports/[id]/preview`): figures, a choice for accounts already in the book, notes, a table of problems by row, and what will go in. Shows the first 50 accounts and first 200 problems, with totals. Logged as `import.previewed`, with counts only.

**Design decisions:**

- **A row with an error is left out whole;** the rest can still import, and a corrected file can be uploaded later without adding anything twice. Errors: no name, a value too long, a bad date or premium, an unknown status on a policy row, policy details with no number, line or carrier, an expiration on or before the effective date, and a total line.
- **Warnings don't stop a row:** a bad email is left blank; a blank status with a past expiration becomes Expired; a stated status is kept even if the date has passed (with a warning); a producer with no match; account fields that disagree (the first row wins).
- **Dates read month first,** as these are US agencies. A day-first file would misread some dates and refuse others.
- **An import never changes an account already in the book:** not its details and not its people. It adds new policies, or the user chooses to leave those rows out. That choice is for the whole file.

**Issues:**

- A real bug found by the tests: a spelling difference within a name-only group was described as "same client code". It now compares names.
- On phones the problem table clipped its explanation. The name now sits in the same cell. Found by looking at a screenshot; the automatic checks passed.

**Not done or limited:**

- AMS "continuation" rows with a blank name are errors and don't inherit the name above.
- The choice for existing accounts applies to the whole file, not per account.
- No real AMS export has been tried. The sample files are still needed from the client.

**Module 27 — Import commit, undo and template (✅ complete, 7 Nov 2026)**

**Delivered:**

- **Commit** (`lib/desk/import-commit.ts`, `POST /api/desk/imports/[id]/commit`): the screen sends the figures it showed, and the import stops with `PREVIEW_OUT_OF_DATE` if the book has changed since. Accounts, policies and producer assignments are written in chunks, marked with the batch and source IMPORT. Counts are saved and logged as `import.committed`. The rows are then deleted, since they are a copy of client data.
- **One at a time:** only one import per agency can run, and a double click goes in once (new status `COMMITTING`). If a write fails, what was written is removed and the import can be tried again. If that cleanup fails too, the import stays `COMMITTING` so a retry can't double up, and it can be undone from the list after 15 minutes.
- **Undo** (`POST /api/desk/imports/[id]/undo`): one button on the import list and the result screen. It removes what the import added, but **keeps anything worked on since**: accounts or policies with tasks, anything edited, and accounts with policies added by hand. A kept account keeps its policies. The result says what was removed and kept, with up to 20 names (`ImportBatch.undoSummary`). Logged as `import.undone`, with counts only. It can be repeated if cut short.
- **Template** (`GET /api/desk/imports/template`): a CSV whose columns map themselves, with two policies on one account and one insured-only row, and example dates in the future. Agency admins only.
- **Screens:** the commit button names the counts, a result screen follows it, and the import list shows counts, the undo result and an Undo button.

**Design decisions:**

- **One audit entry per import, with counts,** rather than one per account. Q4's "all actions should be logged" is met at batch level, and each account and policy carries its batch.
- **Producers are assigned with the role PRODUCER,** and only on new accounts.
- **Skipped rows can't be seen again after the result screen,** because the rows are deleted. The file and the preview showed them.
- **Undo uses raw deletes,** checking for tasks and policies immediately before each chunk of 1,000, five chunks at once. Through Prisma's `deleteMany` a full-book undo took 330 s; it's now 108.5 s. The cost: Prisma's own safeguard is replaced by that check, leaving a very small window in which a task created at that exact moment could lose its link. A change seen by the check stops the undo with a 409, and it can be repeated.

**Issues:**

- The deliberate-fault run missed 2 of 121:
  - **Double-click timing:** a real test gap. The old race test didn't reliably hit the moment a second click arrives just after the first has claimed the import. A test now sets up that exact timing, and the fault is caught. The code itself was right.
  - **A premium length check:** it could never decide anything, because the size check after it refuses the same amounts. The check was removed and a 400-digit amount added to the tests.
- A browser check read the list before it had refreshed after undo. The check was wrong and now waits.

**Not done or limited:**

- **Large files on a web host:** at the row limit, commit takes about a minute and undo nearly two, from this machine. A host's request time limit could cut these off. Undo can be repeated, and a stopped commit can be undone after 15 minutes, but the hosting limit is still unknown.
- Nothing warns if the template's example rows are left in the file.
- Insurigence admins can use these through the API only, with no screen. Account managers are refused.
- Unfinished imports don't expire on their own. This is still an open question for the client.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-import-commit.ts`: **323 passed**, 174 of them on the rules alone, against the shared database using temporary agencies and users removed at the end. No test agencies or users were left afterwards, and no import was left in `COMMITTING`.

Deliberate faults: **120 of 120 caught** after the two fixes above (the first run caught 119 of 121, and the removed check took its fault with it). Each fault was judged by a finished run, and checksums confirmed the code was restored.

Browser run in Chrome: **40 checks passed**, covering preview, commit, the result screen, undo, the template and refusals. Desktop and phone screenshots were viewed. Only the unused premium check changed in the app code after this run.

One-off test at the row limit (49,999 rows, 25,000 accounts, 5.4 MB, this machine to Atlas): upload 17.9 s, preview 17.9 s, commit 56–61 s, preview against the full book 16.2 s with nothing added twice, undo 108.5 s with all records removed. This is not part of the suite.

Module 1–25 suites re-run: 21, 22, 28, 26, 31, 33, 31, 37, 61, 46, 58, 76, 43, 80, 98, 86, 99, 91, 72, 155, 99, 154, 143, 259, 125 passed (**2,297 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No tests changed after this full run.

**Module 28 — Task API (✅ complete, 8 Nov 2026)**

**Delivered:**

- **One set of routes for every portal** (`lib/desk/task-api.ts`, `app/api/desk/tasks/`): `GET/POST /api/desk/tasks` (list, file a request), `GET /api/desk/tasks/[id]` (detail with history), and `POST .../status`, `.../assign`, `.../notes`. Each signed-in person is limited to what their role allows, using the scope rules from Modules 9–11. Anything out of reach is a 404 and is logged as a refused access.
- **List** with search (title, account name, `#reference`), status, type, priority, account, open only, and "mine". Staff can also filter by agency, pod (or none), assignee (a person, me, or nobody) and overdue, and sort by newest, latest activity or due date. Pages hold up to 100 rows. Lists leave out the request details text.
- **Three views of a request:**
  - **Agency:** the simplified status, the account and policy, with no due date, last-activity time, pod, assignee or billing.
  - **VA:** what's needed to do the work, including the due date and whether it's overdue.
  - **Account Manager and Insurigence staff:** the VA view plus the target, paused time, escalation, the restriction list and billing.
- **History** with names, not ids. In the agency's history, Desk staff appear as "Your Desk team", while colleagues in the same agency appear by name.
- **Opening a request is logged** (`task.viewed`, with the reference only).

**Design decisions:**

- **Agencies never see due dates or activity times** (Q5, "internal targets, not guarantees"). Filters and sorts on internal fields have no effect for them, and asking for an internal status returns 400, so the list can't be used to work these out. `agencyTaskView` no longer returns `dueAt` or `lastActivityAt`.
- **Status reasons reach the agency** only for Needs your attention and Cancelled. Other reasons stay internal.
- **VAs see less than managers** (Q4 need-to-know): no billing, restriction list or reason, escalation reason or targets. History details for VAs come from a short list of allowed fields, not the full record.
- **A Producer keeps sight of requests they filed,** including the account name, even after being taken off that account.
- **If the view can't be logged, the request doesn't open** (Q4, "all actions should be logged").
- **Assigning with no person given is a 400,** not an unassign. Unassigning needs an explicit `null`.

**Issues:**

- **An Operations Manager could file a request against a Desk-disabled agency** by going through one of its accounts. The check only ran when the agency was named directly. It now runs after the agency is worked out, either way (`lib/desk/access.ts`).
- The deliberate-fault run caught **56 of 61**. The 5 missed change nothing visible: four were the routes' own refusal of a list body, which the next layer refuses anyway with the same 400; one made the due-date sort run an extra empty lookup.

**Not done or limited:**

- **No screens yet.** They follow in Modules 29–33.
- The history shows the latest 500 entries, with the total count.
- A VA can add a note shared with the agency on a request they haven't picked up, if it's in their pod.
- The new suite takes about 7 minutes, because it goes through the real routes against Atlas.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-task-api.ts`: **227 passed**, through the real route handlers with signed-in sessions, against the shared database using temporary agencies, users and pods removed at the end. No test records were left afterwards.

Deliberate faults: **56 of 61 caught**, the 5 missed explained above. Each fault was judged by a finished run, and checksums confirmed the code was restored.

Module 1–27 suites re-run: all 26 earlier Desk suites passed, 0 failed (**2,524 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this full run.

**Module 29 — Agency: send a service request (✅ complete, 9 Nov 2026)**

**Delivered:**

- **New request form** (`/desk/requests/new`, `app/components/desk/requests/RequestForm.tsx`), for Owner / Admin, Producer and CSR:
  - **Account:** search by name, DBA or policy number, showing active accounts only. A Producer or CSR with assigned-only access finds only their accounts. A request can also be marked "not about one account".
  - **Policy:** optional, with current policies first, each showing number, line, carrier and expiration.
  - **Request type,** with a one-line explanation of each; **complexity** (Standard or Complex, with what counts as complex); a **title**, suggested from the type and account until the user types their own; and **details**, with a character count and the warning never to enter passwords or carrier logins.
  - **After sending:** a confirmation with the request number, type, account and status "Received", with buttons to send another for the same account, go back to the account, or see all requests.
  - Missing fields are listed before anything is sent, and leaving with unsent work asks first.
- **New request button** on each active account's page, opening the form with that account chosen (`?insuredId=`). A link to an inactive account explains why it can't be used, and Send is turned off.
- **Form rules** (`lib/desk/request-form.ts`, no server code): the types an agency may send, what's required, the body sent and the title suggestion. The browser and server use the same rules.

**Design decisions:**

- **Agencies can't send a QA review.** It's the Desk team's own step, so it isn't on the form, and the server refuses it from agency users with a 400 (`lib/desk/tasks.ts`). Account Managers and Insurigence staff can still file one.
- **No priority on the form.** The routing rule for the type sets it, so agencies can't mark everything urgent. The Desk team can change it.
- **No due date or target on the form or the confirmation** (Q5, "internal targets, not guarantees").
- **The account comes from the API,** never from the address alone. A link carrying an account the user can't see gets the same "isn't available" message as one that doesn't exist.

**Issues:**

- The first two browser runs timed out on the first page load. The development server's build cache had broken after an earlier run was stopped: even existing pages didn't compile. The cache was moved aside and rebuilt; nothing in the app changed.
- The browser check's own cleanup removed things in the wrong order. Its records were removed by their exact tag, the order was fixed, and a re-run left nothing behind.

**Not done or limited:**

- **Attachments come in Module 30,** where document storage is built. The form will gain an attach step then.
- **The "Requests" list and a request's own page are Module 33.** Until then, the confirmation's "All requests" button leads to the placeholder page.
- A double click can't send twice, because the button is off while sending. A retry after a lost connection could still file a second copy.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-request-form.ts`: **66 passed**, 26 of them on the form rules alone, and the rest through the real routes against the shared database using temporary agencies and users removed at the end.

Deliberate faults: **29 of 29 caught**. Each fault was judged by a finished run, and checksums confirmed the code was restored.

Browser run in Chrome: **33 checks passed**, covering searching, choosing a policy, the title suggestion, sending, the confirmation, a request without an account, the account page button, an inactive account, a Producer's view, the unsaved-work warning and a phone width. Desktop and phone screenshots were viewed. Nothing was left behind.

Module 1–28 suites re-run: all 27 earlier Desk suites passed, 0 failed (**2,590 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this full run.

**Module 30 — Task documents (✅ complete, 9 Nov 2026)**

**Delivered:**

- **Upload** (`POST /api/desk/tasks/{id}/documents`, `lib/desk/task-documents.ts`): one file per upload, at most 9 MB, at most 50 files per request. Each file needs a **category** (General, Policy, Financial or Personal), chosen by the uploader with no default. A VA can only attach a category they hold (Q4).
- **What may be attached** (`lib/desk/document-files.ts`): PDF, Word, Excel, CSV, text, Outlook and email files, and JPG, PNG, WebP or HEIC images. The extension picks the type, and the file's first bytes must match it, so a program renamed to `.pdf` is refused. The type stored and served comes from this list, never from the uploader's browser. File names lose any folders and control characters, and long names are shortened with the extension kept.
- **Who sees which file:** files the agency uploads are always shared with the agency. Files the Desk team uploads are internal unless shared. The agency never sees which files are internal, and sees Desk staff as "Your Desk team". Everyone else sees only what their access allows (assigned work, pod, restriction, category), using the same rules as tasks.
- **Opening** (`GET /api/desk/documents/{id}`): after the access check, the open is logged (`document.viewed` or `document.downloaded`), then the browser is sent to a 5-minute signed R2 link. PDFs and images open in the browser; everything else downloads. The link isn't cached and isn't passed on as a referrer. If the log can't be written, the file isn't opened.
- **Removing** (`DELETE /api/desk/documents/{id}`): uploaders can remove their own files while the request is open. An agency Owner/Admin can remove files uploaded by their colleagues. Account Managers and Operations Managers can remove any file, even on a closed request. The record is kept, marked removed, and shown in the request's history; the stored copy is deleted. A refused attempt is logged.
- **History and logs:** each upload and removal adds an entry to the request's history (as visible as the file) and an audit entry. Audit entries hold ids, category, sharing, size and type, never the file name. Opening a request's detail logs which files were listed.
- **New request form:** a Documents step. Files are checked as they're chosen; each needs a category, with a one-line explanation of each. Files are sent one at a time after the request is created, with progress shown. The confirmation lists what was attached and, separately, any file that wasn't and why, making clear the request itself was sent.
- **Account page:** each shared file is now a link that opens through the checked route.

**Design decisions:**

- **Files go after the request is created,** one per upload. A failed file never loses the request, and each upload stays under the 10 MB body limit Next applies to API routes. That limit is also why files are capped at 9 MB.
- **No default category.** Defaulting to General would quietly put sensitive files where more people can see them.
- **The browser never gets a storage location.** It only gets the checked route, which logs before it links. A copied link expires in 5 minutes.
- **Without R2, uploads and opens answer "File storage is not set up yet"** (503) instead of failing part-way. Nothing is half-saved.

**Issues:**

- The first deliberate-fault run found 3 gaps in the tests: the two link headers (not cached, no referrer) and two people removing the same file at once. Tests were added and all three are now caught.
- The browser check first failed because the development server's build cache had broken again (pages returned "not found"). The cache was moved aside and the server rebuilt. While I was clearing out the old cache copy, a link inside it led the delete into the project's installed `@prisma/client` package and emptied it. The package was restored at the exact locked version (6.19.2), and every suite below ran on the restored copy. No project code was affected.
- The browser run showed two small display flaws, now fixed: stray bullets beside the file cards, and a failed file's name shown twice in the error.
- The full re-run found a Module 28 test that depended on the time of day. A request filed through the API gets a real due date from its service level, and on a weekday afternoon that date fell between two fixed test dates. The sorting was correct; the test now checks the order itself rather than fixed positions.

**Not done or limited:**

- **Real R2 upload not tried here.** This machine has no R2 credentials. Storage is tested with a stand-in, and the signed link with placeholder settings (signing needs no network). Worth one real upload once R2 is set up.
- **A request's own page (Modules 32/33)** will show its files with upload, open and remove. Until then, files are added from the New request form and opened from the account page.
- **Sharing can't be changed after upload** yet. The Desk team picks it when uploading.
- **Attaching a file doesn't resume a request that's waiting on the agency;** only an agency reply does (Module 28).
- **The older quote-document upload still allows 15 MB,** above the 10 MB body limit, so its larger files would fail. That route was left unchanged; it should be capped at 9 MB.
- **Removed files' stored copies are deleted.** If files must be kept for a retention period, that needs a rule.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-task-documents.ts`: **123 passed**, covering the file rules, the service with an in-memory store, database and log failures, and the real routes with signed-in sessions, against the shared database using temporary agencies and users removed at the end.

Deliberate faults: **55 of 55 caught**, after the 3 gaps above were closed. Each fault was judged by a finished run, and checksums confirmed the code was restored.

Browser run in Chrome: **25 checks passed**, covering choosing files, bad and oversized files, categories, sending with one file attached and one refused, the real route without R2, the account page link, the internal file hidden from the agency, and a phone width. Desktop and phone screenshots were viewed. Nothing was left behind.

Module 1–29 suites re-run: all 28 earlier Desk suites passed, 0 failed (**2,713 in total** with this module), plus the text-matching (11) and user-responses (13) suites. Two suites (imports and insured accounts) stopped part-way in the full run when the machine ran out of memory; both passed in full when run again on their own. No code changed after these runs.

**Module 31 — Pod queue and My tasks (✅ complete, 10 Nov 2026)**

**Delivered:**

- **Pod queue** (`/desk-ops/queue`): open work nobody holds yet, soonest due first.
  - **VAs** see only their own pods and agencies, minus anything restricted to someone else. Each request has a **Pick up** button.
  - **Account Managers and Operations Managers** also see work not yet routed to a pod. Instead of Pick up, they **Assign** the request to someone.
  - **Summary line:** how many are waiting, how many are overdue and how many the person holds.
- **My tasks** (`/desk-ops/my-tasks`): the person's own work, split into All open, To start, In progress, Waiting, QA review and Completed.
  - **Start** moves a request from Assigned to In progress.
  - **Release** sends it back to the queue, after asking first.
  - Completed work is listed most recent first.
- **Filters on both pages:** search (title, account or #number), pod, agency, request type, priority, overdue only, and order (due soonest or newest). They are kept in the address, so Back and shared links work. The pod and agency filters only appear when there's more than one to choose from.
- **Each row:** number, title, type, agency, account, an Urgent or High badge, Complex, the current stage, the due line and the pod.
  - **Due line:** "Overdue by 3 hours", "Due in 2 hours" (amber when within 4 hours) or "No target".
  - **Waiting work** says "Clock stopped 2 hours ago" instead of overdue, because its clock is paused.
- **Assign list** (`GET /api/desk/tasks/{id}/assignees`, `lib/desk/task-queue.ts`): the request's pod members and the agency's Account Managers.
  - Each person is checked against their own access, the same way assigning checks it, so the list never offers someone the server would refuse.
  - VAs come first, least busy at the top, with the pod lead marked. Each entry shows the person's open work.
- **Queue options** (`GET /api/desk/queue`): the pods and agencies the person may filter by, and the counts. Both go through the same access rules as the request list.

**Design decisions:**

- **VAs pick up; only managers hand work to others,** as decided in Module 12. A VA who tries to pick up something a colleague just took is told "Someone else has already picked up #…", and the list refreshes.
- **Released work goes back as New, even if it had been started,** because nobody is working it any more. This is the rule already used when someone loses access. Waiting work stays waiting, with its clock stopped. Before this change, a released in-progress request stayed "In progress" with nobody on it (`lib/desk/tasks.ts`).
- **The queue is the Desk team's.** Agency users get the same "not found" as anything out of reach, and the attempt is logged (Q4). Agency users who open the page are sent to their own home page.
- **Due dates appear here because this is the internal view** (Q5: internal targets). Agencies still never see them.

**Issues:**

- The first browser run showed the phone layout squeezing each title into a narrow column beside the buttons. The buttons now drop below the title on narrow screens, and a check guards it.
- A refused agency request to the assign list returned 403 instead of the usual logged 404. Fixed, and covered by tests.

**Not done or limited:**

- **Request titles aren't links yet.** A request's own working page (status, notes, history, documents) is Module 32.
- **No bulk actions** (picking up or assigning several requests at once).
- **The assign list's open-work count covers all of a person's agencies,** so an Account Manager sees how busy a VA is in total, not which agencies the work is for.
- **The lists don't refresh on their own.** They reload after each action and on demand. Automatic refresh can come with notifications (Module 37).

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-task-queue.ts`: **86 passed**.
- **The screen rules:** filters, address, the query sent to the server, and the due lines.
- **Queue options and the assign list** for a VA, the pod lead, an Account Manager, an Operations Manager and an agency user.
- **The real routes with signed-in sessions:** listing, filters, pick up, start, release, hand-over, history and audit.
- **Test data:** run against the shared database using temporary agencies, pods and people, all removed at the end.

Deliberate faults: **34 of 34 caught**. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Browser run in Chrome: **32 checks passed**, covering:
- a VA's queue: counts, order, due lines, filters, search and the empty state;
- picking up, and losing a race to a colleague;
- My tasks: start, the stage views and release;
- an Account Manager assigning from the list;
- a phone width, and an agency user being turned away.

Screenshots were viewed. Nothing was left behind.

Module 1–30 suites re-run: all 29 earlier Desk suites passed, 0 failed (**2,799 in total** with this module), plus the text-matching (11) and user-responses (13) suites. The run was interrupted once when the session ended; it was resumed from the suite it stopped in, after checking that no temporary records were left behind. No code changed after this run.

**Module 32 — Internal task workspace (✅ complete, 10 Nov 2026)**

**Delivered:**

- **A page for each request** (`/desk-ops/tasks/{id}`), opened from its title in the Pod queue or My tasks. It shows:
  - **Header:** number, title, stage, priority, complexity and the due line.
  - **Facts:** type, agency, account, policy (number, line, carrier, expiry), pod, who has it, the Account Manager, and when it was filed, started and completed. Managers also see whether it is restricted.
  - **The request's details,** with their line breaks kept.
- **Work panel:** only the moves the server will accept for this person on this request (Start work, Wait on agency / carrier / insured, Send to QA review, Complete, Cancel, Reopen), plus Pick up, Release and, for managers, Assign / Reassign from the checked list (Module 31).
  - **Reasons:** waiting, cancelling and reopening ask for one. The box says who will read it: the agency for "waiting on agency" and cancelling; the Desk team only otherwise.
  - **Confirmations:** completing and releasing ask first.
- **Notes:** internal by default. "Share with the agency" is a deliberate tick, and the button and hint change to say the agency will see it.
- **History:** newest first. Each entry reads plainly ("In progress → Waiting on carrier", "Reassigned from Vera to Leo", "Note shared with the agency") with the reason or note under it. Entries the agency can see are marked.
- **Documents:** open (in the browser for PDFs and images) or download through the checked route, with category, size, audience and who added them. Staff can attach files (internal unless shared, category required) and remove them where Module 30 allows.
- **Classification and billing** (Account and Operations Managers):
  - **What can change:** complexity, priority, billable units (1–50) and non-billable, each with a required reason (`POST /api/desk/tasks/{id}/review`, `reviewTask` in `lib/desk/tasks.ts`).
  - **Due date:** a new complexity or priority re-picks the service-level target and recalculates the due date from when the clock started. Time already spent waiting still doesn't count.
  - **Billing line:** shows where the work counts (and, once completed, whether it was included, an overage or non-billable).
- **History of reclassifications:** each one is in the internal history, listing every change ("Complexity: Standard → Complex", "Billable units: 1 → 2") with the reason. The audit log records the facts, not the reason.
- **Status rules in one place:** the allowed moves, labels and which moves need a reason are now in `lib/desk/task-statuses.ts`, used by both the server and the screen, so the screen can't offer a move the server refuses.

**Design decisions:**

- **Only managers reclassify or change billing,** and only while the request is open. Billing is decided at completion, so a completed request is reopened first (Module 13's rule for giving back allowance).
- **The due date moves with the classification,** recalculated from the original start, not from the moment of the change. `slaDueAt` (the commitment) becomes the new target's date without waiting time; `dueAt` still allows for it.
- **The agency never sees a reclassification.** VAs see that a request was reclassified and why, but not the billing details.
- **New event kind `RECLASSIFIED`** in the schema. MongoDB needs no migration; the Prisma client was regenerated.

**Issues:**

- The browser run found the confirmation appearing a moment before the history updated. The page now reloads first and confirms after.
- The screenshots showed four display problems, now fixed and checked:
  - a closed request offered "Start work" instead of "Reopen";
  - a closed request showed "Completed" twice in its header;
  - the billing line on completed, unclassified work still said "decided when completed";
  - on a phone, the work buttons came after the whole history.

**Not done or limited:**

- **No editing of a request's title or details,** and no change of sharing for a document after upload.
- **Restriction and escalation are shown, not changed, here.** Escalation is Module 41; restricting a task to named people has no screen yet.
- **History shows the latest 500 entries;** older ones are counted but not listed.
- **No subtasks yet** (Module 38).

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-task-workspace.ts`: **60 passed**.
- **The shared status rules,** checked against the service.
- **How history reads, and the review form.**
- **Reclassification:** the target re-picked, the due date from the original start with waiting time kept out, the reason in the history but not the audit log, a concurrent change refused, closed work refused, VA and agency refused and logged.
- **What the page offers** a VA, a colleague, an Account Manager and on a closed request.
- **The real routes with signed-in sessions.**
- **Test data:** run against the shared database using a temporary agency, pod, people and agency-only targets, all removed at the end.

Deliberate faults: **29 of 29 caught**. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Browser run in Chrome: **34 checks passed**, covering:
- a VA opening a request from My tasks, starting it, waiting on the carrier with a reason, and resuming;
- internal and shared notes;
- documents: a category they don't hold refused, and no R2 here;
- an Account Manager reclassifying, completing, and seeing "Reopen";
- another agency's request refused;
- a phone width.

Screenshots were viewed. Nothing was left behind.

Module 1–31 suites re-run: all 30 earlier Desk suites passed, 0 failed (**2,859 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this run.

**Module 33 — Agency tracker (✅ complete, 10 Nov 2026)**

**Delivered:**

- **Requests page for agencies** (`/desk/requests`), which replaces the placeholder:
  - **Summary line:** how many requests are open, how many need the agency's attention, and how many are completed.
  - **"Needs your attention" box at the top:** every request the Desk team is waiting on, longest waiting first, each with what was asked and when.
  - **Tabs:** Needs your attention, Open, Completed (latest completed first) and All, each with its count.
  - **Filters:** search by title, account or #number, request type and "Mine only". The address keeps the view, so it survives a reload and can be bookmarked.
  - **Each row:** the simplified status (Received, In progress, Needs your attention, Completed, Cancelled) and when it was sent or completed. There are no due dates, pods or staff names (Q5).
- **The agency's page for one request** (`/desk/requests/{id}`):
  - **Header:** the status badge and request type.
  - **When the team is waiting:** the question at the top with a reply box. Replying hands the request straight back to the Desk team (Module 28's rule), and the page says so.
  - **Facts:** account (linked), policy, priority, complexity, and when it was sent and completed. The details the agency sent are shown too.
  - **History:** in plain words ("Request sent", "Received → In progress", "Your Desk team needs something from you", "Back with your Desk team", "Reopened"). Colleagues are named; the Desk team is "Your Desk team".
  - **Notes:** on open requests. Once a request is closed, the page links to a new request for the same account instead.
  - **Cancelling:** while a request is still "Received", the agency can cancel it, giving a reason the Desk team sees (Module 28's rule).
  - **Documents:** shared documents can be opened, downloaded and attached (a category is required); files can be removed where Module 30 allows.
- **Server:**
  - `GET /api/desk/tracker` (`lib/desk/agency-tracker.ts`): the counts and the "Needs your attention" list. Agency users only; staff get a 404, and the attempt is logged.
  - **Agency task list** (Module 28's API): counts top-level requests only, and can be listed by completion date.
  - **Agency history entries:** now say which status a change came from.
- **Links into the new page:** requests on an account's page and on the "Request sent" screen now open the request's page. When a file fails to attach while sending, the message says it can be attached again there.

**Design decisions:**

- **A subtask is part of its parent's request.** The agency's lists and counts leave subtasks out; staff still see them.
- **What was asked is the latest move to "waiting on agency" that the agency can see.** Its reason is addressed to them. An internal entry is never shown as the question.
- **Why a request was reopened stays with the team.** The agency sees "Reopened", not the reason; as before, only reasons addressed to them reach them.
- **The "Needs your attention" box lists up to 50 requests,** with the true count and a link to the full tab.
- **Agencies cancel only before work starts, and never reopen.** That was already the service's rule (Module 28); the page now offers it. After that, a note to the team asks for it.

**Issues:**

- The deliberate faults first found three gaps in the tests (an agency sorting by due date, a reopen reason reaching the agency, list rows not linking). The tests were strengthened and all three are now caught.
- While writing this report I found the service already let an agency cancel a request before work starts, but the page didn't offer it. It now does, and it is tested.
- The screenshots showed the status and date misaligned on a phone, and the attention box said "Open one" when only one request was waiting. Both are fixed and checked.

**Not done or limited:**

- **No count on the agency's Overview page yet.** "Needs your attention" is on the Requests page; email alerts are Module 37.
- **The agency can't edit a sent request's title or details,** or change a document's category after upload.
- **History shows the latest 500 entries,** as on the staff page.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-agency-tracker.ts`: **66 passed**.
- **The tabs, filters and address,** including unknown values falling back to the defaults.
- **How each history entry reads to the agency.**
- **Counts and the attention list:** subtasks and other agencies left out, a producer limited to their own accounts, longest waiting first, the latest ask, and nothing internal sent.
- **Staff refused and logged.**
- **The agency's list:** top-level only and ordered by completion, with internal sorts ignored.
- **The request view:** the carrier wait and the reopen reason hidden.
- **A reply handing the request back.**
- **Cancelling:** a reason required, allowed while received, refused once work has started.
- **The real routes with signed-in sessions.**
- **What the screens never show.**
- **Test data:** run against the shared database with temporary agencies, people and requests, all removed at the end.

Deliberate faults: **28 of 28 caught**. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Browser run in Chrome: **38 checks passed**, covering:
- the tracker's counts, attention box, tabs, search, type filter and a reload;
- replying to a question and the request moving on;
- cancelling a received request, and no cancel once work has started;
- a closed request;
- opening a request from the account page;
- a producer limited to their accounts and refused another account's request;
- an Account Manager sent to their own area;
- a phone width.

Screenshots were viewed. Nothing was left behind. (One browser run failed because the local development server had stalled; on a fresh server every check passed. This was the test machine, not the code.)

Module 1–32 suites re-run: all 31 earlier Desk suites passed, 0 failed (**2,925 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this run.

**Module 34 — AM dashboard (✅ complete, 11 Nov 2026)**

**Delivered:**

- **The operations Overview** (`/desk-ops`), which replaces the placeholder. Account Managers see it for their agencies (primary or backup); Operations Managers see it for every Desk agency.
  - **Six counts at the top:** open requests, overdue, due within 4 hours, waiting on agencies, to review (with how many aren't routed to a pod yet), and renewals in the chosen window. Waiting time is paused, so a request waiting on the agency or carrier is not counted as overdue.
  - **To review:** escalated requests first (with the escalation reason), then QA reviews and requests no pod has been chosen for, oldest first. Each is labelled with why it is there.
  - **Most overdue:** the ten latest-running requests, with how late they are and who has them.
  - **Your agencies:** one row each with open, overdue, waiting on them, to review and renewals, sorted by what needs attention most.
  - **Upcoming renewals:** active and pending policies on active accounts expiring in the next 30, 60 or 90 days, soonest first. Each shows days left and either its renewal request (with its stage) or "No renewal request yet". The window is kept in the address.
  - **Links:** every request opens in the task workspace (Module 32).
- **A VA's Overview:** their open tasks and what is waiting in the Pod queue (with overdue), linking to both. No agency-wide figures.
- **Server:** `GET /api/desk/dashboard?renewals=30|60|90` (`lib/desk/manager-dashboard.ts`). Managers only; VAs and agency users get a 404, and the attempt is logged.

**Design decisions:**

- **"To review" means work that needs a manager:** QA sign-off, an escalation, or no pod chosen. Escalating a request is Modules 40 and 41.
- **"Due soon" is within 4 hours,** the same as the Pod queue's warning.
- **A renewal is a policy expiring from today through the last day of the window.** Policies are calendar days, so this is worked out in whole days, not hours. Expired or cancelled policies, inactive accounts and policies with no expiry date are left out.
- **A cancelled renewal request doesn't count;** the policy shows "No renewal request yet".
- **Agencies with The Desk switched off are left out everywhere,** so an Operations Manager's counts match the agency table.
- **Subtasks count as work here:** they are real pieces of work for the team (unlike the agency's view, where they are part of a request).
- **The overview isn't logged as a view:** like the queue lists, it shows ids and titles but opens nothing. Opening a request is logged as before.

**Issues:**

- The deliberate faults found two gaps in the tests (a renewal window one day short, and agencies sorted by name looking right by chance). The tests were strengthened and both are now caught.

**Not done or limited:**

- **Agency names aren't links yet;** the per-agency page is Module 35.
- **Lists are capped** (25 to review, 10 overdue, 50 renewals, 100 agencies), always with the true totals.
- **No "create a renewal request" button** beside a renewal. Renewal requests are sent like any other request for now.
- **On a phone, the agency table scrolls sideways inside its card.**

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-am-dashboard.ts`: **42 passed**.
- **The wording helpers.**
- **Every count,** with requests that must not count: waiting on a carrier while late, completed late work, another AM's agency, an agency with The Desk off.
- **The order and contents of each list.**
- **Each agency's row.**
- **Renewals:** today and the window's last day included; yesterday, cancelled, inactive accounts, no date and other agencies left out; a renewal request shown and a cancelled one ignored; 30 and 90-day windows; anything else refused.
- **The other AM and an Operations Manager seeing their own.**
- **A VA and an agency admin refused and logged.**
- **The real route.**
- **Test data:** run against the shared database with temporary agencies, people, accounts, policies and requests, all removed at the end.

Deliberate faults: **26 of 26 caught**. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Browser run in Chrome: **21 checks passed**, covering:
- an Account Manager's counts, lists, agency order and renewals;
- switching to 90 days and reloading;
- opening requests from the lists;
- a VA's own overview;
- a phone width.

Screenshots were viewed. Nothing was left behind.

Module 1–33 suites re-run: all 32 earlier Desk suites passed, 0 failed (**2,967 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this run.

**Module 35 — AM per-agency view (✅ complete, 11 Nov 2026)**

**Delivered:**

- **Agencies page** (`/desk-ops/agencies`), which replaces the placeholder. It lists the agencies an Account Manager looks after as primary or backup (every Desk agency for an Operations Manager). Each row shows:
  - the plan, and whether you are the backup;
  - both Account Managers;
  - active accounts against the accounts the plan includes (amber when over);
  - open, overdue, waiting on the agency and to review.
- **One agency's page** (`/desk-ops/agencies/{id}`), opened from that list or from the agency names on the Overview (Module 34):
  - **Header:** your role ("You are the primary / backup Account Manager") and when the agency joined The Desk.
  - **Counts:** open, overdue, due soon, waiting on them, to review, and renewals in the next 90 days. These match the Overview exactly, because both now use one set of filters (`workFilters` in `lib/desk/manager-dashboard.ts`).
  - **Work:** tabs for Open (due soonest first), Overdue, Waiting on agency and Completed (latest first), with search and pages. Each request shows its stage, priority, who has it and its due date, and opens in the task workspace. The tab, account, search and page are kept in the address.
  - **Accounts:** active or inactive, searchable, each with its policies and open requests. "2 open requests" (or "Its work") narrows the work list to that account; a chip shows which account, and × clears it.
  - **About:** both AMs (marking anyone inactive), the plan and since when, the AMS, the pods that serve the agency (whole pod, or how many named people), and contact details.
  - **Instructions for Desk staff,** with line breaks kept.
  - **Where the agency's logins are kept** in the password manager. A pointer only: "Logins are never kept in The Desk" (Q4).
  - **Renewals in the next 90 days,** with any renewal request and its stage.
- **Server:**
  - `GET /api/desk/agencies` and `GET /api/desk/agencies/{id}` (`lib/desk/agency-view.ts`).
  - The work and accounts lists reuse the existing task and accounts APIs with `?agencyId=`, under the same access rules.
  - New audit action `agency.viewed`.

**Design decisions:**

- **Managers only.** An Account Manager sees only agencies they are the primary or backup AM for, and only while The Desk is on for that agency. Anything else (another AM's agency, an agency with The Desk off, an id that doesn't exist) gets the same "not found" and is logged as refused. VAs and agency users are refused the same way. The Agencies menu item is for managers only, and both pages check that on the server too.
- **Opening an agency is logged.** The page shows staff instructions and where logins are kept. The log records who opened which agency, not what was on the page.
- **No prices.** The plan's name, start date and included accounts are shown; what the agency pays stays in Desk setup (Insurigence admins only).
- **The renewal window here is fixed at 90 days,** the Overview's longest, so an AM sees what is coming up for this agency.

**Issues:**

- The deliberate faults found three gaps in the tests: an Operations Manager opening an agency with The Desk off, another agency's renewals appearing on this page, and the plan override on this page. All three are now tested and caught.
- One planned fault (adding prices to the database query) could not fail any test: the page lists chosen fields, so the price never reached it. It was replaced with a real fault.

**Not done or limited:**

- **Account names aren't links.** A staff page for one account isn't built; for now an account narrows the work list.
- **No this-month usage against plan allowances here;** that is Module 43.
- **Nothing on this page is editable.** Desk setup stays with Insurigence admins.
- **Messages with the agency** come in Module 36.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-agency-view.ts`: **64 passed**.
- **The work tabs and address.**
- **The agency list:** primary and backup, roles, AM names, plan and included accounts (with an override), and the same figures as the Overview. An Operations Manager sees every Desk agency, and no prices are sent.
- **One agency's summary:** setup, pods, counts, its own renewals and override, contact. The view is logged without the instructions or the vault pointer.
- **Refusals,** each logged: another AM's agency, The Desk off (for an AM and for an Operations Manager), no such agency, a malformed id, a VA, an agency admin.
- **The work and accounts lists the page reads,** through the real routes, including nothing from another AM's agency.
- **The real routes.**
- **Test data:** run against the shared database with temporary agencies, people, a plan, pods, accounts, policies and requests, all removed at the end.

Deliberate faults: **24 of 24 caught**. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Browser run in Chrome: **27 checks passed**, covering:
- the agency list;
- one agency's counts, About, instructions, logins pointer and renewals;
- the work tabs and a reload;
- narrowing to one account and clearing it;
- finding active and inactive accounts;
- opening a request;
- opening an agency from the Overview;
- another AM's agency refused;
- a VA sent back to their Overview;
- a phone width.

Screenshots were viewed. Nothing was left behind. After the browser run, one colour was changed (the account count turns amber when over the plan, as on the list); the full regression below includes it.

Module 1–34 suites re-run: all 33 earlier Desk suites passed, 0 failed (**3,031 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this run.

**Module 36 — Messaging (✅ complete, 12 Nov 2026)**

**Delivered:**

- **The agency's Messages page** (`/desk/messages`), which replaces the placeholder:
  - **Its conversation with its Desk team** opens on arrival, oldest first. The agency's own messages are on the right; its Account Manager's on the left, by name.
  - **Writing:** a box to write in (Ctrl+Enter sends), with the reminder never to send passwords or carrier logins.
  - **Producers** (own accounts only) are told the conversation is for the agency's owners and admins, and to add a note on a request's page instead.
- **The Desk managers' Messages page** (`/desk-ops/messages`):
  - **Agency list:** one conversation per agency they look after, with unread conversations first (with a count), then the most recent, each with its latest message.
  - **Opening a conversation** marks it read, and the address names the agency.
  - **"Message this agency"** on the agency page (Module 35) opens its conversation.
- **Conversations on requests,** beside the conversation on both pages: the latest shared note on each request the person can open, newest first.
  - **Each shows** who wrote it (to the agency, the Desk is "Your Desk team"; staff see the person) and links to the request (the agency's request page, or the staff workspace).
  - **A request's conversation is its shared notes** (Module 28). This only gathers them in one place.
- **Data:** new `DeskMessage` and `DeskMessageRead` collections (`prisma db push` created both, with their indexes), so each person has their own unread count.
- **Server:** `GET /api/desk/messages` (the inbox) and `GET` / `POST /api/desk/messages/{agencyId}` (`lib/desk/messages.ts`). New audit actions: `message.sent` and `message.viewed`.

**Design decisions:**

- **Who takes part** in an agency's conversation:
  - **On the agency side:** its owners, admins and anyone with its whole book.
  - **On the Desk side:** its primary and backup Account Managers, and Operations Managers.
  - **Not:** producers limited to their own accounts (the conversation can be about any account: need-to-know, Q4), or VAs, who work from requests.
  - **Anyone else** (another agency, another AM, an agency with The Desk off) gets "not found", and the attempt is logged.
- **Credentials are refused.** A message that looks like it holds a password, PIN or API key is refused with the reason and isn't stored, for the agency and for staff alike (Q4). The same check guards agency instructions (Module 5).
- **Logged without the text.** Sending is logged with its length and side; opening a conversation is logged with how many messages were shown. A message and its log entry are saved together, so a message that can't be logged isn't sent.
- **Unread means messages from the other side** since you last opened the conversation. Sending a message counts as having read it. A colleague's message on your own side isn't "unread" for you.

**Issues:**

- The deliberate faults found two gaps in the tests: an Operations Manager reaching an agency with The Desk off, and internal notes on the request list for staff (who can read them elsewhere). Both are now tested and caught.
- The screenshots showed the password warning staying after the draft was cleared. It now clears as soon as the draft is edited.
- One deliberate-fault run was interrupted when the session ended. It had finished all faults and restored the code; no test data was left.

**Not done or limited:**

- **No email or live alerts for new messages.** Emails are Module 37; the page shows new messages when opened or after sending.
- **No unread count in the sidebar yet.**
- **Messages can't be edited, deleted or carry attachments.** Files belong on a request.
- **A conversation shows the latest 200 messages,** with the total.
- **Conversations on requests list the latest 15 requests.**

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-messages.ts`: **58 passed**.
- **Wording:** snippets and times.
- **Who takes part:** the owner, primary and backup AMs and an Operations Manager. Refused and logged: a producer, another agency's owner, another AM, a VA, and an agency with The Desk off (for its AM and for an Operations Manager).
- **Sending:** trimming, empty and length limits, and passwords refused for both sides and not stored. The log has no text.
- **Unread:** counts, read marks per person, and the inbox order (unread first, even when another conversation is newer).
- **Conversations on requests:** one per request, shared notes only (including for staff), the Desk as one team to the agency, a producer limited to their accounts, and nothing for another AM.
- **The real routes.**
- **Test data:** run against the shared database with temporary agencies, people, requests and messages, all removed at the end.

Deliberate faults: **28 of 28 caught**. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Browser run in Chrome: **24 checks passed**, covering:
- an AM's inbox order and unread count, opening and reading a conversation, replying, and a password refused with the draft kept to fix;
- conversations on requests;
- "Message this agency";
- the owner's conversation opening by itself, replying, and the Desk shown as one team;
- a producer told where to ask, and seeing only their own request;
- the owner's reply showing as unread for the AM;
- phone widths.

Screenshots were viewed. Nothing was left behind.

Module 1–35 suites re-run: all 34 earlier Desk suites passed, 0 failed (**3,089 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this run.

**Module 37 — Email notifications (✅ complete, 12 Nov 2026)**

**Delivered:**

- **Six emails** (`lib/desk/notifications.ts`), sent once a change is saved:
  - **New request** from an agency → its Account Manager.
  - **Assigned** → the VA or Account Manager it was given to (not when they picked it up themselves).
  - **Needs your attention** (the Desk is waiting on the agency) → the agency.
  - **Completed** → the agency.
  - **The agency replied** on a request → whoever has it, otherwise its Account Manager. It says when the request is back in progress.
  - **New message** in an agency's conversation (Module 36) → the other side.
- **Who on the agency side:** whoever filed the request. When they can't be told (staff filed it, or they have left), the agency's owners and admins.
- **When no Account Manager can be reached** (none assigned, or they have left), the Operations Managers are told instead.
- **The email** (`lib/email/templates.ts`) uses the existing Insurigence design, with a button to the right page: the agency's request page, the staff workspace, or the conversation. Every email also has a plain-text version.
- **A record of every email:** new `DeskNotification` collection (`prisma db push` created it, with its indexes). It holds who, about what, and whether it was sent, failed (with the provider's reason) or skipped. It holds no address and no content.
- **An off switch:** `DESK_EMAIL_NOTIFICATIONS=off` turns them off entirely, for a test or staging copy that shares real data.

**Design decisions:**

- **Nothing private in an email (Q4).** No request title, details, account names, notes, reasons or message text. An email says what happened and links to The Desk, where the person signs in. Email is less safe than The Desk, and a request title often names the insured.
- **No due dates or targets** in what agencies are sent (Q5).
- **Need-to-know is checked again at sending time.** An email goes only to an active person who could open that request or conversation themselves, under the same rules as everything else. Examples: a VA a request is no longer restricted to, a producer for the agency's general conversation, another agency's Account Manager. The person who made the change is never emailed.
- **One email per unread conversation.** A new message emails the other side only if they have nothing unread from that side yet; once they open the conversation, the next message emails them again. A busy conversation doesn't flood an inbox.
- **An email never stops the work.** The change is saved first; a failed or refused email is recorded and the change still succeeds.
- **Not emailed:** requests that staff file themselves, statuses the agency doesn't act on (such as waiting on the carrier), notes from staff, and a request's subtasks.

**Issues:**

- The deliberate faults found two places where one layer of a two-layer safeguard could be removed without a test failing. Never emailing the person who made the change now has its own test and is caught. Never emailing someone who has left is also enforced by the access check, which refuses them, so removing either layer alone changes nothing; removing the access check is caught.
- Real email is set up on this machine and the existing tests create agency requests. So every test run now turns notifications off (the new suite turns them on with a stand-in sender). No email was sent to anyone while building or testing this module.
- The first run's clean-up stopped at a subtask (a parent can't be removed before its subtasks). The order was fixed and that run's records removed by their tag.

**Not done or limited:**

- **No real email was seen in an inbox.** Sending goes through the same service as the existing invites, but this module never sent a real one. One test email to an address you choose is worth doing before go-live.
- **No personal email settings** (turn some off, or a daily digest).
- **No retry of a failed email.** It is recorded, and the change it was about is in The Desk.
- **Emails are sent during the request,** so a slow email provider makes that action slower. A background queue can come later if needed.
- **No email when staff share a note with the agency,** only when they ask the agency for something (Needs your attention).
- **Overdue and escalation alerts are Module 41.** Viewing the email record is with the audit views (Module 43).

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-notifications.ts`: **52 passed**, with no email sent (a stand-in sender takes them):
- **The email:** subject, escaped names, link and security note in both versions.
- **Each event's recipients:** the AM for a new request (the Operations Managers when the agency has none); the assignee (not when they picked it up themselves, nor when the AM takes it); the filer, else the owners and admins (not a former admin, and not an AM who filed it); whoever has a request, else its AM, else the Operations Managers when the AM has left.
- **Not emailed:** the person who made the change (whatever the event), staff-filed requests, waiting on the carrier, staff notes, subtasks, a VA the request is no longer restricted to, another AM.
- **Messages:** the primary and backup AMs; the agency's owners, admins and whole-book users (not a producer); once until read, then again; never the sender.
- **Nothing private:** none of the emails holds a request title, details, a note, a reason or a message; no due date or target to the agency; no address in the records.
- **Failures:** a refused email and a provider that fails both leave the request saved and are recorded as failed with the reason; email not set up is recorded as skipped.
- **The off switch, and the real route.**
- **Test data:** run against the shared database with temporary agencies, people and requests, all removed at the end.

Deliberate faults: **29 of 30 caught**; the one not caught is the redundant layer described under Issues. Each fault was judged by a finished run, and the code was confirmed restored afterwards.

Against the running app (started with a deliberately invalid email key, so nothing could be delivered): **9 checks passed**. An agency filed a request, its AM assigned it, the VA started it and asked the agency, the agency replied and sent a message. Every change succeeded, every email was recorded with the right person, and the email provider refused each one as "API key is invalid", so nothing was delivered.

Module 1–36 suites re-run: all 35 earlier Desk suites passed, 0 failed (**3,141 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No code changed after this run.

**Module 38 — Subtasks (✅ complete, 13 Nov 2026)**

**Delivered:**

- **Adding a subtask** (`createSubtask` in `lib/desk/tasks.ts`, `POST /api/desk/tasks/{id}/subtasks`): a type, a title and optional details, for a separate piece of a request's work, such as the AMS update on a renewal.
- **Who may add one:** the request's Account Manager, an Operations Manager, or the VA who holds the request. A VA must pick a request up first. Agencies can't add subtasks. Every refusal is logged.
- **What a subtask takes from its request:** the agency, account and policy; the request's need-to-know restriction (Q4), so it is never more open than the request; its priority, unless one is chosen. It goes to the pod for its own type, or the request's pod when the type has no routing rule. Subtasks are always **non-billable**: the agency is billed once, for the request.
- **One level only.** A subtask can't have subtasks of its own.
- **In the workspace** (`TaskWorkspace.tsx`):
  - A request has a **Subtasks** panel. It lists each subtask with its number, type, status, who has it and its pod, and has an **Add subtask** form.
  - A subtask names its request under its title, with a link back.
  - The queue and My tasks show "Subtask of #N" on a subtask's row.
- **History and audit:** the request's history records each subtask added ("Subtask #N added"), internally. The audit log records the subtask with its request.
- **The completion rule:**
  - A request can't be completed while any subtask is open. **Complete** isn't offered, and the panel says why ("The request can be completed once its 2 open subtasks are finished or cancelled."). The server refuses it too, with the same reason.
  - **Cancelling a request cancels its open subtasks,** each with an internal note saying why. The cancel form warns of this first, and the audit lists them.
  - A request that is completed or cancelled takes no new subtasks. A subtask can't be reopened inside a closed request: the request is reopened first.

**Design decisions:**

- **Agencies never see subtasks (Q4, Q5).** They aren't in an agency's list, can't be opened by their address, and leave nothing in the agency's history. The agency sees one request with one status. Their own timings are internal and never shown.
- **Need-to-know across a request and its subtasks:**
  - A VA sees the subtasks in their own pods; the rest appear only as a count ("1 more subtask is with another team").
  - A VA who can open a subtask but not its request sees only the request's number, not its title.
  - The open count that controls completion covers every subtask, including those the viewer can't see.
- **Subtasks are internal work,** so they never email anyone (as set in Module 37), and their history is internal from the start.
- **The completion check runs twice:** before the request is billed, and again inside the save. A subtask added at the same moment can't slip past it. The same applies to adding a subtask while someone closes the request.

**Issues:**

- The deliberate faults found two tests that passed for the wrong reason, and one that could leave records behind:
  - The check that Complete isn't offered ran while the request was still New, when Complete is never offered. It now checks a request that is in progress.
  - The second "request is closed" check, inside the save, only matters if the request is closed while a subtask is being added. A new test closes the request at that moment, so only that check can refuse it.
  - With subtasks of subtasks allowed (one of the faults), the suite's clean-up could not remove them. That run's records were removed by their tag. The clean-up now removes the innermost tasks first.
- Following a link between a request and its subtask kept the first page's notice and open forms until the new one loaded. The workspace now starts fresh for each request.

**Not done or limited:**

- **Subtasks are added by hand.** Automatic ones (for example, from a follow-up rule) can come with Module 39.
- **No reordering, and no editing of a subtask's title** after it is added. A wrong subtask is cancelled and added again.
- **A subtask can't be moved to another request.**
- **The completion rule has no override.** Every subtask has to be finished or cancelled first.
- **The browser check was cut short.** This machine (6 GB of memory) ran out of room while the dev server compiled: it started hundreds of stylesheet workers and stopped answering for long stretches. After three attempts, the first 7 browser checks passed (adding a subtask, the rule shown, Complete hidden, the history). The rest are covered by the suite's screen checks but weren't seen in a browser:
  - the parent link;
  - the cancel warning;
  - the VA's view;
  - the agency's list;
  - phone widths.

  The browser check (`m38browser.ts`) is ready to run on a faster machine.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-subtasks.ts`: **54 passed**:
- **Adding:** by the AM, an Operations Manager and the VA holding it. Each subtask is New, in the right pod, with the request's priority and restriction, non-billable, internal history and audited with its request.
- **Who may:** the agency, a VA who doesn't hold the request, and another agency's AM are refused (logged). Subtasks of subtasks, bad types, empty titles and closed requests are refused, and nothing is added.
- **Display:** the AM's view of a request and its subtasks; the VA's partial view and hidden count; the number-only view of a request someone can't open; the queue and list labels.
- **Never to the agency:** not in its list, not by address, not in the request's history.
- **The completion rule:** Complete is withheld while subtasks are open and offered again once all are closed. Completing is refused with the count. A completed subtask is non-billable. A subtask can't reopen inside a closed request.
- **The cancel cascade:** open subtasks are cancelled, internally and audited, including when the agency cancels.
- **Races:** the request is closed while a subtask is being added; a subtask is added while the request is being completed.
- **The real route, and the screens.**
- **Test data:** run against the shared database with temporary agencies, people and requests, all removed at the end.

Deliberate faults: **28 of 28 caught**, each judged by a finished run, and the code was confirmed restored afterwards.

Module 1–37 suites re-run: all 36 earlier Desk suites passed, 0 failed (**3,195 in total** with this module), plus the text-matching (11) and user-responses (13) suites. One earlier check (Module 32) read the task page's exact text and was updated for the fresh start between requests. No code changed after this run.

**Module 39 — Follow-up rules (✅ complete, 18 Nov 2026)**

**Delivered:**

- **Follow-ups are created automatically when a request is completed** (`changeTaskStatus` and `prepareFollowUps` in `lib/desk/tasks.ts`). Each active rule for the request's type creates one follow-up task, for example "Renewal completed → Update AMS". The Desk's two rules are Renewal → AMS entry and New business → AMS entry.
- **What a follow-up is:**
  - a subtask of the request it follows, marked with the rule that made it;
  - New and unassigned, of the type the rule names;
  - titled from the rule, with the request number and account filled in;
  - in the rule's pod, or wherever its type is routed when the rule names no pod;
  - billable or not, as the rule says. The Desk's own rules are non-billable.

  It also takes the request's agency, account, policy, priority and need-to-know restriction (Q4).
- **All or nothing.** The completion and its follow-ups are saved together. If a follow-up can't be saved, the request stays in progress and nothing is billed or made.
- **Follow-ups come after the request.**
  - They don't hold it open: a reopened request can be completed again while its follow-ups are still open.
  - Cancelling the request leaves them alone.
  - Completing the request again doesn't make a second follow-up from the same rule.
  - A follow-up can be reopened while its request stays completed.
  - Completing a subtask (or a follow-up) never triggers rules.
- **The editor** (Super Admin → The Desk → Follow-ups; `FollowUpEditor.tsx`, `lib/desk/follow-up-admin.ts`, `/api/desk/admin/follow-ups`):
  - It lists each rule: when what is completed, what it creates, where it goes, an example title, billable or not, and on or off.
  - Rules can be added, edited, and switched off or on. Nothing is ever deleted.
  - The title can include `{reference}` and `{insured}`. A live preview shows the result, and unknown placeholders are refused.
  - It refuses a second active rule for the same pair, a pod that is switched off, and switching a rule on while its pod is off.
  - Every change is audited (`follow_up_rule.changed`, with before and after). A save with no change records nothing.
- **For staff:** the request's Subtasks panel marks each follow-up. A follow-up says "Follow-up to #N" under its title and in the queue. The history says "Created by a follow-up rule" and "Follow-up #N created".

**Design decisions:**

- **Only Operations Managers and the Super Admin can change rules.** Account Managers, VAs and agencies are refused, and the refusal is logged.
- **Agencies never see follow-ups (Q4, Q5).** They aren't in the agency's list, can't be opened by their address, and leave nothing in the agency's history. They send no email: the agency gets one "completed" email, for the request.
- **A follow-up is made by the rule, not a person.** Its history and audit name the rule and record no actor. The request's completion audit lists the follow-ups it made.
- **A rule whose pod is switched off still works.** Its follow-ups go where their type is routed. The editor shows this, and won't switch the rule back on until it has another pod.
- **The rules are read before the save,** and the follow-ups are written inside it, so a slow rule lookup doesn't hold the save open.

**Issues:**

- The deliberate faults found three weak spots in the suite:
  - **A fault left records behind.** With "anyone may save rules", the suite's own Account Manager check created a real rule, which then spoiled every later run. The rule was removed by its exact id. The clean-up now removes every Certificates rule (a type no Desk rule uses, which the suite checks is free first). The fault runs now stop if a run leaves anything behind.
  - **"Where it goes" passed for the wrong reason.** The check used a type with no routing, where a broken lookup and the right one both say "nowhere". It now also checks the Desk's own rules, which go where AMS entries are routed (Pod 1).
  - **The badge check only looked for its label.** It now checks that the badge is shown only for follow-ups.
- **Earlier suites now get real follow-ups.** The Module 13 suite completes renewal requests, so the Desk's own "Renewal → AMS entry" rule now makes follow-ups during that test. Its clean-up then deleted the requests before their follow-ups, which the database refuses, and it left its records behind. That run's records, and one interrupted by the session ending, were removed by their tags. The clean-up in 24 earlier suites now unlinks subtasks before deleting tasks.
- One Module 38 check read the queue's exact text and was updated for "Follow-up to".

**Not done or limited:**

- **Only "completed" can trigger a rule.** Other statuses (for example "Waiting on carrier") could be added later.
- **One follow-up per rule.** A rule can't create a chain, and a follow-up's own completion triggers nothing.
- **Follow-ups start unassigned,** in their pod's queue. Rules can't name a person.
- **No browser check for this module.** This machine's memory stalls the dev server (see Module 38). The editor and the workspace labels are covered by the suite's screen checks.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-follow-ups.ts`: **73 passed**:
- **Titles and history wording:** placeholders filled in, a missing account, long names clipped, unknown placeholders and stray braces refused.
- **The editor:** who may, adding, refusals (same pair twice, bad titles, a pod that is off, unknown pods, bad billable values), editing, switching off and on, auditing, and no record for an unchanged save.
- **The engine:** one follow-up per rule, with the right type, title, pod, billing, restriction and internal history, and audited.
- **Never shown to the agency.**
- **Shown to staff:** the panel, the parent line and the queue.
- **After the request:** follow-ups don't hold it open, cancelling leaves them, no second one, and they can be reopened.
- **When none are made:** a rule that is off, or a subtask completed.
- **A pod that is switched off; the need-to-know restriction.**
- **All or nothing:** a failed follow-up save leaves the request in progress.
- **The Desk's own rules:** left untouched, and the Renewal → AMS entry rule run once for real.
- **The real route, and the screens.**
- **Test data:** run against the shared database with temporary agencies, people, pods and rules, all removed at the end.

Deliberate faults: **36 of 36 caught**, each judged by a finished run, and the code was confirmed restored afterwards.

Module 1–38 suites re-run: all 37 earlier Desk suites passed, 0 failed (**3,268 in total** with this module), plus the text-matching (11) and user-responses (13) suites. Two earlier checks were updated: the Module 38 queue label, and the clean-up in 24 earlier suites (see Issues). No product code changed after this run.

**Module 40 — Workload view, reassigning and escalating (✅ complete, 19 Nov 2026)**

**Delivered:**

- **The Workload page** (Desk Operations → Workload; `WorkloadView.tsx`, `lib/desk/workload.ts`, `GET /api/desk/workload`), for Operations Managers and the Super Admin:
  - **Totals** for all open work: open, nobody has it, overdue, waiting and escalated. Choosing a figure shows the tasks behind it.
  - **By pod, by person and by agency,** with the same counts.
    - Work no pod has yet gets its own row, and a switched-off pod is listed while it still holds open work.
    - People are listed busiest first, including idle VAs and Account Managers and anyone deactivated who still holds work.
    - Choosing a row filters the list.
  - **The task list:** every agency's work, with filters for pod, person, agency, status, overdue, escalated and closed work, plus search and three sort orders. The filters are kept in the page address.
- **Reassigning:**
  - Each task can be reassigned to anyone authorised for it (the existing picker and checks), or returned to the queue.
  - **Moving to another pod** (`moveTaskToPod`, `POST /api/desk/tasks/{id}/pod`) is new. It lets a manager place work no routing rule placed (the triage the plan expected but nothing yet offered) or balance the load between pods.
- **Changing several tasks at once** (`POST /api/desk/workload/bulk`): choose up to 50 and assign them to one person, return them to the queue, or move them to a pod. Each task is changed on its own, with every check, so one that can't be changed doesn't stop the rest. The page then says which weren't changed and why, by number ("#1042: This task is closed.").
- **Escalating** (`escalateTask`, `POST /api/desk/tasks/{id}/escalation`): flags open work for a manager's attention, with a reason, and clears the flag again. Escalated work is marked in the list with its reason, and already appears first in the Account Manager dashboard's "To review" (Module 34).
- **In the task workspace,** Account Managers and Operations Managers also get **Escalate / Clear escalation** and **Move to another pod**, and the escalation reason is shown under the title. This way, Account Managers, who don't have the Workload page, can escalate their own agencies' work.
- **History:** "Moved to Pod 2" (with where it came from), "Escalated" and "Escalation cleared" (with the reason).

**Design decisions:**

- **Who may:**
  - The Workload page and changing several tasks at once: Operations Managers and the Super Admin only. Anyone else is refused, and the refusal is logged.
  - Escalating and moving one task: also the task's Account Manager.
  - VAs and agencies can do neither, and their refusals are logged.
- **Need-to-know (Q4):**
  - A VA sees that a task is escalated, but never why.
  - A VA reads "Moved to another pod", not which pods.
  - The agency sees nothing of either.
  - The reason is kept in the history's details, which only managers are shown. The audit records the fact of the escalation, not the reason.
- **Moving follows authorisation.** A pod's VAs are authorised per agency. If the person holding a task can't work it in its new pod, it goes back to that pod's queue as New, the same rule as when someone loses access. An Account Manager holding it keeps it. The history and the audit record who lost it.
- **Changed by someone else meanwhile:** a move or an escalation made from an out-of-date page is refused with "changed by someone else", and the other change stands.
- **The counts cover every agency's open work,** including agencies with The Desk switched off, so nothing still open is hidden. Waiting work is counted as waiting, never as overdue, since its clock is stopped (as in the queue).
- **Escalation is manual here.** The automatic ladder for work nearing or past its target, and the alert emails, are Module 41.

**Issues:**

- **The workload page first used the Super Admin check,** which refused others with a message about Desk setup. It now has its own check and message ("Only Operations Managers can see and change the workload across the Desk."), and its refusals are still logged.
- **Three suite checks were too weak before the first run:** one that could never fail, the people's counts, and one screen check. All were fixed before the faults were planted.
- **One deliberate fault was missed at first:** the workload route ignoring the "escalated" filter. No route check asked for escalated work. A check was added ("GET escalated work only"), and the fault is now caught.

**Not done or limited:**

- **No email when work is escalated,** and no automatic escalation: Module 41.
- **Changing several tasks at once is limited to 50 per change,** and to one page of the list (50 tasks).
- **The assign menu for several tasks lists every active VA and Account Manager.** Whoever isn't authorised for a task is refused for that task, with the reason shown. The single-task picker only offers those who are authorised.
- **No workload history or charts.** Turnaround by pod, VA and agency is Module 42.
- **No browser check,** for the same reason as Modules 38 and 39 (this machine's memory). The screens are covered by the suite's screen checks.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-workload.ts`: **91 passed**:
- **Filters and wording:** the page address, the API query, and the history lines for managers and VAs.
- **Moving to a pod:**
  - triage and the AM's own agency;
  - refusals: the same pod, a pod that is off, an unknown pod, closed work, a VA, the agency, another agency's AM, all logged;
  - the holder who can't follow it, and those who keep it;
  - a move made from an out-of-date read.
- **Escalating and clearing:**
  - the reason is kept, hidden from VAs and the agency, and audited without its text;
  - refusals: twice, no reason, a reason that's too long, a VA, the agency, closed work;
  - an escalation made from an out-of-date read;
  - escalated again after clearing.
- **The workload:**
  - counts by pod, person and agency, against what is open;
  - switched-off pods, work with no pod, idle and deactivated people, busiest first;
  - the list's filters;
  - only Operations Managers may see it.
- **Several at once:** done and not done with reasons, duplicates, every check, each audited, back to the queue, moving, and bad input.
- **The workspace's offers; the real routes; the screens.**
- **Test data:** run against the shared database with temporary agencies, people, pods and tasks, all removed at the end.

Deliberate faults: **40 of 40 caught (39 on the first run; the missed one is described under Issues), each run to the end and the code confirmed restored after each**.

Module 1–39 suites re-run: all 38 earlier Desk suites passed, 0 failed (**3,359 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No earlier check needed changing. The run was interrupted once, inside the import-commit suite; its two leftover test agencies were removed by their tag, and the run was resumed from that suite. No product code changed after this run.

**Module 41 — Overdue alerts and the escalation ladder (✅ complete, 20 Nov 2026)**

**Delivered:**

- **The escalation ladder** (`lib/desk/alerts.ts`). A scheduled check moves each open task up three rungs, measured in business time (business hours, weekends and holidays, as everywhere else) against its working due date:
  1. **Due soon:** two business hours or less left. The task's Account Manager is emailed.
  2. **Overdue:** past its due time. The Account Manager is emailed.
  3. **Escalated:** more than four business hours overdue. The Operations Managers are emailed, and the task is escalated automatically with the reason "Overdue by more than 4 business hours". If a manager already escalated it, their escalation and reason are kept.
- **Who is told:** the task's Account Manager. If they can't be reached (they have left, or can't open the task), the agency's primary or backup Account Manager. If there is none, the Operations Managers. An email goes only to an active person who can open the task, as with every Desk email (Module 37).
- **Once per rung, per due date.** A task is never alerted twice for the same rung. If its due date moves (a manager changes it, or a wait pushes it out), the ladder starts again for the new date.
  - **Work waiting on someone else is left alone:** its clock is stopped. So is closed work, and work with no due date.
  - **A check that finds a task several rungs up** (for example, the schedule was off) sends only the highest rung. At the top rung the Account Manager is also told, since nobody told them it was overdue.
- **Escalating by hand now emails** (the email Module 40 left out): when an Account Manager escalates, the Operations Managers are told; when an Operations Manager does, the Account Manager and the other Operations Managers are. Clearing an escalation sends nothing.
- **History and audit:** "Due-soon alert sent", "Overdue alert sent", "Escalation alert sent to the Operations Managers" (managers also see how many people were emailed), and "Escalated automatically: overdue". Each alert is audited as `task.alerted`, and the automatic escalation as `task.escalated`, with no person as the actor. Each email is recorded in the notification record, as in Module 37.
- **Running the check**, either way or both:
  - `DESK_ALERT_CHECK_MINUTES=15`: the app runs the check itself every 15 minutes while it is running (`instrumentation.ts`). Suits a server that stays up.
  - `DESK_CRON_SECRET=<long random text>`: a scheduler (the host's scheduled jobs, a cron service, an uptime pinger) calls `GET` or `POST /api/desk/cron/alerts` with `Authorization: Bearer <that text>`. Suits a host that sleeps or runs several copies.
  - `npx tsx script/desk-alert-check.ts` runs it once, for a host's own scheduler.
- **The Workload page says when the check last ran** and how many alerts it sent. It shows a warning when no schedule is set up, or when the last run had a failure, so a stopped schedule is noticed.

**Design decisions:**

- **Business time throughout,** as the plan's Q5 answer asks. A task due at closing time and checked before opening the next morning is overdue, but by no business time, so it isn't escalated overnight. The thresholds (two business hours for due soon, four overdue for escalation) are set in `lib/desk/alerts.ts`. Two hours matches the existing "due soon" in the service-level engine (Module 11).
- **Nothing is sent twice,** even with the timer, a scheduler and several copies of the app all running. A task moves up a rung only if nothing changed it since it was read, and the email goes out after that.
- **A failed email is recorded and not retried.** The rung stands, so a provider that is down doesn't produce a burst of repeats later. The failure is seen in the notification record.
- **A test or staging copy sharing real data uses up no real alerts:** with `DESK_EMAIL_NOTIFICATIONS=off` the check doesn't run at all (it doesn't just skip the email). Neither schedule setting is on by default, so a development copy sends nothing.
- **The scheduler route has no session.** It is let through the login check and proves itself with the secret, compared in constant time. If no secret (or one shorter than 24 characters) is set up, it answers 503 and does nothing. It answers with counts only.
- **Need-to-know (Q4) and internal targets (Q5):**
  - Emails carry no request title, text, account or reason, and no due date. They name the request number, the agency and the type, and link to The Desk.
  - Agencies see nothing of the ladder.
  - VAs see that an alert went out and that a task was escalated automatically, but not who was told or why.
  - The run record holds counts only.
- **The ladder never clears an escalation.** That stays a manager's decision (Module 40).

**Issues:**

- **Two faults were missed on the first fault run;** both are caught now:
  - **A check working from an older read.** Suppose another check moved a task up a rung in between. If the claim ignored the rung already sent, the alert would go out again. The "two checks at once" test passed anyway, because the database's own write conflict stopped the second check. A new test runs a check from an older read of the task: it sends nothing.
  - **The alert's history losing its rung.** The rung written into the history was overwritten afterwards, when the number of people emailed was noted. Losing it would only show if that second write failed, so a new test makes it fail: the history still names the rung, and the run counts the failure.
- **Test set-up corrected while writing the suite:**
  - The need-to-know check first failed because emails rightly name the agency. It now checks that no request title or text appears.
  - The VA could not open tasks outside a pod, so a test pod was added.
  - One expectation for the check a day later was wrong: the task that had time left rightly climbs straight to the top.
- **A Workload-page sentence broke** on the apostrophe in "hasn't" during editing. It was reworded to "has not".
- **The fault run was interrupted once** when the session ended. All code was confirmed back to its original, no test data was left, and the run was resumed from where it stopped.

**Not done or limited:**

- **The thresholds aren't editable on screen.** Changing two business hours or four is a one-line change in `lib/desk/alerts.ts`. An editor could join the business-calendar page if the client wants one.
- **The schedule has to be switched on where the app is hosted** (one of the two settings above). It is off until then, and the Workload page says so. This goes in the handover notes (Module 46).
- **Up to 500 tasks per run,** most urgent first; any more are picked up by the next run.
- **No in-app alert list or bell;** alerts are emails, the history and the Workload page's overdue and escalated figures.
- **A VA holding overdue work isn't emailed;** the plan sends alerts to the Account Manager and the Operations Managers. The VA sees it in their queue, marked overdue.
- **No browser check,** for the same reason as Modules 38–40 (this machine's memory).

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-alerts.ts`: **75 passed**:
- **The rungs** and their edges in business time: exactly two hours left, due this minute, a minute past, four business hours overdue, overnight, and across a night.
- **The schedule settings:** the interval, the secret's length, and "Bearer <secret>" only.
- **The first check:**
  - who is told at each rung: the task's AM, the agency's AM when the task's has left or can't open it, the Operations Managers when there's no AM, both at the top when first seen there;
  - nothing for work with time left, waiting, closed or undated; nothing to the VA or the agency;
  - nothing private and no due date in an email;
  - the automatic escalation, and a manager's kept as it was; last activity untouched;
  - the history, the audit and the email record.
- **What each person sees:** managers, VAs (not who was told, not why) and the agency (nothing).
- **Once per rung:** the same check again; later checks moving each task up; straight to the top after a long gap; nothing more after that.
- **A new due date starts again;** a wait ended past its date.
- **Two checks at once:** one alert, sent once. A check working from an older read of a task sends nothing.
- **A failed email:** recorded, the check carries on, not retried. If noting how many were told fails, the history still names the rung.
- **Switched off:** nothing runs and no alert is used up; sent once switched on.
- **The run record:** counts only, under its own name for the test, and the real record untouched.
- **Escalating by hand:** who is emailed, without the reason; clearing emails nobody.
- **The scheduler route:** 503 with no secret, 401 with none or the wrong one, 200 with counts by GET or POST.
- **The code:** the route is reachable without a session, the timer only when set, one check at a time, the screens.
- **Test data:** run against the shared database with temporary agencies, people, a pod and tasks, all removed at the end. The check was limited to the test agencies, and no email was sent.

Deliberate faults: **39 of 39 caught (37 on the first run; the two missed are described under Issues), each run to the end and the code confirmed restored after each**.

Module 1–40 suites re-run: all 39 earlier Desk suites passed, 0 failed (**3,434 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No earlier check needed changing. No product code changed after this run.

**Module 42 — Turnaround by pod, person and agency (✅ complete, 20 Nov 2026)**

**Delivered:**

- **The Turnaround page** (`/desk-ops/metrics`, built on the placeholder from Module 14). It covers requests completed in the last 7, 30, 90 or 365 days, and can be narrowed to one request type or one agency.
  - **Figures for all of them:** how many were completed; the typical time (median); the time nine in ten were done within; how many met their target; and the average time spent waiting.
  - **Four breakdowns, each with the same figures:** by pod, by person (who completed it), by agency and by request type. The busiest come first. Work with no pod or nobody assigned has its own row.
- **How a request is measured** (`lib/desk/turnaround.ts`):
  - **In business time:** business hours only, with weekends and holidays left out, using the business calendar (Module 7), as everywhere else.
  - **From when its clock started to completion.** That is when the request arrived, or, for a submission, when complete information arrived (Module 7).
  - **Less the time it spent waiting** on the agency, carrier or insured (Module 13). This includes a wait still open when the request was completed.
- **On target** is judged against the original commitment, which never moves (Module 13), so moving the working due date doesn't turn a miss into a hit.
  - **A business-hours or business-days target** is met when the time worked, with waiting taken out, is within the time the target allowed. So a request finished after its original due time still counts as met if waiting accounts for the difference.
  - **A target tied to a policy's expiration** (renewals, remarketing) is met when the work was done by that date, since waiting doesn't move an expiration.
  - **Requests with no target** are counted in the times, but not for or against the target figure.
- **Times are shown as people read them:** "45 min", "3 h 20 min", or "2 d 3 h" once a request took a working day or more. A day here is one working day of the Desk calendar, not 24 hours, and the page says so.
- **API:** `GET /api/desk/turnaround?days=&type=&agencyId=`.

**Design decisions:**

- **Need-to-know (Q4):**
  - Account Managers see their own agencies' work only, and can choose only their own agencies in the filter. Operations Managers and the Super Admin see every agency.
  - VAs are refused as if the page weren't there, and the refusal is logged, as on the Account Manager dashboard (Module 34).
  - The answer holds counts and times only: no request titles, text or numbers.
- **Internal targets (Q5):** agencies never see this page or its figures.
- **Only requests count.** Subtasks (Module 38) are pieces of a request, so counting them would count the same work twice. Cancelled and still-open work are left out.
- **Agencies with The Desk switched off are left out,** as on the dashboard and its agency table.
- **The median and the nine-in-ten figure come first, not only the average.** One request that sat for a week shouldn't make a pod look slow, and the nine-in-ten figure shows the slow end without it.
- **By person means who completed the request** (the assignee when it was completed), whether a VA or an Account Manager.
- **The choices are checked strictly.** A period other than those offered, an unknown request type or a malformed agency is refused with a clear message rather than guessed.

**Issues:**

- **One fault was missed on the first fault run;** it is caught now. If agencies with The Desk switched off were offered in the agency filter, only an Operations Manager would see them, because an Account Manager's list is already limited to their own agencies. The suite had checked only the Account Manager's list. It now checks the Operations Manager's too.
- **Two suite checks were corrected while writing it:**
  - The seven-day check would have left out requests finished early on the first day, because the test work started exactly a week back. The test work now starts five days back.
  - The check of the screen's figures looked for identifiers that the page builds from a template. It now checks the template and its parts.

**Not done or limited:**

- **No trend over time** (week by week) and no chart. The page compares pods, people and agencies over one period. A trend line could be added if the client wants one.
- **No export** to a spreadsheet.
- **Up to 20,000 requests per report,** the most recent first. Beyond that the page says the figures are partial and suggests a shorter period or one request type.
- **The period runs back from now** (the last 7, 30, 90 or 365 days), not by calendar month. Monthly usage against plan allowances is Module 43.
- **No browser check,** for the same reason as Modules 38–41 (this machine's memory).

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-turnaround.ts`: **59 passed**:
- **Measuring one request:**
  - business time, including across a night;
  - waiting taken out, including a wait still open at completion; it never goes below zero;
  - the clock starting later than the request arrived; a broken start date;
  - business-time targets met, missed and exactly met; expiration-tied targets met or missed whatever the waiting; no target.
- **The figures:** the median of an odd and an even number of requests, the nine-in-ten figure, the on-target share counting only requests with a target, the average waiting, and no figures (not zeros) when nothing was completed.
- **Showing them:** minutes, hours and working days of the calendar's length; on target as a share and a count.
- **The choices:** the periods offered, with 30 days by default; anything else refused.
- **The report for an Account Manager:**
  - every figure checked by hand against eight requests;
  - by pod (with work in no pod), by person (with work nobody had), by agency and by type, each with its own figures, the busiest first;
  - cancelled, open, older, subtask and later work left out, and Basin (another Account Manager's) and Cove (The Desk off) not shown;
  - the agencies offered in the filter.
- **Choosing:** 90 days, 7 days, one type, their own agency, and another Account Manager's agency asked for by id (nothing).
- **Who may see it:** each Account Manager their own agencies; an Operations Manager any agency, and all together, with agencies that have The Desk off neither counted nor offered; a VA and an agency user refused and logged; nothing private in the answer.
- **The code:** the route, the managers-only check before anything is read, the navigation roles, and the page and screen.
- **Test data:** run against the shared database with temporary agencies, people, pods and tasks, all removed at the end.

Deliberate faults: **38 of 38 caught (37 on the first run; the missed one is described under Issues), each run to the end and the code confirmed restored after each**.

Module 1–41 suites re-run: all 40 earlier Desk suites passed, 0 failed (**3,493 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No earlier check needed changing. No product code changed after this run.

**Module 43 — Service usage and the audit log (✅ complete, 20 Nov 2026)**

**Delivered:**

- **The Usage & audit page** (`/desk-ops/usage`, built on the placeholder from Module 14), for Operations Managers and the Super Admin. It has two tabs.
- **Usage: each agency's month against its plan** (`lib/desk/usage.ts`). Choose the month: this one or any of the eleven before it.
  - **For each agency:** its plan and price, and its managed (active) accounts against the number the plan includes.
  - **For each allowance category** (COIs, endorsements, renewals, remarketing credits, new business, general service):
    - units used against the allowance, and what is left;
    - units over the allowance, and how many of them haven't been invoiced yet;
    - units of work not yet classified;
    - non-billable work, shown separately.
  - **Allowances follow billing (Module 13):** an agency's own allowance replaces the plan's, a plan may make a category unlimited, and a category with no allowance set up is shown as such, never as zero.
  - **Figures for the month:** how many agencies went over an allowance, overage units not yet invoiced, and work not yet classified.
  - **Order:** agencies over an allowance come first, then those with work waiting to be classified, then the rest.
  - **Opening an agency** lists its completed requests for the month, each with how it counted (included, overage and whether invoiced, non-billable, or not yet classified) and a link to the request. Opening it is logged.
- **The audit log viewer** (`lib/desk/audit-log.ts`): the security trail every Desk action has written since Module 8.
  - **Filters:** by one action or a whole group ("everything about documents"), by agency, by who did it (part of a name or an email, or "system" for automatic actions such as the overdue alerts), by record type and record, and by dates in the Desk time zone.
  - **Each entry shows** when, who (name and role), what, which record, the agency and the IP address. Selecting the action opens the details and the browser.
  - **Newest first,** in pages of 50.
  - **"Download CSV"** exports the filtered log (up to 5,000 entries).
- **APIs:** `GET /api/desk/usage?period=YYYY-MM`, `GET /api/desk/usage/{agencyId}?period=`, and `GET /api/desk/audit?action=&agencyId=&actor=&entityType=&entityId=&from=&to=&page=`, with `&format=csv` to download.

**Design decisions:**

- **Usage is read from the billing decision each completed request recorded** (Module 13), in the month it was completed in the Desk time zone. The page therefore matches what will be invoiced, and doesn't recount allowances in a second way. Work completed before an agency had an allowance for it is shown as not yet classified. It is never guessed.
- **Only Operations Managers and the Super Admin see either tab.** The routes refuse everyone else first and log the refusal, as on the Workload page. Account Managers, VAs and agencies see neither (Q4).
- **Reading the log is itself logged** ("audit viewed", "audit exported"), with the filters used and where from. So is opening an agency's usage. (Q4: "All actions should be logged.")
- **The log can only be read:** nothing on the page or in its code changes or removes an entry. Passwords and keys were never kept (redacted when written, Module 8), so neither the page nor the download can show them.
- **The download can't carry a spreadsheet formula.** A value starting with =, +, -, @ or a tab is exported as plain text, so a crafted record name can't run in someone's spreadsheet. The file is sent as a download and never cached.
- **The filters are checked strictly.** An unknown action, an impossible date, dates the wrong way round, a malformed agency or page, or an overlong filter is refused with a clear message.
- **Searching by name or email searches for exactly what was typed.** Punctuation is never treated as a pattern (see Issues).
- **Managed accounts are the agency's active accounts today.** The Desk keeps no history of how many there were in past months.

**Issues:**

- **Two real bugs found by this module's tests, both from the same cause:** Prisma passes text in `contains` and `startsWith` filters to MongoDB as a pattern without escaping it.
  - **Searching for who did something:** a name such as "(" stopped the search with a database error. The name is now searched for exactly as typed (`literal()`, as in Module 21).
  - **Filtering by a group of actions:** the "." in "task." matched any character, so the "task" group would also have taken in any action starting "tasks", "task_" and so on. The prefix is now escaped the same way. A test entry outside every group proves it.
- **The test's expected order was wrong:** Harbor also has work waiting to be classified. The code was right; the expectation was corrected.
- **Four deliberate faults were missed at first, and the tests were strengthened:**
  - work with no billing fields at all (older work), not only empty ones;
  - an agency's own number of managed accounts;
  - months when stepping back lands in a short month (March back to February);
  - an action that starts with a group's name. This is the fault that exposed the group bug above.
  
  All four are now caught.
- **One edit to the code was redone** in the editor because the scripted replacement mangled its escaping. This was caught before anything ran.

**Not done or limited:**

- **No invoicing:** usage is tracked, as Q6 asks ("Track billable activity now; invoicing later"). Overage can't be marked invoiced or waived from this page yet; that belongs to the invoicing phase.
- **Managed accounts for past months** show today's count (see above).
- **No usage export;** the audit log has one.
- **The download holds up to 5,000 entries,** the newest first; narrow the filters for more.
- **No audit log retention or archiving.** Entries are kept indefinitely.
- **No browser check,** for the same reason as Modules 38–42 (this machine's memory).

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-usage-audit.ts`: **72 passed**:
- **Months:** this month by default in the Desk time zone, the twelve offered across a year end, and malformed months refused.
- **Usage for a month,** every figure checked:
  - included of the allowance with what is left; overage, and how much of it isn't invoiced yet;
  - an agency's own allowance over the plan's; unlimited; not set up;
  - work with no category counted as general service; not yet classified, including older work with no billing fields at all; non-billable never counted as waiting to be classified;
  - cancelled work and other months left out;
  - the plan and its price, and "starting at" pricing; managed accounts against the plan, and an agency's own number;
  - an agency with no plan; The Desk switched off, listed only while it has work;
  - the order, the month's totals, and another month.
- **One agency's month:** each task and how it counted, whether overage was invoiced, opening it logged with the month and where from, and unknown agencies.
- **Who may see it:** Account Managers, VAs and agency users refused both tabs.
- **The audit log,** against 65 test entries:
  - pages of 50, newest first, none repeated;
  - filtering by action, group (and nothing outside it that starts with the same word), agency, "system", name (every word, any case), email, record, and dates with both edges of a day in the Desk time zone;
  - punctuation searched for, not obeyed;
  - each entry's names, someone since removed, and redaction;
  - the filter choices; reading logged each time with the filters.
- **The CSV:** quoting, every entry, "System", a record named like a formula exported as plain text, redaction kept, and exporting logged.
- **The display helpers:** allowance cells, month names, action names, the query string.
- **The code:** the three routes are Operations Managers only; the download is an attachment and never cached; nothing in the code changes or removes a log entry; the navigation roles; the page and screen.
- **Test data:** run against the shared database with temporary agencies, people, plans, tasks and audit entries, all removed at the end. The usage month (March 2031) is one no real work can be in.

Deliberate faults: **50 of 50 caught** (4 only after the tests above were strengthened), each run to the end and the code confirmed restored after each.

Module 1–42 suites re-run: all 41 earlier Desk suites passed, 0 failed (**3,565 in total** with this module), plus the text-matching (11) and user-responses (13) suites. No earlier check needed changing. No product code changed after this run.

**Module 44 — Permission test suite (✅ complete, 20 Nov 2026)**

**Delivered:**

- **One suite for The Desk's permissions, end to end** (`script/verify-desk-permissions.ts`). It goes through the real API routes with real sessions, as each kind of person, against one shared set of test records. Modules 8–10, 28, 30 and 36 each tested their own part; this checks the whole.
- **The test world:**
  - two agencies with The Desk, and one without;
  - three pods: one each agency authorises, and one no agency authorises;
  - a person for every kind of access: an Operations Manager, each agency's Owner / Admin, a CSR with the whole book, a Producer on assigned accounts only, an Account Manager for each agency, a VA with a Financial-document grant (also the one named on a restricted task), a VA in the same pod with no grant, a VA working only the other agency, a VA in a pod nobody authorised, and a VA whose agency moves from authorising the whole pod to naming VAs.
  - **Records:** accounts and policies (one account the Producer isn't assigned to, one with no work for any VA), requests (one in progress with a target and an escalation, one restricted to a named VA, one closed by a VA, a team subtask), internal and shared notes, status reasons, documents of every kind (internal, shared, Financial, Personal, removed), and each agency's conversation with the Desk.
- **Markers:** every piece of information that only some people may see carries a unique marker. The suite then searches every response for the markers each person must never see.
- **What it covers:**
  - **Every route:** the 56 Desk routes are read from disk, so a route added later is included automatically. Each one is checked to go through a Desk access check before touching the database.
  - **No session, or a made-up one:** 401 from every handler of every route.
  - **An agency without The Desk:** 403 everywhere.
  - **The scheduler's door** (Module 41): opens only with its secret, never with a session.
  - **Operations routes** (setup, usage, audit, workload): refuse agency admins, CSRs, Producers, Account Managers and VAs on every handler, and log every refusal.
  - **Cross-agency access, and every page each person can reach:** all 23 GET routes open to them, each with the ids of every record of its kind (including the other agency's and the switched-off agency's), and the lists filtered to each agency by name. Each person's pages are searched for what they must not see, and checked for what they must see, so the search can't pass by finding nothing.
  - **Out of reach is the same as not there:** for six people reaching for records outside their scope, 21 reads and changes (status, assignment, notes, escalation, pod, review, subtasks, documents, account edits, policies, assignments, file removal). Each answer is compared byte for byte with the answer for a record that doesn't exist, nothing changes in the database, and the attempts are logged. People, agencies and conversations are checked the same way.
  - **Producer scope (Q3):**
    - only their assigned accounts, their requests and their search results;
    - they can't give access, widen their own book, import, join the agency's conversation, or file a request or a policy on an account they aren't assigned;
    - a wider book takes effect at once, on the same session, and is lost at once when taken back.
  - **Unauthorised VAs:** a pod no agency authorised, an agency that authorised another pod, and an agency that names VAs instead of the whole pod. They see nothing and change nothing.
  - **VA need-to-know (Q4):**
    - the pod's open work only;
    - closed work only if they did it;
    - an account only through a task they can see;
    - no filing requests;
    - a Financial file only with the grant; a Personal file for neither VA.
    - These take effect on the next request, on the same session: taken out of the pod, the pod switched off, deactivated (and back when reactivated).
  - **Sensitive documents:** for six files (internal, shared, Financial, Personal, removed, the other agency's), exactly who can open each one. A refused sensitive file is logged with its kind, and an opened one is logged too. The link to the file is never cached.
  - **Restricted tasks:**
    - only the named VA, the agency's Account Manager and Operations see them;
    - the agency sees its own request but not the restriction or its reason;
    - a restricted task can't be handed to a VA who may not see it;
    - team subtasks never reach the agency, by list or by id.
  - **Internal notes never reach the agency:**
    - a VA's note is internal unless they choose otherwise;
    - a note shared with the agency reaches the agency's people (admin and the Producer on the account);
    - the agency can't write a note its own people can't see;
    - none of it reaches the other agency.
    - Also kept from the agency: the team's own status reasons (only "what we need from you" and cancellation reasons reach the agency), targets and due times (Q5), who on the Desk did what, and which pod has the work.
  - **An agency switched off:** its people, its VAs and its Account Manager lose access at once, and get it back when it's switched on again.

**Design decisions:**

- **Through the routes, not the access functions alone.** A route that forgot its check, read the wrong field or answered differently for a hidden record would pass a test of the access layer, but not this one.
- **Searching every answer for markers, with a check that each expected marker appears.** This catches leaks no one thought to write a check for: a new field added to a response is searched automatically.
- **"Not found" must be exactly the same** as for a record that doesn't exist (status and body), so nobody can learn that another agency's record exists. That is the access layer's rule since Module 9; here it is checked on every route that takes an id.
- **Tests only; one product fix** (see Issues). No permission rule changed.

**Issues:**

- **A real bug, found by the suite and fixed:** an assigned-only Producer or CSR searching their request list got a server error whenever their agency had a request with no account. The cause is a MongoDB limitation that Prisma doesn't handle: the search's "account name" condition and the access rule's "accounts assigned to me" condition, in one query, fail on requests with no account. Agency admins and Desk staff weren't affected.
  - **The fix** (`lib/desk/task-api.ts`): for assigned-only people, the accounts matching the search are found first, within their own accounts, and the requests are matched by those accounts.
  - **New checks:** search by their account's name, by a colleague's account's name (nothing found), and a search matching nothing.
- **Three of the suite's first expectations were wrong; the code was right:**
  - a Personal file shared with the agency was listed as internal;
  - VAs' work was read from the queue route, which gives counts, not tasks;
  - this machine has no file storage, so opening a file was checked with stand-in storage settings, as in Module 30 (making a link needs no network).
- **Three faults weren't caught at first; the suite was strengthened for each:**
  - *An inactive user keeps access:* the sign-in layer already refuses inactive people, so no request could show it. The one path with no sign-in, handing work to someone, is now checked: a deactivated VA can't be given a request.
  - *Subtasks listed on the agency view:* the agency would have seen no subtask, but would have been told how many open and hidden subtasks the team had on its request. New check: the agency's and the Producer's request pages carry no subtask fields at all.
  - *Opening a document not logged:* the check accepted any log entry; it now requires "viewed" or "downloaded".
- **Speed:** each call goes to the shared database, so the suite runs its calls a few at a time. A full run takes about 15 minutes.
- **A stopped test run left temporary records,** because stopping the shell on Windows doesn't stop the test process it started. The records were removed by that run's tag, and the leftover check confirmed nothing was left. The same was done when the connection to the database dropped during one fault's run; that fault was run again.

**Not done or limited:**

- **No browser check,** for the same reason as Modules 38–43 (this machine's memory). The pages each person sees are covered by the earlier modules' page checks and by this suite's route answers.
- **Only API routes are covered.** The pages' own access checks (`deskPageAccess`, Module 14) are covered by the navigation suite.
- **Password managers (Q4):** The Desk stores no carrier or AMS passwords. Password-like text is refused in account fields, imports and messages, and redacted from the audit log (earlier modules), so there is no password store to test here.

**Verified:**

`npx tsc --noEmit` clean. New `script/verify-desk-permissions.ts`: **123 passed**, against the shared database with temporary agencies, people, pods, accounts, requests, notes, documents and messages, all removed at the end.

Deliberate faults: **36 of 37 caught**, each planted in the access layer, the route guards, the agency views, messages or documents, run until its first failed check, and the code confirmed restored after each. The one not caught is harmless: widening the Producer search's account lookup to the whole agency can't show them anything, because the request list still applies their own scope.

Module 1–43 suites re-run: all 42 earlier Desk suites passed (3,565 checks; 3,688 with this one), plus the text-matching (11) and user-responses (13) suites.

**Module 45 — Demo data and end-to-end walkthrough (✅ complete, 21 Nov 2026)**

**Delivered:**

- **Demo data, one command** (`npm run db:seed:desk-demo`, code in `lib/desk/demo.ts`):
  - **Two agencies with The Desk on:**
    - *Harbor & Pine Insurance (demo)*: Growth plan, Applied Epic, five accounts, an Owner / Admin, a CSR with the whole book, and a Producer assigned to two accounts.
    - *Summit Ridge Agency (demo)*: Core plan, HawkSoft, two accounts and an Owner / Admin.
    - Each has a primary and a backup Account Manager, its plan, its AMS and its pods authorised, so both setup checklists are complete.
  - **The Desk team:** an Operations Manager, two Account Managers (each the other's backup), and a VA in each of Pods 1–3. The Pod 1 VA holds a Financial-document grant, and one Account Manager sits in the QA pod.
  - **Requests at every stage**, made through the same service functions people use, so routing, Account Managers, targets, billing, follow-ups, history and the audit log are all real:
    - a certificate in progress, with an internal note and one shared with the agency;
    - an endorsement waiting on the agency, with its question;
    - a renewal waiting on the carrier, with a team subtask;
    - new requests in the queue;
    - a completed AMS entry;
    - a completed renewal, whose completion created its Pod 1 follow-up;
    - an escalated, overdue new-business quote;
    - a request restricted to one VA;
    - the other agency's certificate, and a cancelled request.
  - **Conversations** between each agency and its Account Manager.
  - The command prints every sign-in, grouped by view.
- **Options:**
  - `-- --remove` takes the demo out.
  - `-- --reset` takes it out and creates it again.
  - Run plainly, the command refuses if the demo is already there.
- **Sign-in:**
  - One password for every demo person: `DESK_DEMO_PASSWORD` if set (at least 12 characters), otherwise a random one printed once.
  - Nobody is asked to change it on first sign-in.
  - No demo person is a Super Admin. The Operations Manager reaches Desk setup, but not the rest of the platform.
- **No email to demo people, ever.**
  - Every demo person and agency uses the reserved `desk-demo.invalid` domain (RFC 6761), which can't receive mail.
  - The central email sender (`lib/email/send.ts`) now skips every reserved address: `.invalid`, `.test`, `.example`, `.localhost` and `example.com` / `.net` / `.org`. This holds even when email is configured, so clicking through the demo sends nothing.
- **Walkthrough of the four views, as the demo's own people:**
  - `script/verify-desk-demo.ts` goes through the real API routes, signed in through the real login.
  - `script/walkthrough-desk-demo.ts` opens every page on a running server.

**What the walkthrough covers:**

- **Insurigence Admin** (Operations Manager):
  - agency setup, usage against plans, workload per VA, turnaround, the audit log and the staff list;
  - every page of Desk operations and of Desk setup, and the detail pages.
- **Account Managers:**
  - the dashboard with the escalated request;
  - both agencies (as primary for one, backup for the other), each agency's page, the restricted request and the conversation.
- **Pod / VA:**
  - Pod 1's VA sees both agencies' service work and the request restricted to him, but no renewals or new business;
  - the Renewals and New Business VAs see only their own pod's work, and can't open Pod 1's.
- **The agency:**
  - **the Owner / Admin:** every request (no team subtasks or follow-ups), the question asked of them, and the note shared with them; never internal notes, the carrier reason, the restriction, the escalation, targets (Q5), Desk staff names or pods;
  - **the CSR:** the whole book;
  - **the Producer:** only their two accounts and those accounts' requests;
  - **the other agency:** only its own work, and can't open the first agency's.
  - The tracker shows the waiting request with its question, next to the conversation.
- **The target workflow, end to end, through the routes:**
  - the agency files a certificate request; it is routed to Pod 1 with its Account Manager and target;
  - it's in the Pod 1 VA's list, and not in the Renewals VA's;
  - the VA picks it up, starts, and asks the agency a question;
  - the agency sees the question and answers, and the answer puts the request back to work;
  - QA, then completed by the Account Manager, with completion time and billing period recorded;
  - the agency sees it completed, with its history;
  - every step is in the history and the audit log.
  - The Producer answering the waiting endorsement resumes it the same way.
- **Pages** (production build, real sign-ins), as the Operations Manager, an Account Manager, a VA, an Owner / Admin, a CSR and a Producer:
  - every page in each person's sidebar opens without an error page, as do a request, an account and an agency page (52 page loads);
  - each sidebar holds exactly the items that role may use;
  - other areas send people away, and signed out, every area goes to the login.

**Design decisions:**

- **Built through the service layer, not written into the database.** The demo then shows what the system really does: routing, targets, billing, follow-ups and history aren't hand-made. One thing has no service function, so it is set directly: one request's target moved into the past so that overdue and escalation show. (The restriction on one request was also set directly at first; since the follow-up below it goes through the new service.)
- **Marked by one reserved email domain,** which is also what makes it impossible to email. Removal deletes only the agencies and people on that domain and what is tied to them. It refuses if a demo agency holds anyone not on the domain, so a real person added to a demo agency is never deleted with it.
- **The demo agencies authorise their VAs by name, not whole pods.** So no one outside the demo is let into its work.
- **The tests use their own domain** (`m45test…`, `m45walk…`), so a demo being shown is never touched.
- **The demo is not seeded by me on the shared database.** Creating it adds working sign-ins, including an Operations Manager, so that is the owner's decision (see Not done).

**Issues:**

- **Found by the walkthrough, and fixed in the check rather than the product:**
  - In the older main app (`/dashboard`, the Super Admin pages, and Desk setup inside them), the page arrives empty and redirects in the browser once it has checked the session. That was the case before The Desk. Nothing is exposed: the empty page carries no content, and the data comes only from the API, which refuses. The Desk's own areas redirect on the server.
  - Every page's payload includes Next.js's "page not found" template, so the check looks for a 404 status instead of that text.
- **My own first expectations, corrected:** the policy count, and which tracker belongs to which view (the agency's tracker against the Account Manager's agency list).
- **Seeding takes about 3 minutes** against the shared database, because each step is a round trip to it.

**Not done or limited:**

- **The demo is not loaded on the shared database.** Run `npm run db:seed:desk-demo` when you want it (set `DESK_DEMO_PASSWORD` to choose the password), and `-- --remove` afterwards.
  - The demo VAs sit in the real default pods, because routing sends work there.
  - A real agency that authorises a whole pod would therefore be visible to a demo VA. So remove the demo before real agencies go live on the same database.
  - Today no agency on the shared database has The Desk on.
- **No documents in the demo:** this machine has no file storage. Documents are covered by Modules 30 and 44.
- **No browser clicks:** the page walkthrough checks what the server sends. The data on each page comes from the API routes, which the demo suite checks as the same people. The browser run that Modules 38–44 couldn't do is still outstanding.

**Verified:**

`npx tsc --noEmit` clean. Production build (`next build`) compiled with no errors.

- New `script/verify-desk-demo.ts`: **83 passed**, on its own temporary domain, removed at the end, with a check that nothing else in the database changed.
- New `script/walkthrough-desk-demo.ts`: **81 passed** against the production server on this machine (median page 975 ms, slowest 3.1 s), with no errors in the server log.

Deliberate faults: **11 of 12 caught** (on the email guard and the demo's seeding and removal). The one missed is harmless: leaving out the removal of pod memberships changes nothing, because deleting a person already deletes their memberships. One earlier miss led to a stronger check: removing a person leaves their sign-in history with the person blanked, so the suite now finds that history by id and checks that none of it is left.

Module 1–44 suites re-run: all 43 earlier Desk suites passed (3,688 checks; 3,771 with this one), plus the text-matching (11) and user-responses (13) suites.

**Module 46 — Client handover report (✅ complete, 22 Nov 2026). The build plan is complete.**

**Delivered:** `THE_DESK_HANDOVER.md`, written for the client, with a section a developer can follow:

- **What you have:** the four views, how a request flows, and how each of the client's answers (Q1–Q6) was met.
- **How it was tested,** including the browser click-through still outstanding.
- **Going live:** merge and deploy, update the database (`db:push`, then `db:seed:desk`; never `db:seed` on a live database), confirm the replica set, the server settings (R2, the alert schedule), one real email, one real document, then setting up the team and the first agency.
- **Decisions that are yours:** D1–D5 as they stand, and the questions raised during the build (sample AMS exports, unfinished imports, document and audit retention, alert timing, who gets overdue alerts, the demo).
- **The demo**, and why it must be removed before real agencies go live on the same database.
- **Known limits,** gathered from every module's report and grouped by who they affect.
- **Next steps:** the renewal pipeline first, then COI, plan allowances and invoicing, and AI.
- **For a developer:** where the access rules, task service, clock, alerts, menus and tests live, and the rules to keep.

**Design decisions:**

- **One document for the client, not a copy of this plan.** The plan stays the module-by-module record; the handover points to it.
- **Limits gathered and grouped** by agencies, Desk team, reports, email, imports and older parts of the app, instead of listed per module.
- **Every claim checked against the code** before it went in: file names, settings, thresholds and what each screen can do.

**Issues:** checking the claims found two things the module reports didn't make plain:

- **A request can't be restricted to named people from the app.** The restriction is enforced, and subtasks inherit it, but nothing in the app sets it; only the database can. This is part of Q4 ("restrict certain agencies or tasks to specific employees"). Agencies can be restricted to named VAs on screen; requests can't. The handover said so in the Q4 row and in the limits, with an estimate of about 1 hour. **Since built:** see the follow-up below.
- **The R2 settings aren't in the current `.env`,** so documents can't be uploaded on this setup. The handover lists them as required.

**Not done or limited:**

- **Open items for the client:** D1 (allowances; a plan-level screen is still to build), the questions in Section 5, and a browser click-through before go-live.
- **The branch isn't merged into `main`.** That is step 1 of going live.

**Verified:** every file path, setting name, threshold (2 and 4 business hours) and test count in the handover was checked against the code and the last regression: 46 suites, 3,795 checks, all passing.

### Follow-up after Module 46 — restricting a request on screen, and the upload limit (owner approved)

**Built:**

- **Restricting a request to named people (Q4: "restrict certain agencies or tasks to specific employees").** In the request workspace, Account Managers and Operations Managers can now restrict a request, change who is named, or lift the restriction:
  - **who can be named:** active VAs that the agency has authorised for the request's pod, or the pod of one of its subtasks. Account Managers of the agency and Operations Managers always keep access, so they aren't listed;
  - **a reason is required** (up to 500 characters); at most 20 people;
  - **set on the request only.** Its subtasks follow it, so a subtask is never more open than its request;
  - **anyone holding the work who isn't named goes back to the queue,** on the request and its subtasks, with "Back to the queue: X no longer has access" in the history;
  - **allowed on a closed request** (a dispute can come after the work); nobody is released then;
  - **internal:** VAs see "Access restriction changed" without names or the reason; the agency sees nothing about it and is told "not found" by the new routes;
  - **logged:** a `RESTRICTED` history entry on the request and each subtask, and the audit entry `task.restricted` with who, to whom and who was released.

  New: `restrictTask` and `restrictionCandidates` (`lib/desk/tasks.ts`), the route `/api/desk/tasks/[id]/restriction` (GET who can be named, POST to restrict or lift), and the panel in the workspace. The demo now restricts its request through this service.
- **Upload limit 15 MB → 9 MB** in the older parts of the app: quote documents (`lib/storage/r2.ts`) and the AI document summary upload. Next.js refuses request bodies over 10 MB, so a 12 MB file used to fail with an unclear error; now the limit is checked and explained. Desk documents and imports were already 9 MB.

**Issues found and solved:**

- **Two earlier test runs had left records in the database** after being interrupted: a `m23test…` pod with 2 agencies and 12 people, and one `m45test…` person. They were removed by exact tag. The demo suite's removal check now deletes its outsider whatever happens, so a faulty removal can't leave it behind.
- **The permission suite counts the routes,** so it now expects 57 and attacks the restriction route from the other agency too.

**Verified:** `tsc --noEmit` exit 0 · **57 tests passed** (`script/verify-desk-restriction.ts`) · 7 of 7 deliberate faults caught (VA may restrict, subtasks not restricted, holders not released, anyone can be named, no reason needed, VAs see the names, the agency learns it exists) and the code restored · full regression: **47 suites, 3,852 checks, all passing** (handover Section 3 updated).

**Module 47 — Configurable positions and permissions (✅ complete, 24 Nov 2026)**

**Built:**

- **Positions as data** (`DeskPosition`, `DeskPositionHolder`). Each position has:
  - a department: the COO's office, Virtual Operations or Agency Operations;
  - an **agency reach**: all agencies, supervised agencies, assigned agencies, or pod authorisation only;
  - a set of permissions, and the position it reports to.

  A person can hold several positions and gets everything they allow, which covers the client's "individuals occupying multiple positions".
- **The permission catalogue** (`lib/desk/permission-catalogue.ts`): 20 permissions in five groups (requests, agencies, oversight, documents, administration). They are stored as text, so the catalogue can grow without a migration. Unknown keys are ignored.
- **The client's seven positions** as defaults:
  - COO (replaces the Operations Manager), with every permission;
  - Director of Virtual Operations: operations, staff and pods; allowances read-only; no prices, sensitive documents, document grants or agency setup;
  - Pod Leader and VA;
  - Director of Agency Operations: agency setup, prices and utilization;
  - Senior Account Manager: supervised agencies; no plans or pricing;
  - Account Manager.

  Only the COO manages plans and pricing by default.
- **Migration from fixed roles:** `npm run db:seed:desk` creates the positions if missing, then gives every Desk staff member without a position the one for their role (Operations Manager → COO, Account Manager → Account Manager, Desk VA → VA). It only creates, so it never undoes a Super Admin's change. New invites start in their role's position.
- **The Positions page** (`/super-admin/desk/positions`), for the **Super Admin only**: the sidebar hides it from everyone else, the page sends them back, and the API refuses them. It covers:
  - creating positions;
  - changing their name, department, reach, reporting line, description and permissions;
  - switching them off;
  - giving positions to people and taking them away.

  Three routes under `/api/desk/admin/positions`.
- **`effectivePermissions`:** one person's permissions and reaches, the union of their active positions. The Super Admin has everything. Module 48 moves the access checks onto it.

**Design decisions:**

- **Managing positions is not a permission.** Only the Super Admin (the CEO, above positions) does it, so no one can give themselves more access. The COO is refused, and the refusal is logged.
- **A position or reporting line never opens agency data or sensitive documents by itself** (client: "reporting relationships should not automatically grant unrestricted access to sensitive documents or unauthorized agency data"). Reach decides which agencies. Financial and Personal documents need `documents.all_categories` or an individual grant. The page says so.
- **Who supervises whom, person by person, is separate** (Module 50). The reporting line between positions is the organisation chart.
- **Safeguards:**
  - an active person's only position can't be taken away, because they would lose The Desk; deactivate them instead;
  - a position can't be switched off while someone holds it or an active position reports to it;
  - reporting loops are refused;
  - only Desk staff can hold positions.
- **Every change is audited:**
  - created, with the full definition;
  - changed, with the old and new values, and permissions listed as removed and added;
  - holders added or removed.

**Not done or limited:**

- **On its own, this module changes no access.** Module 48 (below) moves the checks onto positions; the two go live together. The positions and indexes exist in the database (`db push`). **The defaults haven't been created on the live database yet**: that happens with `npm run db:seed:desk` when 47–48 are deployed.
- The Staff page still invites by role; the invitee then starts in that role's position.

**Verified:**

- `prisma validate`; `db push` created 2 collections and 4 indexes; `tsc --noEmit` exit 0.
- **74 tests passed** (`script/verify-desk-positions.ts`):
  - the catalogue and the client's defaults;
  - who may manage positions;
  - creating, changing and switching off, with every rule;
  - holders;
  - the union and its exclusions;
  - placement by role and on invite;
  - the routes, the screen and its gate.
- 9 of 9 deliberate faults caught, and the code restored:
  - the COO may manage positions;
  - an unknown permission is accepted;
  - reporting loops are allowed;
  - a person's last position can be removed;
  - switched-off positions still count;
  - a position can be switched off while held;
  - agency users may hold positions;
  - invites get no position;
  - changes aren't audited.
- Suites updated: navigation (80 passed: Desk setup has 8 pages for the Super Admin, 7 for the COO), permissions (123 passed, now 60 routes), staff (86 passed).

**Module 48 — Access checks on permissions (✅ complete, 25 Nov 2026)**

**Built:**

- **Positions now decide access.** A person's reach decides which agencies they see, and their permissions decide what they may do there, read afresh on every request, so a change applies at once:
  - all agencies: everything their permissions allow, across the Desk;
  - supervised or assigned agencies: the agencies they manage (supervised agencies come in Module 50; until then this means assigned);
  - pod authorisation: only agencies that authorised their pod or them by name;
  - several positions: the union, so an Account Manager who is also a Pod Leader sees both;
  - no active position: nothing. Staff who hold no position at all get their role's default, so nobody is locked out on deployment day.
- **Every Desk check moved from roles to permissions:** requests, accounts, messages, documents, the queue, workload, turnaround, usage, the audit log and each setup page. The sidebar, the pages and the API routes follow the same rules. Refusals are logged with what was needed.
- **Agency data and sensitive documents stay governed separately.** A position that reaches all agencies opens insured accounts only with `accounts.view`; otherwise its holder sees an account only through a request they may see. Financial and Personal documents need `documents.all_categories` or an individual grant. Restricted requests are seen only by the people named and those who may restrict.
- **Work follows access.** When a position is taken away or changed, open work its holder can no longer reach goes back to the queue, and the change says how many requests moved. Finished work stays theirs.

**Gaps found by review after the first full pass, all fixed:**

1. Anyone with agency setup could change an agency's plan or price. It now needs both `plans.manage` and `billing.prices` (only the COO by default), and prices and agreement notes are hidden without `billing.prices`.
2. Anyone who managed pods could authorise them for an agency. Authorising now needs `agencies.setup`; pod managers see it read-only.
3. The Director of Virtual Operations could deactivate the COO, the other Director or a fellow Director. Nobody now manages a person whose positions allow as much as their own, or anything theirs don't. The same rule decides whom they may invite.
4. The usage page showed the titles of restricted requests. They still count, without the title.
5. Agency pages (contacts, and where logins are kept) opened without `accounts.view`.
6. A bulk change revealed the reference number of a request the person couldn't see.
7. Work stayed with someone who had lost access to it.

**Issues found and solved:**

- **The Overview crashed** for anyone who reaches policies only through requests: the Director of Virtual Operations, and an Account Manager who is also a Pod Leader. The new checks found it. Prisma on MongoDB fails when two separate conditions on the same related record are combined (error 17124); `policyWhere` now takes the account condition and combines them itself.
- **The user-responses suite left one audit entry on the live database per run** (27 since 6 November, all of the audit log). They were matched to test sign-ins that no longer exist, saved and removed. The suite now removes its entry and checks that it did.

**Design decisions and their consequences:**

- **The Director of Virtual Operations can invite and manage VAs and Pod Leaders only,** which follows from the rule in gap 3.
- **The Senior Account Manager and the Director of Agency Operations see prices but can't change plans,** as the client asked.
- **Setup pages check on the server,** not only in the sidebar.

**Not done or limited:**

- **The default positions don't exist on the live database yet.** After deploying 47–48, run `npm run db:seed:desk`.
- Left for later modules: supervised agencies (50); a Pod Leader's workload view and pod-scoped assignment (51); alerts and escalation, which still go to the role "Operations Manager" (60).
- The sidebar still shows a person's role, not their position. An Account Manager who loses the position stays on the agency's assignment record until it is changed in agency setup.
- As in earlier modules, the screens were not seen in a browser.
- The handover describes the live system, so it is updated when 47–48 are deployed.

**Verified:**

- `tsc --noEmit` exit 0.
- **91 tests passed** (`script/verify-desk-position-access.ts`): each default position's agencies, requests, documents, pages and routes; several, switched-off and missing positions; who manages whom; plans and prices; returned work; and changes applying on the next request.
- **31 deliberate faults. The first run caught 29.** The two missed were workload counts that included restricted requests, and managing someone with fewer permissions but one the manager lacks. In both cases the code was right and the tests were too weak. Two checks were added, and both faults are now caught. All files were restored.
- Full regression: **49 suites, 4,021 checks, all passing.**
- The live database was checked afterwards: no test records left.

**Module 49 — Permission suite rebuilt for positions (✅ complete, 26 Nov 2026)**

**Built:**

- **`script/verify-desk-permissions.ts` now tests positions, not roles.** It holds test copies of the seven default positions with their reporting lines, plus a position for usage only and a switched-off one. The people tested are the earlier ones and eight new ones: both Directors, a Senior AM, a Pod Leader, an Account Manager who is also a Pod Leader, a clerk with the Operations Manager role but only `usage.view`, staff with no position, and staff whose only position is switched off.
- **The route matrix is read from the code.** What each setup and oversight handler needs is read from its source. Each person must get in exactly where their permissions allow, and be refused (403, logged) everywhere else: 444 calls.
- **New sections:** two positions at once (each agency by the position that reaches it); oversight only, reporting lines, no position. The page sweep and the documents table cover the new people.

**Gaps found by the new tests, all fixed:**

1. **An Account Manager who is also a Pod Leader** had their Account Manager permissions and document categories in agencies they reach only through the pod: they could restrict and reclassify requests, edit accounts, add policies, file requests, and see premiums, notes, assignments and Financial or Personal files there. Now each agency is governed by the position that reaches it (`scopeIn`): there, only the Pod Leader's permissions and categories apply. This follows the client's rule that pod membership doesn't grant access to every agency.
2. **A position with no request permission could read every request** in its reach (the usage-only position saw all requests). Reading requests now needs a request permission. Workload and turnaround counts still include them.
3. **Workload and usage refusals for lack of reach weren't logged.** These pages cover every agency; the refusal now happens in the guard, so it is logged like any other.

**Design decisions and their consequences:**

- **Workload and usage need a position that reaches every agency.** A Senior AM or a Pod Leader with the permission is refused until Modules 50 and 51 give them views of their own agencies and pods.
- **An individual Financial grant still applies through the pod,** as for any Pod Leader.

**Not done or limited:**

- Supervised agencies (50) and a Pod Leader's own workload view (51) are not tested here yet; they come with those modules.
- No database change, so deploying 49 needs no `db:push` or seed.

**Verified:**

- `tsc --noEmit` exit 0.
- **172 tests passed** (was 123).
- **14 deliberate faults** in the fixes. The first run caught 12. One missed fault was the request list showing Account Manager details on rows from agencies reached through the pod: a check was added and the fault is now caught. The other was equivalent (the workspace's actions are only built after the scope has already been narrowed), so no test can catch it. All files were restored.
- Full regression: **49 suites, 4,049 checks, all passing.**
- The live database was checked afterwards. Today's runs left nothing, but three bare agencies from an interrupted `verify-desk-insureds` run on 24 November (`m20test-1795544784102`) were found, with nothing tied to them; they were saved and removed. No test records are left.

**Module 50 — Reporting lines, cover and reassignment (✅ complete, 26 Nov 2026)**

**Built:**

- **Who reports to whom, person by person** (`DeskReportingLine`, one manager each). A Senior Account Manager now reaches the agencies of every Account Manager below them, directly or further down, and through them the accounts and requests. A reporting line widens reach only for a position whose reach is "supervised agencies"; an Account Manager gains nothing from someone reporting to them.
- **What a reporting line never gives:** Financial or Personal files, restricted requests, or any permission. Those still come only from the person's own positions and grants (client: reporting relationships "should not automatically grant unrestricted access to sensitive documents or unauthorized agency data"). A supervised position without document permissions was tested to see its team's requests but not their Financial files.
- **Cover for an absent Account Manager, for set dates** (`DeskCoverage`). While it runs, the person covering reaches the absent AM's agencies, works them with their own permissions, and is sent what the absent AM is sent (new requests, alerts, messages). Covering a Senior AM gives their own agencies, never their team's. A cover can be arranged ahead, cancelled, or ended early. It ends by itself at its end date: the scheduled alert check closes it. One cover per person at a time, no cover by someone who is away then, at most 180 days (longer is a reassignment), and the note is screened for passwords.
- **Moving agencies between Account Managers.** Open requests follow the new primary AM, as in agency setup.
- **"Authorised Account Manager" now means a position, not a role:** active, with a position that reaches assigned or supervised agencies. Agency setup offers and accepts the same people, so a Senior AM can be an agency's AM and someone with the old role but no such position can't.
- **Who may do it: the new permission `team.manage`** ("Cover and reassign Account Managers"). By default it goes to the COO, the Director of Agency Operations and the Senior AM.
  - Those who reach every agency: any Account Manager, and who reports to whom.
  - A Senior AM: themselves and the people below them. They can't change reporting lines, which would widen their own reach.
- **A permission added to the catalogue reaches the live positions once.** `npm run db:seed:desk` gives `team.manage` to the three default positions and records that it did, so if the Super Admin later takes it away, the next seed doesn't give it back.
- **New page: Desk Operations → Account Managers** (`/desk-ops/account-managers`): people and who they report to, cover (current and upcoming), and agencies with their primary and backup AM. In the sidebar only for `team.manage`.
- **Work follows access, as in Module 48.** When a reporting line is removed, a cover ends (early or on its date) or an agency is moved, open work someone can no longer reach goes back to the queue, recorded on each request. Every change is in the audit log (`staff.reporting_line_changed`, `coverage.arranged`, `coverage.ended`, `agency.am_reassigned`), and every refusal too.

**Design decisions and their consequences:**

- **Someone deactivated still counts below their supervisor,** so the Senior AM keeps their agencies in reach and can move them. Someone whose position no longer manages agencies does not.
- **The cover's dates are a start and an end, set by whoever arranges it.** This answers "AM coverage dates" with a default; the client's answer may change it (for example, open-ended cover, or the backup AM covering automatically).
- **A Senior AM's turnaround report now covers their team's agencies** (it was already scoped by reach). Workload and usage still need a position that reaches every agency; a team view is part of the dashboards (Module 52).

**Not done or limited:**

- When an AM's own position changes, open work their Senior AM held in that AM's agencies isn't checked (it is when the reporting line changes). The Senior AM can still be seen holding it on the Workload page.
- The Senior AM's sign-off on completed work is still open with the client (Section 11).
- As in earlier Phase 7 modules, the new page was not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. `prisma db push` added 2 collections and 4 indexes (nothing changed or removed).
- **100 tests passed** (`script/verify-desk-supervision.ts`): who sets reporting lines and loops; a Senior AM's reach, further down, deactivated and non-managing people; what a line never opens; cover rules, what it gives, notifications, ending early and by date; moving agencies in and out of reach; agency setup by position; the page, sidebar and routes; the one-time permission grant; and nothing left behind, audit entries included.
- **Fault check: 28 of 28 faults caught** on the first run, each put into the code one at a time and the code restored after: reach (supervised, assigned, depth, deactivated and non-managing people), cover (its dates, ending, overlap, who may cover), who may act and on whom, loops, work going back to the queue in all four cases, moving agencies, the cover being told, the scheduled check (and test runs leaving real covers alone), agency setup by position, the one-time permission grant, and the sidebar.
- Full regression: `tsc` and 50 suites, **4,170 checks, 0 failed**. Two expectations were updated on the way: the permission suite now finds 65 Desk routes (the 5 new ones, each checked for its guard), and one alert check failed once because the live server's own 15-minute check wrote its run record while the suite ran; it passed on re-run.
- The live database was checked afterwards: no test records left.

**Module 51 — Virtual Operations tools (✅ complete, 26 Nov 2026)**

**Built:**

- **Who leads a pod is now a setting** (it existed only as a label before). On **Desk setup → Pods**, the COO and the Director of Virtual Operations (`pods.manage`) mark a member as Pod Leader, or not. A pod can have several leaders, so one can cover for another. Only a member whose position hands out work in a pod can be marked (by default, the Pod Leader position), and not in a switched-off pod. Every change is in the audit log (`pod.lead_changed`).
- **A Pod Leader assigns, reassigns, escalates and moves work only in the pods they lead.** In a pod they're merely a member of, they work like any VA: they pick work up and let it go. Someone with the Pod Leader position who leads no pod is, in practice, a VA. The rule is one check in the access layer (`scopeIn` now takes the request's pod), used by the task service, the request page, the queue, the list of who can take a request, and file removal, so the screens offer only what the server allows. A Pod Leader moves work only between pods they lead. Every refusal is logged.
- **An Account Manager who also leads a pod** keeps their own agencies as before. In other agencies, they hand out work only in the pods they lead.
- **The Workload page for Pod Leaders:** the open work of the pods they lead, in every agency that authorises those pods, with the pods' people. The same reassigning, escalating and moving several at once, kept inside those pods. The alert-check status stays with those who reach every agency. In the sidebar for a Pod Leader who leads a pod.
- **The Director of Virtual Operations names VAs within authorised agencies.** For a pod an agency already authorises, they choose whether every VA in the pod works for it or only named VAs. Authorising a pod for an agency, or taking it away, stays with agency setup (`agencies.setup`, the Director of Agency Operations and the COO). The refusal is logged. Work held by a VA no longer named goes back to the queue, as before.
- **Already there from earlier modules:** creating, renaming and switching off pods and changing their members (`pods.manage`, Module 17), and inviting and managing VAs and Pod Leaders (`staff.manage`, Module 48).

**Design decisions and their consequences:**

- **Leading decides what a Pod Leader may do, not what they see.** A Pod Leader sees the same work in every pod they belong to. Leading adds handing it out.
- **Leading is per pod, not a position.** The position says what a Pod Leader may do; being marked in a pod says where. Production has no Pod Leaders yet, so nobody loses anything. When one is appointed, the Director gives them the position and marks them in their pod.
- **Stopping leading takes nothing away** that they hold or can see. They stay a member, and work they handed out stays where it is.

**Not done or limited:**

- Alerts and escalation still go to the role "Operations Manager", not to the Pod Leader (Module 60).
- The Pod Leader's dashboard with productivity, QA and capacity is part of the dashboards (Module 52).
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. No database change.
- **94 tests passed** (`script/verify-desk-pod-leads.ts`): who may mark a leader and who may be one; what a Pod Leader may do in a pod they lead and in one they don't (assigning, escalating, moving, who can take it, the request page, files, the queue); an AM who also leads; the workload of their pods (counts, people, list, changes); the Director naming VAs but not authorising pods; the sidebar, the routes and the audit log; and nothing left behind.
- Earlier suites updated where they expected the old behaviour: a Pod Leader now leads their pod in the fixtures, has a Workload page, and the queue decides per row who may assign.
- **37 deliberate faults**, each put into the code one at a time and the code restored after. The first run caught 31. Four of the missed faults showed real gaps: narrowing a scope twice must not give back what a pod they don't lead took away; an Account Manager who also leads acts on the Workload page, and in the sidebar, with the Pod Leader's permissions, not their wider own; and the Workload page's refusal of someone marked as leader without the position must be logged. A check was added for each, and all four are now caught. The other two are equivalent: the request page's actions and its files' remove button are worked out after the request page has already narrowed the scope to the request's pod, so no test can catch them. All files were restored.
- Full regression: `tsc` and 51 suites, **4,262 checks, 0 failed** (with the new suite at 91, before the 3 checks added after the fault check; 4,265 with them). The first run was interrupted when a session ended during the task-api suite; it left 3 empty test agencies on the live database, which were backed up and removed, and the 13 remaining suites were then run separately.
- The live database was checked afterwards: no test records left.

**Module 52 — Dashboards (✅ complete, 27 Nov 2026)**

**Built:**

- **A Dashboards page** (`/desk-ops/dashboards`, in the sidebar) with the two department dashboards. Each has its own permission, so the Super Admin can give or take it away on the Positions page: **Virtual Operations dashboard** (`dashboard.virtual_ops`) and **Agency Operations dashboard** (`dashboard.agency_ops`). The COO holds both and sees both on one page.
- **Virtual Operations**, per pod and per person: open work (unassigned, overdue, waiting, escalated), the requests completed in the period, their typical time and how many met their target, QA (in review now; passed or sent back for correction in the period), and capacity (the people in each pod, open work per person, who has none, the busiest). The Director of Virtual Operations sees every pod, and the agencies' allowances and this month's use, read-only. A Pod Leader sees the pods they lead.
- **Agency Operations**, per agency and per Account Manager: open work, overdue, escalated, waiting on the agency, in QA review, completed and on target, and this month's use against the allowances; and what awaits a decision (QA sign-off, escalations, completed work awaiting a billing decision). The Director of Agency Operations sees every agency with The Desk on; a Senior AM, their own agencies and their team's (Module 50).
- The period is 7, 30, 90 or 365 days, as on Turnaround.
- The new permissions are given once to the existing positions by `db:seed:desk`: Virtual Operations to the COO, the Director of Virtual Operations and the Pod Leader; Agency Operations to the COO, the Director of Agency Operations and the Senior AM. Anyone else asking is refused, and the refusal is logged.

**Design decisions and their consequences:**

- **Counted as on the other pages, so the figures agree:** open work as on Workload (requests and subtasks, wherever they are held, so a VA's work for a switched-off agency still counts on their plate); completed work and targets as on Turnaround (requests only, in business time less waiting, against the original target); use as on Usage (this month).
- **Never prices or contract amounts,** even for someone who may see them elsewhere. Those stay on the Usage page. No request titles or text either: counts only.
- **A Pod Leader's figures include every request in the pods they lead, closed ones included,** so their pods' completed work and QA are counted. Counts only: a closed request someone else held still doesn't open for them, and requests restricted to others stay out of their figures.
- **QA is counted for the person holding the request now.** An Account Manager's figures are those of the agencies they are the primary Account Manager for.

**Not done or limited:**

- **Approvals:** the dashboard shows what exists now (QA sign-off, escalations, work awaiting a billing decision). The approval of overage charges comes with Module 58 and will be added to this dashboard then.
- **No capacity or workload alerts:** their thresholds are among the questions still open with the client. The dashboard shows the figures.
- Productivity is the number of requests completed. There is no time tracking.
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. No database change (the new permissions are added by `db:seed:desk`).
- **62 tests passed** (`script/verify-desk-dashboards.ts`): who sees which dashboard, and who sees none (refused and logged), including a Pod Leader whose position loses the permission and an Account Manager who leads a pod; the figures for a pod, a person, an agency and an Account Manager (open work, completed work and targets in the period, QA, capacity, use); a Pod Leader's pods and a Senior AM's agencies only; no prices (an agency on a priced plan shows only the plan's name) and no request text; totals that are those of the agencies shown, with nothing from a switched-off agency; the period, the sidebar and the route; and nothing left behind.
- Earlier suites updated: the permission suite now finds 66 Desk routes, and the dashboards are among the routes open to Pod Leaders.
- **Fault check:** 34 deliberate faults put into the code one at a time; the suite caught 31. The first run missed 7, and 4 checks were added for them. The other 3 change nothing the dashboard can show: the Pod Leader's scope already holds only the pods they lead; the usage figures are already limited to the agencies listed; and a Pod Leader's own permissions already let them through the route, which then narrows them to the pods they lead.
- Full regression: `tsc` and 52 suites, **4,327 checks, 0 failed**. The first run was interrupted when a session ended during the workload suite. It left that suite's tagged records on the live database (2 agencies, 8 people, 5 pods, 6 requests and an account), which were backed up and removed, and the 4 remaining suites were then run separately. Twice the alerts suite's check that the real alerts run record is untouched failed, because the live server's own alerts run updated that record while the suite was running. Re-run while the server was quiet, it passed 75 of 75.
- The first run of the new suite stopped on a mistake in its own test data and could not remove its records (a subtask has to go before its request). They were found on the live database (3 agencies, 12 people, 2 pods, 7 positions and 12 requests, all tagged), backed up and removed, and the suite's cleanup was fixed. The live database was checked afterwards: no test records left.

**Module 53 — Account and request classification (✅ complete, 28 Nov 2026)**

**Built:**

- **Three classifications:** Small Commercial, Middle-Market and Complex / Custom. One is set on the account, and its requests take it. A single request can have its own, for example a simple certificate for a middle-market account. A subtask always takes its request's.
- **Who does what** (client, 24 November): the Account Manager **sets** a classification where none is set yet. The Senior AM, the Director of Agency Operations and the COO **override** one already set, and an override needs a reason. VAs, Pod Leaders and Account Managers **flag** a request or its account for reclassification, with a suggested classification and a reason. A flag changes nothing by itself.
- **Three new permissions**, so the Super Admin can give or remove each on the Positions page: **Classify accounts** (`classification.set`), **Override classifications** (`classification.override`) and **Flag for reclassification** (`classification.flag`). `db:seed:desk` gives them to the existing positions once.
- **On the account page** (Desk staff only): the classification, who set it and when, a way to set or change it, the open flags asking for a change (with links to their requests) and the history of changes with their reasons.
- **On the request page:** the request's classification, whether it is the account's or the request's own, the open flag, and the buttons this person may use: change for this request, flag, or dismiss the flag.
- **Flags are settled** when the classification they ask about changes (the account's, or the request's own) or when someone who could make the change dismisses the flag, optionally with a note. Each step is a line in the request's internal history. One open flag per request.
- **Agency Operations dashboard:** "Awaiting a decision" now counts the requests flagged for reclassification.

**Design decisions and their consequences:**

- **"Override" means changing a classification already set.** So an Account Manager can't correct their own choice once it is saved. They flag it, and their Senior AM changes it. If the client prefers that Account Managers change their own, the Super Admin gives the Account Manager position the override permission.
- **A request's own classification goes through its reclassification** (Module 32): a reason is always required, it is kept in the request's internal history, the change is audited, and a closed request has to be reopened first. VAs see that a request was reclassified and why, not the details.
- **Internal throughout.** Agency users never see a classification, a flag or their history. The account's classification is stored apart from the account record, so it can't travel with the account to an agency screen by mistake.
- **Reasons are kept with the change**, in the account's history or the request's internal history. The audit log records the facts (from, to, who, whether it was an override) but not the reason, as for other reclassifications.
- **Every position may flag.** Someone may manage staff only if they hold every permission that person holds (Module 47). With the flag on VAs alone, the Director of Virtual Operations could no longer manage VAs. A flag changes nothing, so giving it to every position costs nothing.

**Not done or limited:**

- **Prices and credits don't use the classification yet.** Modules 55 (overage prices) and 56 (remarketing credits) will use it, and Module 55 will also record which classification applied when the work was completed.
- **No notification when a request is flagged.** The flag shows on the request, on the account page and in the dashboard count. Notifications come with Module 61.
- **No suggestion from the account's policies, locations or markets.** The client said the classification rests on judgment, not premium alone, so people set it.
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** three new collections (the account's classification, its history and the flags), a classification on requests, and two new history entries. `db:push` adds them.
- **67 tests passed** (`script/verify-desk-classification.ts`): who may set, override and flag, and the defaults; the account set, overridden (reason required), its history, a stale page refused, refusals logged, another agency out of reach; a request's own classification, back to the account's, subtasks and closed requests refused, the internal history; flags raised, one at a time, settled by a change or dismissed by someone who may make the change, and counted on the dashboard; agency users see none of it; reasons not in the audit log; the routes; and nothing left behind.
- Earlier suites updated: the permission suite now finds 68 Desk routes; a VA's default position now also flags; the account page's import check allows the new panel.
- **Fault check:** 40 deliberate faults put into the code one at a time; the suite caught all 40. The first run missed 5, so checks were added: someone without the flag permission is refused; a request can't go back to an account it hasn't got; an unknown class on a request is refused; a subtask can't be flagged; and the dashboard counts only its own agencies' flags. Two of those checks had been refused for another reason, which hid the fault.
- Full regression: `tsc` and 53 suites, **4,373 checks**. One check failed in the run: the alerts suite's check that the real alerts run record is untouched, because the live server's own alerts run updated it meanwhile, as in Module 52. Re-run straight after the server's run, it passed 75 of 75. The live database was checked afterwards: no test records left. (The 52 earlier suites ran 4,306 checks, the same suite by suite as Module 52's run; the 4,327 given for Module 52 above was 21 too many.)

**Module 54 — Plan admin screen (✅ complete, 28 Nov 2026)**

**Built:**

- **A Plans page in Desk setup** (`/super-admin/desk/plans`). For each plan: its name, monthly price (or "from" price, for plans priced per agency, such as Complete), managed accounts included, monthly allowances for COIs, endorsements, renewals, new business and general service (a number, unlimited or not set), remarketing credits a month and the maximum credit balance, the one-time implementation fee, its order, and whether it is still offered. It also shows how many agencies are on each plan.
- **New plans**, for example a custom plan agreed with one agency. A plan's code is fixed once created. A plan is never deleted; one no longer offered stays with the agencies already on it.
- **An agency's own credits and fee**, in its Desk setup, beside its own price and allowances: credits a month, maximum balance and the agreed implementation fee (0 = waived). Left empty, the plan's apply.
- **The client's figures** go in once through `db:seed:desk`: Core 100 managed accounts, 30 COIs, 15 endorsements, 10 renewals, 1 credit a month (maximum 3); Growth 250, 75, 30, 25, 3 (9); Complete 500, 150, 60, 50, 6 (18); a $1,000 implementation fee on each. The prices ($1,500, $2,500, from $4,000) were already in. Only a plan still as first created is filled in, and the step is recorded so it never runs again: a later change on the Plans page is never undone. On the live database the three plans are still as first created.
- **Waiting work is classified** when a plan gets an allowance: completed work of an agency on that plan that was waiting for one is classified for billing in the month it was completed (as Module 13 does for an agency's own allowances).

**Design decisions and their consequences:**

- **Who changes plans** (client, 24 November: "contract fields editable only by CEO / authorised administrators"): positions with both **Plans and pricing** and **Prices and contract amounts**, by default the COO, with the Super Admin above positions. The Director of Agency Operations sees the Plans page read-only, with prices. The Super Admin can give the Director of Agency Operations the plans permission on the Positions page, as the client said they adjust allowances and caps "within their authority". Refusals are logged.
- **Remarketing is counted in credits, not units:** 1 credit for small commercial, generally 3 for middle-market. So neither a plan nor an agency gets a remarketing unit allowance any more, and the field is gone from both screens. The credit ledger (issue, 90-day expiry, reserve, use) is Module 56; until then completed remarketing work waits unclassified, as it does today.
- **The audit log names the fields that changed, never the amounts,** so someone who may read the audit log but not see prices learns nothing from it.
- **The maximum balance can't be below the monthly credits,** on a plan or for an agency, counting the plan's value where the agency has none.

**Not done or limited:**

- **New business and general service have no allowance yet.** The client gave overage prices for new-business submissions but no monthly allowance, and none for general service (AMS entry, ACORD, documents). A guess would misclassify real work, so that work waits unclassified until someone sets them on the Plans page. Asked of the client.
- **Overage prices** are Module 55; **the credit ledger** is Module 56. This module stores the credits and caps they will use.
- **The implementation fee is recorded, not charged:** invoicing stays out of scope (Q6).
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** five new fields (on the plan: credits, maximum balance, implementation fee; on the agency's plan: the same three as its own). `db:push` adds nothing that existing records need: missing fields read as not set.
- **64 tests passed** (`script/verify-desk-plans.ts`): who sees plans and prices and who changes them, refusals logged; creating a plan with every field checked (code, name, amounts, counts, remarketing refused, a service twice, a maximum below the credits); changing one (only what is sent, a stale page refused, the same values change nothing, the code fixed, figures cleared); the audit log without amounts; an agency's own credits, cap and fee, hidden without prices, refused for the Director of Agency Operations; waiting work classified once the plan has an allowance; a plan no longer offered kept by its agencies; the client's figures, entered once into untouched plans only; the navigation, the screen's imports and the routes; and nothing left behind. The real plans were read, never changed.
- Earlier suites updated: the permission suite now finds 70 Desk routes; Desk setup lists one more page.
- **Fault check:** 46 deliberate faults put into the code one at a time; the suite caught 45. The first run missed 6, and checks were added for 5 of them: a plan's fee hidden without prices; remarketing refused with its own message; an agency's maximum balance checked against the plan's credits; a change to an agency's credits alone; and the plans' fees hidden in agency setup. Three of those checks had been passing without testing anything, because the real plans have no fee yet or the test plan's fee had been cleared. The one fault still not caught removes the check for a duplicate plan code; the database refuses the duplicate anyway, with the same answer.
- Full regression: 54 suites, 4,437 checks, all passing, and `tsc` exit 0. The billing suite first failed its cleanup check: a test plan with a one-letter code, left by the fault check (a broken code check let it through, and the plans suite only removed plans by their code), made 4 plans where 3 were expected. That plan was backed up and deleted, the plans suite now also removes its plans by name, and the billing suite then passed 33 of 33.

**Module 55 — Overage price list (✅ complete, 28 Nov 2026)**

**Built:**

- **An overage price list** on the Plans page (Desk setup → Plans, below the plans). Each line prices one or more request types with two amounts, either **standard / complex** (from the request's complexity) or **small commercial / middle-market** (from its classification, Module 53). Either amount can be a **"from"** price, the least it costs. Each line also has a **rush surcharge** (50 % by default) and optionally **a plan's own amounts**, such as Complete's lower remarketing prices. New lines can be added, for example for loss runs. A line is never deleted, only switched off.
- **The client's prices** go in once through `db:seed:desk`, while the list is empty: COI $7 / $15 and endorsement $15 / $30 (standard / complex); renewal $75 / from $175, remarketing $175 / $450 (Complete $150 / $400), new-business submission $100 / $250 and full quote management $250 / $600 (small commercial / middle-market). The step is recorded so it never runs again, and a later change on the Plans page is never undone.
- **The charge is recorded when overage work is completed:** the line that priced it, the amount per unit (rush included) and the total for its units, and how it was priced:
  - a list price;
  - a "from" price, to be reviewed when the charge is approved;
  - **Complex / Custom**, priced individually with no list amount;
  - **no price**, when no line covers the type or the classification needed isn't set.
- **The classification at completion is kept** on every completed request (as Module 53 promised), whether or not it is charged. Work classified later, once the agency has an allowance, is priced with the classification recorded at completion.
- **Rush:** a new mark on the request, separate from priority, set by staff in the request's review ("Rush, at the agency's request") with a reason, like the other review changes. The agency sees on its request that it is handled as rush.
- **Where the charge shows:** the request's billing card (how it was priced and rush for those who review billing, the amount only with **Prices and contract amounts**), and the Usage page's month for one agency (each overage's charge, the month's total, and how many are still to be priced).

**Design decisions and their consequences:**

- **Rush is its own mark, not Urgent priority** (decided 28 November). A routing rule's default priority, or staff raising priority for their own reasons, never adds a surcharge. Letting the agency ask for rush when it sends a request, with its consent to the charge, belongs with Module 57 (agency authorisation).
- **A charge keeps the price it was recorded with.** A later price change applies to work completed from then on. A request reopened and completed again is priced again, once.
- **Never charged:** included and non-billable work; subtasks, QA reviews and follow-ups (non-billable from creation, as before); and corrections of our own work. A correction happens on the same request (a QA return or a reopening), so the request is still charged once. If an agency sends a new request to correct our mistake, staff mark it non-billable in its review.
- **Complex / Custom work gets no list price, whatever the line says.** Its price is agreed case by case and set when the charge is approved (Module 58).
- **One line per request type** among the lines in use, so a charge never depends on the order of the list. QA reviews can't be priced.
- **Who sees and changes prices:** seen with **Prices and contract amounts**; changed only by those who may change plans (the COO, with the Super Admin above positions). The history and audit log record how a charge was priced and which fields of a price changed, never an amount.

**Not done or limited:**

- **Two of the client's price lines rest on assumptions,** to be confirmed: that the two amounts for new-business submissions and full quote management are small commercial / middle-market (the client didn't label them), and which request types they cover (new business and submissions; proposal preparation). Both can be changed on the Plans page.
- **Remarketing isn't charged yet:** it is counted in credits, so it has no allowance and its completed work waits unclassified until the credit ledger (Module 56) decides when it is an overage.
- **Loss runs and general service** (ACORD forms, AMS entry, policy updates, documents, other) have no price from the client, so their overages are recorded without a price. Loss runs count toward the renewal allowance but are not priced as renewals.
- **Charges are recorded, not approved or invoiced:** approving, adjusting and waiving is Module 58; invoicing stays out of scope (Q6).
- **The agency can't ask for rush itself yet** (Module 57).
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** two new collections (the price list and a plan's own prices), and on requests the rush mark, the classification at completion and the charge. `db:push` adds them. Requests from before read as not rush, with no charge.
- **87 tests passed** (`script/verify-desk-prices.ts`): pricing by complexity and by classification, a plan's own prices, rush, units, "from" prices, Complex / Custom and no price; the client's prices; who sees and changes prices, refusals logged; creating a line with every field checked, one line per type, QA reviews refused; changing one (only what is sent, a stale page refused, the same values change nothing, the code fixed); the audit log without amounts; charges at completion (included, non-billable, subtasks and corrections never charged), kept when prices change, cleared when reopened and priced again once, and late classification priced with the classification recorded; rush in the review; who sees the charge and its amount, the agency seeing neither; the usage month's total; the client's prices entered once; the screen and the routes; and nothing left behind. The live price list was empty before and after; the temporary lines used only request types the client's list doesn't price.
- Earlier suites updated: the permission suite now finds 72 Desk routes.
- **Fault check:** 63 deliberate faults put into the code one at a time; the suite caught all 63. The first run missed 5, so checks were added: rush sent together with a classification still needs "Reclassify and review billing"; a plan listed twice is refused with its own message; a line not in use doesn't stop a line in use from pricing its types; the change's audit entry holds only the code and the fields changed; and the client's prices aren't entered again once recorded, even into an empty list. Four of those checks had been refused for another reason, which hid the fault. All files were restored.
- **A fault reached the live database:** one fault made the seed ignore a list that already had lines, and the suite's check for that ran against the real price list, so the client's six prices and Complete's remarketing price were entered into it. Nothing used them: no request was charged and no marker was written. They were backed up and deleted by id, and that check now runs against a stand-in database, as the empty-list checks already did, so no fault can enter prices into the real list.
- **A network drop** interrupted one rerun of the suite, which left its temporary records behind. They were backed up and deleted, all from that one run, and the suite then passed again.
- Full regression: 55 suites, 4,524 checks, all passing, and `tsc` exit 0. The live database had no temporary records afterwards.

**Module 56 — Remarketing credit ledger (✅ complete, 1 Dec 2026)**

**Built:**

- **Credits issued each month** to every agency on a plan: the plan's monthly credits, or the agency's own (Module 54), topped up only to the maximum balance. Each month's credits are issued from the 1st in the Desk time zone and **expire 90 days later**. A month is issued once, however often the issue runs, and a missed month is caught up in order, with the expiries that fell before it.
- **The balance counts every credit not yet used or expired, reserved ones included,** so starting work never makes room for more credits.
- **A remarketing request takes 1 credit for small commercial and 3 for middle-market,** per unit, from its classification (Module 53). Someone with **Reclassify and review billing** can set a different number on a request, from 1 to 50, with a reason (the client said middle-market is "generally" 3); clearing it goes back to the classification. Complex / Custom takes none: it is priced individually.
- **Reserved when work begins** (when the request first goes In Progress), oldest credits first, all or none. **Used on completion**, when the work is included in the plan with no charge. **Given back on cancellation**, or when the request is made non-billable; credits whose 90 days have passed meanwhile expire instead of coming back. **Reserved again** when completed work is reopened.
- **Not enough credits when work begins:** nothing is reserved and the work goes ahead; at completion it is an overage at the remarketing price (Module 55), unless credits are available by then. A request never mixes credits and a charge.
- **Changes while in progress** (a new classification or number of credits) are settled at completion: what was reserved is given back and the right number taken, or it becomes an overage.
- **No classification at completion:** the work waits to be classified, as billing does elsewhere. The scheduled run settles it once the account or request is classified.
- **Adjustments:** a new permission, **Adjust remarketing credits**, given by default to the COO and the Director of Agency Operations (added once by `db:seed:desk`). They add credits (a new lot, 90 days) or remove available ones, oldest first, from 1 to 100 at a time, with a reason kept in the agency's credit history. An adjustment may take the balance above the maximum, and says so; monthly credits then add nothing until it is below. Refusals and adjustments are logged; the audit entry records the credits, not the reason.
- **Every movement is recorded:** issued, added, removed, reserved, released, used, reserved again (reopened) and expired, with the request and the person where there is one.
- **Where it shows:** the agency's line on the Usage page (anyone with **Allowances and utilization**): the balance, the maximum and monthly credits, totals since the start (issued, available, reserved, used, expired, adjusted), each month's credits with what was held back at the maximum, and the latest 50 movements, with the adjustment form for those who may adjust. Each completed remarketing request shows the credits it used, and the Usage overview shows remarketing as counted in credits rather than as missing an allowance. The request's billing card shows the credits a remarketing request takes and holds, with the number in its review.
- **The scheduled run** catches up every agency's credits and settles completed work waiting for them. It runs straight after the alert check, wherever that runs: the in-app timer (every `DESK_ALERT_CHECK_MINUTES`, 15 on the live site), the cron route and `script/desk-alert-check.ts`. A failure in one never stops the other. Credits are also caught up whenever an agency's credits are read or moved.

**Design decisions and their consequences:**

- **Not enough credits: the work goes ahead as an overage** (decided 1 December). Requiring approval before billable work begins is Module 57.
- **The number of credits by classification, changeable per request** (decided 1 December).
- **Reserved credits count toward the maximum** (decided 1 December).
- **A new ledger starts with its first month:** months before the module went live, or before the agency's plan started, are not issued after the fact.
- **Released after their 90 days, credits expire** rather than coming back, so a long-running request never extends a credit's life.
- **Remarketing completed before this module** waited unclassified; the scheduled run now settles it from the credits available, or as an overage.
- **Credits are counts, not money,** so seeing them needs **Allowances and utilization** only, not prices.

**Not done or limited:**

- **"Released on cancellation unless billable work was performed and approved"** (client): approval is Module 58, so for now cancellation always gives the credits back.
- **The agency doesn't see its credits yet:** balance alerts for authorised agency users belong with notifications (Module 61).
- **Only remarketing is counted in credits;** a remarketing subtask or follow-up is non-billable, as before.
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** two new collections (credit lots and their movements) and three fields on requests. `db:push` adds them, with the unique key that issues a month once. Requests from before read as holding no credits.
- **88 tests passed** (`script/verify-desk-credits.ts`): how many credits a request takes; monthly issue, once a month, caught up in order, only to the maximum with reserved credits counted, the agency's own credits and maximum, none before the plan starts or when not set up, no months issued after the fact; 90-day expiry, dated when it fell; reserved when work begins, oldest first, all or none; used on completion, given back on cancellation, reserved again when reopened, kept across waiting; not enough credits, Complex / Custom, no classification and settling once classified; a number set on the request; non-billable work and subtasks never counted; no plan or credits not set up; adjustments with every field checked, removal oldest first, refusals and adjustments logged; who sees the credits; the Usage page, the request page, the route and the scheduled run; and nothing left behind.
- Earlier suites updated: the permission suite now finds 73 Desk routes, the usage suite expects the new field, and every suite whose temporary agencies are on a plan now also removes their credits.
- **Fault check: 68 of 70 deliberate faults caught.** The first pass missed six of 68; checks were added or extended for four of them (credits expiring mid-month dated when their 90 days ended, a unit allowance left alone when credit work is reopened, the review permission for a class change with a number of credits, and seeing credits without **Allowances and utilization**), two faults were added for the in-app timer and the one-off script, and all six were caught. The two left can't be seen by a test: a month is only tried again when two runs overlap, which the unique key from `db:push` also prevents, and the issue run always expires old credits before anything can be reserved.
- **An interrupted run** (the session ended during the affected suites) left two agencies and five users from the task-service suite's setup. They were backed up and deleted.
- Full regression: **56 suites, 4,612 checks, all passed**, `tsc` clean, and nothing left behind. An earlier full run was cut off when the session ended, leaving one permissions-suite run's agencies, users and requests; they were backed up and deleted by their tag, and the run was resumed from that suite.

**Module 57 — Agency overage authorisation (✅ complete, 2 Dec 2026)**

**Built:**

- **The agency's settings** (client: "authorise standard overages automatically, require approval before billable work begins, monthly and per-request spending limits, which agency users may authorise"): require approval or not; if so, whether standard overages are authorised automatically, up to a limit per request and a limit per month; and which of its users may authorise, besides its Owner / Admin users, who always can. On the agency's **Team** page for its Owner / Admin, and on the agency's Desk page for staff.
- **Who changes them:** the agency's Owner / Admin and Desk staff with **Agency Desk setup** (the Director of Agency Operations and the COO). Its Account Managers, and staff who see usage, see them read-only; the amounts authorised this month only with **Prices and contract amounts**. VAs and other agency users don't see them. Every field is checked, a change made meanwhile is refused rather than overwritten, and changes and refusals are logged.
- **When work is about to begin** (the first move to In Progress) on a request that would be an overage, and the agency requires approval:
  - **Would it be an overage?** Beyond the month's allowance, counting the work already under way in the same category (usage counts at completion); for remarketing, not enough credits; Complex / Custom is always priced individually. Never for non-billable work, subtasks, unlimited services or an agency without a plan or allowance.
  - **A standard overage** (a listed price) within the agency's limits is **authorised automatically**, if the agency chose that, and work begins.
  - **Otherwise the request waits on the agency:** its clock stops, as for any wait on the agency; the agency is told why on the request, without the amount; and those who may authorise are emailed. A "from" price, Complex / Custom work, a missing price, a rush surcharge taking it over the limit, or the month's limit reached are always asked.
  - **No classification, when the price depends on it:** starting is refused until the request or its account is classified, so an agency is never asked to authorise an unknown amount.
- **The answer:** on the request page, those who may authorise see the expected charge and authorise or decline, with an optional note shared on the request. **Authorising starts the work** (or sends it back to the queue if nobody holds it); **declining cancels the request.** Other agency users see that it is waiting, not the amount. An agency reply on the request isn't an answer: it keeps waiting.
- **While it waits,** staff can only cancel it, or start it again, which checks again: if approval was switched off, a limit raised or a new month's allowance began, it goes ahead.
- **Unanswered:** after **2 business days** the scheduled check tells the Account Manager, once, with a note on the internal history. It is never authorised by silence.
- **Where it shows:** the staff request page says whether it waits, was authorised (automatically or by whom) or declined, and the expected amount to those who see prices; the agency's request page shows the authorisation box; the settings show how many requests are waiting.

**Design decisions and their consequences:**

- **Owner / Admin users always authorise; the agency may name others** (decided 2 December, the client's open question).
- **Unanswered requests wait, and the Account Manager is told after 2 business days** (decided 2 December, the client's open question).
- **No approval needed until an agency turns it on** (decided 2 December): nothing changes for existing agencies on deploy.
- **The agency's Owner / Admin and Desk agency setup change the settings** (decided 2 December).
- **The limits apply to automatic authorisation:** an authoriser may authorise beyond them. What is authorised counts toward the month either way; a cancelled or declined request doesn't.
- **The expected charge is the price list's when it was asked;** the charge itself is recorded at completion (Module 55) and approved in Module 58.
- **Declining cancels the request;** the agency can send it again next month, when the allowance starts again.

**Not done or limited:**

- **In-app notifications** (Module 61): authorisers are emailed, and the request shows under "Needs your attention".
- **Two requests started at the same moment** could both be authorised automatically within a monthly limit that only one fits: the limit is checked when each begins, not locked.
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** one new collection (each agency's settings) and nine fields on requests. `db:push` adds them; requests from before read as needing no authorisation. No seed step.
- **85 tests passed** (`script/verify-desk-overage-auth.ts`): the form and its labels; the default; who sees and who changes the settings, every field, a stale change refused, logged; an overage judged with work under way counted, and never for no plan, unlimited, non-billable work or subtasks; held with the clock stopped, the agency told without the amount, logged; only cancelling or starting again while waiting, an agency reply not an answer; who may answer, authorising (back to the queue if nobody holds it), declining with the note, answered once; "from", Complex / Custom and no classification; automatic within the limits, over the per-request and monthly limits, the limit raised and approval switched off; remarketing by credits; chased once after 2 business days; who is emailed, without amounts; the screens and routes; and nothing left behind.
- Earlier suites updated: the permission suite now finds 75 Desk routes.
- **Fault check: 67 of 71 deliberate faults caught.** The first pass missed nine; checks were added for five (staff without setup, billing review or usage, and VAs, never see the settings; another agency's admin never authorises; a subtask marked billable is never asked; a cancelled authorisation no longer counts toward the month; the status-change email goes to those who may authorise), and all five were caught. The four left can't be seen by a test: a second answer and a second chase are also refused by the status change and by the one-time claim; an unlimited allowance never runs out; and a VA would need a billing permission and the agency's work to reach the settings.
- **Found while checking:** the live scheduled run (every 15 minutes) issued credits to two temporary test agencies while they had a plan, after the suite had removed their credits. They were backed up and deleted by id; the credit and authorisation suites now remove credits again once the plan is gone.
- Full regression: **57 suites, 4,718 checks, all passed**, `tsc` clean, and nothing left behind. (The Module 56 count of 4,612 left out the roles suite's 21 checks, whose result line has no failure count: it was 4,633.) A run was cut off when the session ended, leaving one accounts-suite run's agencies, users, pod and accounts; they were backed up and deleted by their tag, and the run was resumed from that suite.

**Module 58 — Internal charge approval (✅ complete, 3 Dec 2026)**

**Built:**

- **Every overage charge is pending until decided** (client: "usage counts when the service is completed; the charge stays pending until approved, then becomes eligible for invoicing"). Usage still counts at completion. A charge recorded before this module reads as pending.
- **The steps** (client: "VA flags; Pod Leader verifies; AM reviews and requests adjustments"):
  - a VA who worked a completed request **flags** it for a billing review, with a note (extra scope, complexity, rush). Work within the allowance can be flagged too;
  - the leader of the pod that did the work **verifies** the flag, from the Charges page, even on closed work they couldn't otherwise open. Not their own flag;
  - the Account Manager **reviews** it, with a note asking for an adjustment if needed;
  - each once, logged, and none required (decided 3 December).
- **Deciding** (client: "Senior AM approves standard overages and adjusts or waives up to $100 per agency per month; Director of Agency Operations up to $500; COO within delegated authority; CEO / authorised administrator for exceptions and contracted pricing"):
  - **Approve charges** (`charges.approve`: Senior AM, Director of Agency Operations, COO) approves a listed charge at its price, or less;
  - **Price non-standard charges** (`charges.price`: Director of Agency Operations, COO) also approves "from" prices, Complex / Custom and unpriced work by setting the amount (decided 3 December);
  - both need **Prices and contract amounts**, in the person's own agencies; **waiving** charges nothing and needs a reason; an adjustment needs a reason; a listed charge is never raised (contracted pricing stays with the CEO);
  - **the limit:** what is taken off the list (or "from") amount, by adjusting down or waiving, counts toward a **monthly limit per agency, everyone's together** (decided 3 December). Defaults: Senior AM $100, Director $500, COO $1,000 (decided 3 December); the Super Admin (the CEO) has none. Each position's limit is set by the Super Admin on the Positions screen; a person gets the highest of their positions'. Beyond it, the refusal says how much has been taken off and asks for someone with a higher limit;
  - decided once: two people deciding at the same moment can't both.
- **Where it shows:**
  - **Desk Operations → Charges:** to approve (oldest first), flagged, and the month's approved and waived charges, with the month's room on each agency;
  - **the request page:** a Charge review panel with the status, every step and note, and what the person may do;
  - **the Agency Operations dashboard:** charges to approve;
  - **Usage:** each overage's approval, and the month's approved total.
- **Amounts only with prices.** The Account Manager, VAs and Pod Leaders see the steps, never the amounts. The agency sees nothing of it. The audit log records each step without amounts or notes; the request keeps them.
- **Reopening a request undoes its decision and review**, and what was taken off stops counting; its next completion is pending again (the history says an approval was undone).

**Design decisions and their consequences:**

- **The limit counts the agency's month, everyone's together** (the client's open question). A Senior AM who has used the $100 can't take more off that agency's month, even if a Director took the rest.
- **The COO's limit is $1,000 a month per agency** (the client's open question), editable.
- **No step is required before approval** (decided 3 December): charges never wait on a flag or a review.
- **The Director and above price non-standard charges** (decided 3 December). Going below a "from" price counts toward the limit; setting a Complex / Custom amount takes nothing off.
- **The Director of Virtual Operations has no billing authority** by default (client).

**Not done or limited:**

- **Invoicing** stays out of scope (Q6): approved charges are marked eligible, nothing more.
- **No notification** when a charge waits or is flagged: the Charges page and the dashboard show them. In-app notifications are Module 61.
- **A decision can't be undone** except by reopening the request.
- **Credits on cancellation:** "released unless billable work was performed and approved" (Module 56) still always releases them.
- **Two approvers at the same moment** could together go a little over a monthly limit: each checks the month when they decide.
- As in earlier Phase 7 modules, the screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** one new collection (the review steps), nine fields on requests and one on positions. `db:push` adds them. **`db:seed:desk` gives the two permissions and the limits once** (see the deploy note in the handover).
- **92 tests passed** (`script/verify-desk-charge-approval.ts`): the labels and form; the permissions and the default limits given once; recorded as pending; flag, verify and review, who may and once each; the Charges page for each position; approving at the price, adjusting and waiving with reasons, the limit counted together, a position without one, the Super Admin without one; "from" and Complex / Custom priced by the Director; decided once, at the same moment too; reopening; nothing for the agency; Usage and the dashboard; the positions screen, the navigation, the screens and routes; subtasks, non-billable work, switched-off positions, restricted requests, a leader's own flag and another pod's leader; and nothing left behind.
- Earlier suites updated: the permission suite now finds 77 Desk routes; the navigation suite expects Charges for the Account Manager.
- **Also fixed: removing the demo** missed records added since it was written: the monthly credits the live credit job issues to the demo agencies, classifications, overage settings, charge steps, positions held and reporting lines. Resetting the demo on 3 December left 4 credit lots and 4 entries with no agency; they were backed up and deleted, and the demo suite now checks that removal takes the credits and charge steps (83 checks).
- **Fault check:** 66 deliberate faults, **64 caught**. 14 were missed at first; tests were added for 12 of them (subtasks, non-billable work, switched-off positions, the work and billing review permissions, a leader's own flag, another pod's leader, the flag note after verifying, the flagged tab, restricted requests, long notes) and for the dashboard's count. The 2 left can't be caught: an Account Manager's own agency is never pod work, so "pod work counts as managed" changes nothing; and the Account Manager's list stays bounded by what they can see.
- Full regression: **58 suites, 4,810 checks, all passing**, `tsc` clean.
- **Tests now run on a local test database** (MongoDB 8.0, the version Atlas runs, on the developer's machine), not the live one: a suite takes under a minute instead of about nine, and tests never write to production. The local database has the schema, both seeds and the live price list.

**Module 59 — Document categories (✅ complete, 4 Dec 2026)**

**Built:**

- **What kind of document a file is, separate from how sensitive it is** (client D3). The client's eleven categories are seeded: General, Policy, Financial, Personal, Quotes, Applications, Loss Runs, Certificates, Proposals, Underwriting, Agency Internal. Each says what goes in it and **suggests** a sensitivity.
- **Sensitivity stays the access control.** Whoever attaches a file chooses its category; its sensitivity is filled in from the category and can be changed. Who can open the file still depends on its sensitivity alone, so Financial and Personal stay closed to those without the permission, whatever the category. Staff can't attach a file at a sensitivity they couldn't open themselves, as before.
- **Every file needs a category** (no default). The three places files are attached (a new request, the agency's request page, the internal workspace) use one picker. An older form that sends only a sensitivity still works: the file goes under the category of the same name.
- **Existing documents are filed** by the Desk seed, from their sensitivity: General → General, Policy documents → Policy, Financial → Financial, Personal information → Personal. Their sensitivity doesn't change. Until the seed runs, a file shows its sensitivity's name.
- **Shown** on the request's file list (category, then the sensitivity when it differs), on the agency's request page and on the account page. The request's history and the audit log record the category.
- **Desk Admin → Document categories** (`documents.grant`, the COO by default; not the Director of Virtual Operations): rename, describe, reorder, change the suggested sensitivity, add (up to 40), switch off. A switched-off category isn't offered for new files; files in it keep it. At least one stays on. Renaming a category or changing its suggestion never changes a file already attached. Every change is audited, before and after.

**Design decisions and their consequences:**

- **The suggested sensitivities of the seven new categories are proposals:** Quotes, Applications, Loss Runs, Proposals and Underwriting suggest Policy documents; Certificates and Agency Internal suggest General. An administrator changes them on the screen. Applications and Underwriting often carry personal or financial details; the person attaching should raise the sensitivity when they do.
- **A category is never removed**, only switched off, so every file keeps a name.
- **The seed brings back one of the eleven only if it is missing,** never one that was switched off.

**Not done or limited:**

- **A file's category can't be changed after it is attached** (nor its sensitivity, as before). Remove and attach it again.
- **No filtering or searching by category** yet.
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** one new collection (the categories) and one field on documents. `db:push` adds them. **`db:seed:desk` creates the eleven and files the existing documents** (see the deploy note in the handover).
- **81 tests passed** (`script/verify-desk-document-categories.ts`, local test database only): the eleven and their suggestions; seeded once, a switched-off one staying off, a missing one brought back; filing old documents by sensitivity, and only once; what an upload needs (a category; the suggestion or a chosen sensitivity; an older form's sensitivity alone; refusals for no, an unknown or a switched-off category and an unknown sensitivity); a VA refused a financial category's suggestion; access by sensitivity alone; the category on the request, for the agency and on the account; the administration (who may, every check, names alike in case and spacing, no change writes nothing, rename and new suggestion leave files alone, switching off and on, the last one on, the limit of 40, the audit); the routes; the screens and the menu; and the categories put back as they were.
- Earlier suites updated: the permission suite finds 80 Desk routes and checks agency pages never show the new alert fields; navigation and access-by-position count the two new setup pages; the documents and workspace suites check the new picker.

**Module 60 — Configurable escalation ladder (✅ complete, 4 Dec 2026)**

**Built:**

- **Three ladders, each a list of steps** in business hours from a request's internal due time (client: "2 business hours before: assigned VA. Missed: VA and Pod Leader. 4 business hours over: Pod Leader and AM. 1 business day over: Director of Virtual Operations and AM. 2 business days over: Operations Manager. Separate rules for urgent requests and approaching expirations"):
  - **Standard**, as the client set it, with the COO as the Operations Manager;
  - **Urgent requests** (Urgent priority): the same people, sooner;
  - **Approaching expirations** (the request's policy expires within 30 days, or has expired): the Account Manager told 4 business hours before, escalated sooner.

  | Standard | Urgent (proposal) | Expiring (proposal) |
  |---|---|---|
  | 2 h before: VA | 1 h before: VA, Pod Leader | 4 h before: VA, AM |
  | Missed: VA, Pod Leader | Missed: VA, Pod Leader, AM | Missed: VA, Pod Leader, AM |
  | 4 h over: Pod Leader, AM — **escalates** | 1 h over: Pod Leader, AM — **escalates** | 2 h over: Pod Leader, AM — **escalates** |
  | 1 day over: Director of Virtual Operations, AM | 4 h over: Director of Virtual Operations, AM | 1 day over: Director of Virtual Operations, AM |
  | 2 days over: COO | 1 day over: COO | 2 days over: COO |

- **Who a step tells:** by relation to the request (the VA working it, its pod's leaders, its Account Manager, or the agency's when the request has none), or **by position** (everyone holding it, including staff with no position whose role's default it is). Only people who can open the request are told, and anyone covering for them (Module 50). When nobody a step names can be told, the COO and Operations Managers are, so no alert goes nowhere.
- **One step per ladder escalates** the request, as the fourth step did before; never over a manager's escalation, and only at or after the due time.
- **Each step is sent once per due date;** a new due date starts the ladder again. A check that finds a request several steps up (the schedule was off) sends the step it has reached and tells the people of the steps it passed too. Alerts sent before this module count: a request that had its "escalated" alert gets the 1-day step next, not the earlier ones again.
- **Desk Admin → Escalation ladder** (`settings.operations`: the COO and the Director of Virtual Operations): add, edit and remove steps on each ladder (up to 10, from 40 business hours before to 160 after), choose who each tells, and which escalates. An urgent or expiring ladder with no steps follows the standard one; the standard ladder keeps at least one. A switched-off position can stay on a step it is already on, not be added. Changes apply from the next check. Every change is audited, before and after.
- **The emails** say whether the request is urgent and whether its policy expires soon, and how far past its target it is, still without its title, details or due date. The request's history names the ladder (when not standard) and the step.

**Design decisions and their consequences:**

- **The urgent and expiring ladders, and the 30-day window, are proposals** to confirm. The standard ladder is the client's.
- **Urgent comes before expiring:** an urgent request whose policy expires soon is on the urgent ladder.
- **The ladders are seeded once.** After that they belong to the administrators: a removed step never comes back.
- **The VA is now emailed** (the client's ladder); before, only the Account Manager and the Operations Managers were.

**Not done or limited:**

- **On the first check after deploying,** requests already well past their due time climb to their step on the new ladder and **email the Director of Virtual Operations and the COO**: about the demo's overdue requests too, until it is removed.
- **No ladder per agency or per request type.**
- **Changing a step doesn't resend:** a request already past a step stays past it.
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** one new collection (the steps) and two fields on requests. `db:push` adds them. **`db:seed:desk` fills the three ladders once.**
- **54 tests passed** (`script/verify-desk-escalation-ladder.ts`, local test database only): the ladders as delivered; seeded once, a removed ladder staying empty, only empty ladders filled; an empty ladder following the standard one; who may change them; every check on a step; one escalating step per ladder, both changes audited; switched-off positions; removing steps and the standard ladder's last; the limit of 10; a change reaching the next check; the routes; the screens and the menu; and the ladders put back as they were.
- **The alerts suite was rewritten for the ladders: 105 tests passed** (`script/verify-desk-alerts.ts`): when each step is reached in business time and its edges; which steps a check sends; the step sent per due date and alerts from before this module; which ladder; who each step tells (the VA, the Pod Leader, the Account Manager or the agency's, the Director, the COO, the Operations Managers when nobody can open it); the urgent and expiring ladders end to end; escalation and a manager's kept; the history, audit and emails; a new due date; two checks at once, a stale read, a failed write, a failed send, switched off; the run record, manual escalation and the scheduler route.
- **Fault check** (both modules): 55 deliberate faults across the two modules, the check, the emails, the history and the screens, **all 55 caught**. One was missed at first: removing the check for two steps at the same time on a ladder still refused the duplicate (the database's unique key does too) but with "Someone else just changed this"; the test now checks the message.
- Full regression: **60 suites, 4,975 checks, all passing**, `tsc` clean, on the local test database.

**Module 61 — Notifications for Desk staff and agency users (✅ complete, 7 Dec 2026)**

**Built:**

- **Every notification is also in-app.** A new `DeskInboxItem` per person holds the same words as the email (what happened, which request, a link), never a title, details, note, message, file name or due date. A **bell** in the header of the agency Desk and Desk Operations shows the unread count (refreshed every minute and when the window regains focus) and the latest eight; **Notifications** in both menus lists them all, newest first, 30 at a time, with All / Unread and "Mark all as read". Opening one marks it read.
- **New events** (client: "Staff: assignments, reassignments, upcoming deadlines, overdue, escalations, QA and corrections, internal messages, agency responses, billing approval requests, workload and capacity alerts. Agency: request confirmations, status updates, requests for information, completions, upcoming renewals, documents for review, messages, approval requests, overage authorisation requests, allowance and credit balance alerts"):
  - **agency:** request received (to whoever sent it); request updates (work started or resumed, reopened into work, cancelled by the Desk team, a note shared with the agency); a document shared with the agency; remarketing credits expiring within 30 days (once per batch of credits, from the scheduled credit run);
  - **staff:** a request moved away from you (given to someone else or returned to the queue by someone else); ready for QA review (to the Account Manager); corrections requested (QA sent it back, to the VA); an internal note (to whoever has it and its Account Manager, not the author); an overage charge waiting for approval (to everyone whose position approves charges and who can open the request);
  - **both:** your access changed: a position given or taken, a position's permissions, reach or switch changed (to everyone holding it), sensitive-document access granted or removed, an agency role or book access changed.
- **The catalogue** (`lib/desk/notification-catalogue.ts`) describes every kind: its side (staff, agency or both), whether it is mandatory or financial, and its default channels.
- **Preferences:** each person chooses email and / or in-app per kind on the Notifications page. **Mandatory kinds** (critical deadlines: overdue, escalated; required approvals: overage authorisation, unanswered authorisation, charge approval; security: access changed) are always sent both ways, can't be changed on screen or through the API, and ignore a stored choice.
- **Never the wrong person:** whatever a caller asks, the sender refuses anyone on the other side (an agency user never receives a staff kind), agency users of another agency, and, for financial kinds, anyone at the agency other than its Owner / Admins and the people it named to authorise overages. A refused recipient is logged.
- **The list shows only what the person may still be told:** their own items, of their side and (agency users) their agency; about a request only while they can open it; about a conversation only while they take part; financial only while they are authorised. The unread count follows the same rule. Marking read touches only one's own items.
- **Routes** (any signed-in Desk user, their own only): `GET /api/desk/notifications` (`?before=`, `?unread=1`), `GET /api/desk/notifications/unread`, `POST /api/desk/notifications/read` (`{ ids }` or `{ all: true }`), `GET` / `PUT /api/desk/notifications/preferences`.

**Design decisions and their consequences:**

- **Defaults:** both ways for most kinds; in-app only for "moved away from you", internal notes and request updates, which would otherwise be noisy by email. **A confirmation email now goes to whoever sends a request**; each person can turn it off.
- **`DESK_EMAIL_NOTIFICATIONS=off` turns off in-app notifications too**, as before for email, so a test or staging copy writes nothing.
- **Request updates are told by the agency's simplified status:** a move the agency wouldn't see (waiting on the carrier, QA review) says nothing to the agency; a request the agency cancelled itself or reopened into "received" isn't announced.
- **The charge-approval notice is sent at completion,** when the charge is recorded. A charge that becomes an overage later (classification caught up by the scheduled run, a reclassification) is not announced; it appears on the Charges page as before.
- **QA readiness goes to the Account Manager,** who covers QA initially (the plan); a QA pod's members are not told.

**Not done or limited:**

- **Workload and capacity alerts** need a rule from the client (a threshold and who is told); not built. The Virtual Operations dashboard shows capacity meanwhile.
- **Upcoming renewals** belong to the automatic renewal work (Module 63).
- **Allowance balance alerts:** an agency is asked to authorise work beyond its plan when it requires approval (Module 57); there is no "80 % of your allowance used" notice.
- No browser or phone push, no daily digest; in-app items are kept indefinitely (retention: Modules 65–66).
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** two new collections (in-app items, preferences), ten new notification kinds, one field on credit lots, and the email record's agency made optional (for a notice about a person themselves). `db:push` adds them; the seed has nothing new.
- **107 tests passed** (`script/verify-desk-inbox.ts`): the catalogue; the in-app item and its link; preferences one way, the other, both off, mandatory refused and a stored "off" ignored, the other side's kinds refused; moved away, given up, QA ready, corrections, internal and shared notes, the agency's request updates (started, unchanged while waiting on the carrier, cancelled, reopened); the charge to approve (approvers only, decided or included charges not told); documents shared or not; access changes (sensitive documents, an agency book and role, positions given, taken and changed, a description change not told, never the person who made it, even when listed); credits expiring (authorised users only, the 30-day window, told once, switched off, the scheduled run); the sender's refusals; the list (only one's own, hidden by side, agency, request access, conversation and authority; paging with equal times; unread; marking read); the routes; nothing private.
- **The email suite was updated** for the confirmation (53 tests), and the navigation, permission (84 routes), position-access, supervision, alerts, escalation-ladder and overage-authorisation suites for the new menu item, routes and in-app cleanup.
- **Fault check:** 55 deliberate faults across the catalogue, the sender, the callers, the list, the preferences and the menus; **54 caught**. Two were missed at first: leaving out the person who made an access change (no screen lets someone change their own access, so no test listed them; a test now does, and it is caught), and giving up your own work being announced (harmless: the sender already leaves out whoever acted).
- Full regression: **61 suites, 5,083 checks, all passing**, `tsc` clean, on the local test database.

**Module 62 — Targets, follow-ups while waiting, and context beside a waiting status (✅ complete, 9 Dec 2026)**

**Built:**

- **The client's 17 internal targets are entered** (24 November answers): the first eleven from 27 October, unchanged, and **ACORD 1 business day; loss-run initiation 4 business hours, then a follow-up every 3 business days while waiting; proposals 1 / 2 business days (standard / complex); QA review 4 business hours / 1 business day; other work 2 business days.** That is 18 rows: AMS entry and policy updates share one target, as do submissions and new business, and the loss-run follow-up is part of the loss-run row. `db:seed:desk` adds any that are missing. **An admin's own target is never changed:** a Desk-wide target already there for the type, for the same complexity or for any complexity, even one removed (switched off), means the default is skipped.
- **Follow-ups while waiting.** A target can now ask for a follow-up **every N business days (1–30) while the request waits on the carrier or the insured** (a new field in **Desk Admin → Routing & targets**; empty = none). When a request starts waiting on either of them, its first follow-up is due N business days later. Moving between the carrier and the insured keeps the date running; leaving those statuses clears it. **Waiting on the agency never has follow-ups**: that is the agency's to answer. The status change's history records the interval and the date.
- **Reminders.** The scheduled alert check (every 15 minutes) now also sends the follow-ups that are due: **"Follow up on request #N"**, by email and in-app, to **whoever has the request, else its Account Manager** (only people who can open it). It says whether it is waiting on the carrier or the insured, and for how many business days. Each one is recorded in the request's **internal history** ("Follow-up due with the carrier", how long it has waited, the next reminder), and the next one is set N business days on. Each reminder is claimed before it is sent, so two checks at once send it once. **The interval is read from the target that applies now**, so a target set later also covers requests already waiting from their next wait, and **a target that stops asking stops the reminders** (no reminder, no further dates). A new notification kind, **Follow-up due** (staff, Deadlines group, email and in-app, can be turned off). Up to 200 per check; the rest wait for the next.
- **Beside a waiting status** (any of the three), staff now see **how long the request has been open in all** (from when it was received, waiting included; the target clock leaves waiting out), **when its policy expires** ("Policy expires Jan 5, 2027 (in 27 days)", amber within 30 days, red once expired) and **when the next follow-up is due** ("Next follow-up in 2 days" / "Follow-up due now"). Shown in the request queue, the workload list, the request workspace and an agency's request list on the Account Manager's agency page. **The agency never sees any of it.**

**Design decisions and their consequences:**

- **Follow-ups count from when the wait began, in business days on the Desk calendar,** then from each reminder. A request already waiting when this is deployed has no follow-up date until it next starts waiting on the carrier or insured.
- **Reminders are not escalations:** they don't change the request, its due date or its place on the escalation ladder. Each person can turn the email off (in-app stays unless they turn that off too).
- **"Open in all" is calendar time,** not business time: it answers "how long has the client been waiting", which the business-hours target deliberately doesn't.
- `DESK_EMAIL_NOTIFICATIONS=off` stops the reminders and leaves their dates alone, like the other alerts.

**Found and fixed on the way (live):** the scheduled alert check on the live site fails while two demo loss-run requests (#11188, #11189), filed on 3 December before loss runs had a target, are open: their due date is stored as an empty value, which the check's database query matched, and the step calculation for them failed **outside** the per-request error handling, so **the whole check stopped and no due-soon, overdue or escalation alert was sent** (the latest run, 9 December 14:15 UTC, records `failed: 1`, "Cannot read properties of null (reading 'getTime')"; a read-only replay on the live data fails on exactly these two). Only the last run is recorded, so how long this has gone on isn't known; it can't predate the demo. The check now leaves out requests with no due date, and a failure on one request no longer stops the others. The follow-up query has the same guard.

**Not done or limited:**

- Follow-ups are reminders to staff; nothing is sent to the carrier or the insured automatically.
- No follow-up while waiting on the agency (the agency already sees the request under "Needs your attention").
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** one field on targets (follow-up days), one on requests (next follow-up), an index, and one new history and notification kind. `db:push` adds them; **`db:seed:desk` prints "Service levels created: ACORD, LOSS_RUNS, PROPOSAL_PREP/STANDARD, PROPOSAL_PREP/COMPLEX, QA_REVIEW/STANDARD, QA_REVIEW/COMPLEX, OTHER"** the first time on the live database (checked read-only: it has the eleven earlier targets and none for these five types).
- **93 tests passed** (`script/verify-desk-targets.ts`): the client's targets and their values; how a target reads and is checked; the editor (1–30, refused values, Account Managers refused, audited, emptied); the follow-up date (set on waiting on the carrier or the insured, kept between them, cleared on going back to work or to the agency, none for waiting on the agency or a type without follow-ups, recorded on the status change); the staff list carrying it with when the request was received and its policy's expiration; the agency never seeing it; reminders (not early, once, to whoever has it else the Account Manager, the email and in-app item, the next date, internal history, the same check twice, two checks at once, notifications off, email turned off, other agencies left alone, an empty date not due, a target that stops asking, a removed target, part of the alert check); the alert check with a request that has no due date; the seed (existing targets untouched, a missing loss-run target added with its follow-up, a removed any-complexity target keeping both proposal defaults out, run twice); the context text; the screens.
- **The routing and service-level suites were updated:** every type now has a client target, so the routing suite parks the Desk-wide targets of the two types it experiments on and puts them back exactly.
- **Fault check:** 42 deliberate faults across the targets, the seed, the editor, the follow-up date, the reminders, the notification, the alert check, the context and the screens; **37 caught**. The five missed change nothing in practice: an empty editor value already reads as none, the routing suite doesn't cover the seed (the targets suite catches the same fault), and picking a target already ignores removed ones. Two of them first showed a gap: a reminder for a target that stopped asking failed instead of being skipped silently, and there was no test for a removed target; both are now tested.
- **The task-service suite** now expects ACORD's 1-business-day target.
- Full regression: **62 suites, 5,176 checks, all passing**, `tsc` clean, on the local test database.

**Module 63 — Automatic renewal work from policy expirations (✅ complete, 9 Dec 2026)**

**Built:**

- **A switch per agency**, in its Desk setup (whoever may set up agencies): **"Open renewal requests automatically"**. **Off by default**, since renewals count against the plan's allowance; turning it on or off is audited.
- **Renewal requests.** For an agency with it on, the scheduled run (every 15 minutes, after the alerts and credits) opens a **renewal request** for each **active** policy of an **active** account when it reaches the renewal target's **opening day (120 days before expiration)**: titled "Renewal: *account*, *line* (*policy number*)", with the expiration in its description, routed, targeted (due 90 days before) and billed like any renewal. It is made by The Desk itself (no person; source "System"; history "Opened automatically: the policy nears expiration"). **The agency's Owner / Admins** are told ("Renewal started: request #N", a new agency notification kind that each person can turn off; no title or policy in it), and **its Account Manager** ("Renewal request #N opened for *agency*").
- **Remarketing preparation.** When the policy reaches the remarketing target's **opening day (60 days before)**, each **open** renewal request for it, automatic or filed by hand, gets an internal **"Remarketing preparation"** subtask, due by the remarketing target (45 days before), routed like remarketing work. **A subtask is never billed, so no remarketing credit is used**; if the account is remarketed, the team files a remarketing request, which uses credits or overage authorisation as before. Nobody is emailed about it; it appears in the queue. The agency never sees it.
- **The windows come from the targets** (Routing & targets: the renewal and remarketing targets, an agency agreement's if it has one), so changing a target moves them; a business-time target, or none, uses 120 / 90 and 60 / 45.
- **Recorded as its own scheduled job** ("renewals", counts only), run after the credits by the in-app timer (what the live site uses), the scheduler route and `script/desk-alert-check.ts`. **Fixed after the first deploy (11 Dec):** the in-app timer had been left out, so the live site didn't run it; a test now checks all three.

**Design decisions and their consequences:**

- **Once per policy term.** Each piece of work is claimed (a new `DeskAutoTaskClaim`, unique per policy and expiration) before it is made, so two runs at once make it once, and a renewal request that was **cancelled is not opened again**. The next term (a new expiration date) gets its own.
- **Not when already filed:** a renewal request for the policy filed by the agency or the team since 30 days before the opening day counts as this term's, and none is opened.
- **Nothing already past its target:** switching it on doesn't open requests that would be overdue at once (a policy within 90 days of expiration), nor a preparation subtask past its 45-day due day. Those policies are for the Account Manager to handle by hand; the Account Manager dashboard lists upcoming renewals (Module 34).
- Up to 200 requests and subtasks per run; the rest wait for the next.
- **Tasks made by The Desk itself** now exist generally (`createSystemTask`): no author, source "System", audited with no actor.

**Not done or limited:**

- Only renewal requests and their preparation subtasks; no other work is opened from expirations.
- Expired, cancelled and pending policies, and accounts marked inactive, are left out.
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** the agency's switch, one new collection (the claims, with its unique index) and one notification kind. `db:push` adds them; the seed has nothing new. **Nothing happens for any agency until it is switched on.**
- **53 tests passed** (`script/verify-desk-renewals.ts`): the windows and their edges; the title and history wording; the notification kind; the switch (off by default, nothing opened while off, refused to a VA and the agency, true or false only, audited); a renewal request for the policy entering its window, for that account, by nobody, due by the target, with its Account Manager, billable, in the agency's history, audited, claimed; none for a policy not yet due, already past its target, cancelled, of an inactive account, with no expiration, filed already this term, or of an agency with it off or without The Desk; who is told (the Owner / Admin and the Account Manager, no title or policy, not the producer); the agency seeing it; never twice (again, two runs at once, cancelled); the preparation subtask (not before 60 days, under automatic and hand-filed renewals, by nobody, never billed, no credit, due by the remarketing target, in the renewal's history, nobody emailed, once, none under a cancelled renewal even in its window, hidden from the agency); the run record; the scheduler; the screen.
- **The in-app notification suite** lists the new agency kind.
- **Fault check:** 30 deliberate faults across the windows, the run, the claims, the system-made tasks, the notification, the switch and the history; **29 caught**. The one missed (dropping the check for a claim before claiming) changes nothing: the claim itself, and the check for a renewal already filed, still stop it. One was first caught only indirectly (preparation under a cancelled renewal, which the test's window didn't reach); the test now puts a cancelled renewal inside the window.
- Full regression: **63 suites, 5,229 checks, all passing**, `tsc` clean, on the local test database.

**Module 64 — Business calendar per agency (✅ complete, 11 Dec 2026)**

**Built:**

- **An agency can have its own business calendar**, set on a new page under **Desk Admin → Business calendar** (an "Agency calendars" list, then one page per agency):
  - **its own hours**: time zone, working days, opening and closing times; or the Desk's;
  - **whether the Desk holidays apply** (US federal holidays); untick for an agency that works on those days;
  - **its own days off**, which always apply, whatever the other two settings.
- **Its requests run on that calendar**: due dates when filed or reclassified, the clock stopping and restarting around waits, escalation alerts (the check now looks as far ahead as the furthest calendar needs), follow-ups while waiting on the carrier or insured, the reminder to chase an unanswered overage authorisation, and the Turnaround page and dashboards (each request measured on its agency's calendar).
- **Billing months stay on the Desk's time zone**, so every agency's month, allowance and credits turn over together. Usage and the audit log's dates are unchanged.
- The agency's Desk setup page shows the calendar it runs on, with a link to change it for those who may. The Business calendar page lists the agencies that differ from the Desk calendar, and can set one up for any other.
- The page shows worked examples (when a 4-hour and a 1-day target would fall due) and warns when an agency that skips the Desk holidays has no days off listed for the coming 90 days.

**Design decisions and their consequences:**

- **Set by Desk operations only** (whoever may change the Desk calendar: the COO, the Director of Virtual Operations, the Super Admin). Agencies, Account Managers and VAs can't change it. Every change is audited (from and to), as are days off added and removed.
- **Open requests keep their due dates**, as with the Desk calendar: a change applies from the next calculation (a new request, a reclassification, the end of a wait).
- **Days shown on reports use the Desk's working day.** Minutes are measured on each agency's calendar; turning them into days uses the Desk's 8-hour day, so figures for different agencies can be added up.
- An agency with no settings runs on the Desk calendar exactly as before.

**Not done or limited:**

- One set of hours per agency: no different hours on different days, and no lunch breaks.
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** two new collections (an agency's settings, unique per agency; its days off, unique per agency and date). `db:push` adds them; the seed has nothing new. **Nothing changes for any agency until its calendar is set.**
- **79 tests passed** (`script/verify-desk-agency-calendar.ts`): the rules (no settings is the Desk calendar; own hours; the Desk holidays kept by default, or left out; both lists of days off; incomplete hours ignored); hours in words; who may set it (refused to an Account Manager, a VA and the agency's admin); not found; saving (refused with a bad zone, closing before opening, no or impossible days, the two choices left unsaid; read back; warned with no days off; audited from and to; nothing logged without a change; a stale page refused); back to the Desk's hours; days off (refused without a date, name or with a long name; trimmed; once per date; another agency's not removable through this one; audited); loading many at once; the list and the setup line; and, with a test agency working weekends only in Tokyo: **a new request's due date, a week's wait, an escalation and a due-soon alert days ahead, a follow-up and its count of days waited, and turnaround**, each on the agency's calendar where the Desk's would give a different answer; the wiring (billing months on the Desk's time zone); the screens. The Desk calendar and holidays are compared before and after: unchanged.
- **The permission suite** finds the 3 new routes (87).
- **Fault check:** 35 deliberate faults across the rules, the loading, the settings, the days off, the list and every use; **34 caught**. The one missed (finding another agency's day off by its id alone) changes nothing: the removal itself is limited to the agency, so it is still refused.
- Full regression: **64 suites, 5,308 checks, all passing**, `tsc` clean, on the local test database.

**Module 65 — Retention settings (✅ complete, 11 Dec 2026)**

**Built:**

- **A Retention page in Desk setup** (Desk Admin → Retention) with two periods, **30 days each** by default (the client's provisional answer), each settable from 7 to 365 days. It shows what is waiting across every agency and what the last run removed.
- **Unfinished imports expire.** An import uploaded but never committed (or one whose upload stopped part way) is removed, rows and all, once it has gone the period without a change. The agency's Import page shows "Removed on … if not finished". Committed, part-committed and undone imports are kept: they are the import history (Module 66).
- **Removed documents can be restored.** Removing a file no longer deletes its stored copy at once: it is kept for the period. Under the request's documents, **"Recently removed"** lists the files the person may restore, with who removed them and until when:
  - Account Managers and anyone above, for any file they can see, at any time;
  - whoever removed it, while the request is open (an agency user included).
  A restored file comes back as it was (category, sensitivity, sharing), within the request's limit of 50 files. The restore is logged and shows in the history as "Document restored".
- **The scheduled run** (after the alerts, credits and renewals, on the same timer, the scheduler's route and the one-off script) removes expired imports and deletes the stored files of documents removed longer ago than the period. The record of a purged file stays, marked removed, so the history still says what was attached. Counts only are recorded.

**Design decisions and their consequences:**

- **Set by Desk operations** (the COO, the Director of Virtual Operations, the Super Admin). Every change is audited (from and to).
- **A change applies to everything already waiting**, from the next run: a shorter period lets older items go at once, a longer one keeps files restorable longer. The screen warns before a shorter period is saved.
- **A file is claimed before its copy is deleted**, so it can't be restored while being purged; if the deletion fails, the claim is undone and the next run tries again. With file storage not set up, nothing is claimed.
- **Files removed before this module can't be restored**: their copies were deleted at the time. They are never offered.
- Expiries and purges are logged as done by the Desk itself, with counts and dates only, never names or contents.

**Not done or limited:**

- One period for every agency; exceptions and legal holds are Module 66.
- A file restored after its request is closed needs an Account Manager.
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** the retention settings (one row) and four fields on documents (file kept, purged, restored and by whom), with indexes for the run. `db:push` adds them; the seed has nothing new.
- **99 tests passed** (`script/verify-desk-retention.ts`): the rules and defaults; the settings (refused to an Account Manager, a VA and an agency admin; refused below 7, above 365, fractions, text or missing; the edges allowed; who saved; audited from and to; nothing logged without a change; a stale form refused; the routes); removing (the file kept; listed under recently removed for the remover and the Account Manager, not another VA or the agency; the listing logged); restoring (refused as not found to another VA, the agency and an Account Manager outside the agency, and logged; by the remover; by an agency user through the route; on a closed request only by a manager; past the period refused, and back within reach when the period is lengthened; files removed before this module never offered; the 50-file limit; the history entry, the audit, the activity time); the run (a file 31 days removed purged, one 29 days kept, older-style and other agencies' untouched; storage failing and missing; longer and shorter periods; drafts 31 and 45 days old removed with their rows, a 29-day one kept, committed, part-committed and undone kept; logged with no names); the wiring and the screens. The Desk's retention settings are compared before and after: unchanged.
- **The task documents suite** now expects the stored copy kept on removal; **the permission suite** finds the 2 new routes (89) and adds the restore route to its cross-agency attacks.
- **Fault check:** 45 deliberate faults across the settings, the run, removing, restoring, the access rule and the views; **42 caught**. The three missed change nothing: committed imports and files removed before this module are still refused by the claim each item goes through, and deleting an import already removes its rows.
- **The navigation and position suites** count one more Desk setup page (12 for the Super Admin, 11 for the COO).
- Full regression: **65 suites, 5,407 checks, all passing**, `tsc` clean, on the local test database.

**Module 66 — Long-term retention and legal holds (✅ complete, 11 Dec 2026)**

**Built:**

- **Three long-term periods on the Retention page, 7 years each** (the client's provisional answer), each settable from 1 to 25 years:
  - **closed requests**: a completed or cancelled request is deleted that long after its last activity, together with its subtasks, history and notes, files (attached, and removed but still kept), classification flags, charge review steps and notifications. It waits while any subtask is open or was active within the period;
  - **the audit log**: entries are deleted that long after they were written;
  - **import history**: a committed, part-committed or undone import is deleted, with its rows, that long after its last change. The accounts and policies it added stay, no longer linked to it (so it can no longer be undone).
- **What stays when a request is deleted:** its remarketing-credit ledger entries (the balances must not change) and the claim that stops an automatic renewal being opened twice, both without the link to the request.
- **Notifications** (in-app items and the email log) are deleted on the closed-request period, with their request or on their own.
- **Agencies with their own periods.** Any of the five periods (the two in days from Module 65 and the three in years) can be set for one agency, with a note. A period left empty follows the Desk's; clearing them all removes the exception. The Import page, the removed-files list and restoring all use the agency's own periods.
- **Legal holds**, on an agency or on one request (by its number), with a reason. A hold on a request covers it, its main request and all their subtasks. While a hold is in place the run deletes nothing it covers: unfinished imports, removed files, closed requests, import history, notifications and audit entries (including entries about a held request). A hold is lifted with a note; lifted holds stay listed. Staff see "On legal hold" on the request; agency users don't, and the Import page of an agency on hold shows no removal date.
- **The scheduled run** does all of it after the Module 65 work, a step at a time (one step failing doesn't stop the others), at most 200 requests and 500 imports per period per run. Each deletion is logged by the Desk itself, with numbers, counts and dates only: a request by its number (never its title), an import by its counts, and the audit and notification deletions as one entry each with a count.

**Design decisions and their consequences:**

- **Deleted, not archived** (the user's choice). Nothing on the live site is old enough until late 2033.
- **Set by Desk operations** (the COO, the Director of Virtual Operations, the Super Admin), as for Module 65, as are exceptions and holds (the user's choice). Every change is audited.
- **Billing history goes with its requests.** Usage for a month more than 7 years old is no longer shown.
- **Files are deleted before the records.** If the file store fails, the request stays as it was and the next run tries again; with file storage not set up, requests with files are left alone.
- A removed file under a hold isn't purged, but it can't be restored past its period either; it stays stored until the hold is lifted.

**Not done or limited:**

- No archive or export before deletion.
- Agency-to-Account-Manager messages (not tied to a request) are kept indefinitely.
- The screens were not seen in a browser.

**Verified:**

- `tsc --noEmit` exit 0. **Database change:** agency retention periods and legal holds (two new collections), three fields on the retention settings, and indexes for the run on requests, audit entries and in-app notifications. `db:push` adds them; the seed has nothing new.
- **117 tests passed** (`script/verify-desk-long-retention.ts`): the rules (defaults, limits, years before, merging); the settings in years (refused at 0, 26, fractions and text; the edges; logged from and to; years left out kept); exceptions (refused to an Account Manager, a VA and an agency admin; unknown agency; out of range, naming the agency; a long note; saved and read back; another agency unaffected; logged; no change, nothing logged; a stale form refused; cleared and removed); holds (who; a reason required and limited; unknown agency; another agency's request; not a number; logged; twice refused; on a subtask by number with a #; shown to staff on the whole request, either way round, never to the agency; listed); the short periods following the agency's own and the hold; the run (a request 8 years old deleted with its subtask, history, files, flags, steps and notifications; the ledger and the claim kept, unlinked; logged without the title; cancelled too; kept: 6 years old, an open or recently active subtask, an open request, a request held on itself or its main request, an agency with 10 years, an agency on hold (even with its own shorter period), an agency outside the run; import history deleted with its rows, the book kept and unlinked, an agency's own period; drafts and removed files on the agency's period; audit entries by period and agency, kept for a held agency and a held request; notifications; the run recorded); storage off and failing; lifting (a note, who, twice, listed) and the next run deleting what it kept; the 4 routes; the screens.
- **The retention suite (Module 65)** expects the change log to carry all five periods; **the permission suite** finds the 3 new routes (92).
- **Fault check:** 74 deliberate faults across the settings, exceptions, holds, the run and the screens; **70 caught**. The first pass found three gaps, now closed: a hold placed on a subtask didn't show on its main request's screen (the run already kept the whole request; the screen now matches), and there were no tests for an agency both on hold and with its own shorter period, or for an old subtask still open. The four left change nothing: lifting a hold twice is refused by the second guard too; a request's history and an import's rows are deleted with them anyway; and a request's title can't reach the log, because the request is gone before the entry is written.
- Full regression: **66 suites, 5,526 checks, all passing**, `tsc` clean, on the local test database. On the way, the overage-prices suite failed on a check that a price's amounts stay out of the log: it searched the whole entry, including a test code made from the clock, whose digits currently contain "700". It now leaves the code out of that search.

**Module 67 — Test agency with fictional insureds, policies and AMS import files (✅ complete, 11 Dec 2026)**

**Built:**

- **One command, separate from the demo:** `npm run db:seed:desk-test`, code in `lib/desk/test-agency.ts`. `-- --remove` and `-- --reset` work as for the demo. It refuses if the test agency is already there.
- **Lakeshore Insurance Group (test):**
  - Applied Epic as its AMS, the Growth plan, and an Owner / Admin, a CSR with the whole book and two Producers.
  - **24 fictional accounts and 40 policies,** each account classified (all three classes used) and 16 assigned to a producer. Expirations are set from the day it is created: one lapsed (marked expired), several 45–60 days out (remarketing preparation) and several around 120 days out (renewal outreach); the rest run through the year.
  - **Overage settings that ask for approval:** standard overages approved automatically within $250 a request and $1,000 a month, authorised by the Owner / Admin and the CSR.
  - No requests: the walkthrough (Module 68) files them.
- **A test Desk team holding every position, on the client's reporting lines:**
  - the COO;
  - the Director of Agency Operations, then a Senior Account Manager, then an Account Manager;
  - the Director of Virtual Operations, then a Pod Leader (also a VA) leading three pods, then three VAs (Service / AMS, Renewals, New business).

  The Account Manager looks after the agency and the Senior Account Manager is the backup. The agency authorises each of them by name, never whole pods.
- **Two AMS export files in `samples/desk/`,** written by the same code (`-- --files <folder>`). Both use fixed dates, as a real export would:
  - **An Applied Epic style policy list (CSV), 19 rows:**
    - 9 new accounts and 16 policies, with producers given as "Last, First";
    - one producer nobody matches;
    - an account already in the book, with a policy already there (a duplicate) and a new one;
    - a cancelled and a quoted policy;
    - two rows with mistakes: an impossible date and an unknown status.
  - **A HawkSoft style client export (Excel), 16 rows:**
    - a title block above the column names;
    - dates and premiums as real spreadsheet values, with date and currency formats;
    - agents given as "First Last";
    - 10 accounts and 16 policies, no problems.

  Every column of both is matched automatically. The workbook is written with the zip library the importer already uses; no new dependency.
- **Also fixed: removing the demo** missed records added since Module 45: in-app notifications and preferences, agency calendars and days off, renewal claims, agency retention periods, legal holds and covers between people. The test agency is removed the same way, so both now take them.

**Design decisions and their consequences:**

- **Its own domain** (`desk-test.invalid`, which can't receive mail), so the test agency and the demo are loaded and removed independently.
- **Its own Desk team** (the user's choice), so the walkthrough can sign in as each position without giving positions to real people or to the demo team.
- **Like the demo, its VAs and Pod Leader sit in the real pods,** so it must be removed before real agencies go live.
- **The import files are part of the repository**, and the suite checks they match the code that writes them.

**Not done or limited:**

- **The files were made for The Desk, not exported from a real AMS.** Real exports are still needed from the client.
- The Excel file was read by The Desk's own importer only; it hasn't been opened in Excel.
- **Not loaded on the live site:** that is the owner's decision.

**Verified:**

- `tsc --noEmit` exit 0. No database change.
- **57 tests passed** (`script/verify-desk-test-agency.ts`, on a temporary domain of its own):
  - **the files:** two of them; the same every time; the copies in the repository match; one line per policy; fictional addresses;
  - **seeding:** a short password refused, creating nothing; created as described; a second time refused with the reason, creating nothing more; 13 sign-ins on the domain, none reachable by email, each working with the password;
  - **the team:** one person in every position; the reporting lines; who may approve charges, and that the Director of Virtual Operations has no billing authority; the Account Manager and backup; access by name only;
  - **the agency:** the plan, the overage settings and authorisers; the lapsed, 45–60 day, 120 day and later expirations; the classifications; each producer's accounts; no requests;
  - **who sees what,** with a request filed by the Owner / Admin: routed to Service / AMS; seen by its VA, the Pod Leader, the Account Manager, the Senior Account Manager, both Directors and the COO, but not the other VAs; seen by its producer and the CSR, not the other producer;
  - **both files imported through the real pipeline** as the Owner / Admin:
    - every column matched;
    - the problems found and named;
    - the duplicate and the existing account;
    - the unknown producer named;
    - committed exactly as previewed, with producers matched and statuses kept;
    - the title block found;
    - a spreadsheet date and premium read exactly;
  - **removal:** everything taken, including the newer records; the real pods kept; the command's wiring.
- The command itself was run on the local test database: created, refused a second time, and removed (1 agency, 13 people).
- **Fault check:** 24 deliberate faults; **23 caught**. The first pass missed two that are now tested: seeding a second time (it failed anyway, on the first email, but not with the message) and the CSR's whole-book access. The one left changes nothing: deleting a person already removes their covers.
- Full regression: **67 suites, 5,583 checks, all passing**, `tsc` clean, on the local test database. The demo suite (83 checks) passes with the wider removal.

**Module 68 — Pre-launch walkthrough of the client's scenarios (✅ complete, 11 Dec 2026)**

**Built:**

- **`script/verify-desk-walkthrough.ts`.** It loads the test agency (Module 67) on a temporary domain. It then walks twelve scenarios, signed in as each person in turn, through the same services the pages and routes call. At the end it removes everything. It refuses to run on any database but a local one; the user chose the local test database only.
- **The scenarios:**
  1. the team in place;
  2. a certificate filed by a Producer and worked by the Service VA;
  3. the COO setting the plan;
  4. overage authorisation by the Owner / Admin and the CSR;
  5. the charge chain from flag to approval, with each position's limit;
  6. remarketing credits;
  7. classification;
  8. escalation and the alert check;
  9. automatic renewals and remarketing preparation;
  10. cover and reassignment;
  11. a legal hold;
  12. dashboards and the inbox.

  Each scenario also checks that the wrong person is refused. The handover report (Section 3) has a table of what each scenario confirmed.
- **Notices on, email stubbed:** in-app notices are recorded as on the live site. Email goes to a stub, and every address is on a `.invalid` domain.
- **Handover report updated for go-live:** the walkthrough and its findings, a new question for the client, the deploy note, and the file index.

**Findings (no code fault):**

- **"Standard overage" was built as a listed price.** So within the agency's limits, a complex COI or endorsement ($15 / $30) goes ahead without asking. Only "from" and unpriced charges always wait. This is as documented in Module 57, and it is now a question for the client.
- **Remarketing preparation opens only under a renewal request that names a policy.** A renewal filed without one gets no preparation. Agencies should pick the policy.
- **Work five days late counts as "escalated" in the alert check's result, not "overdue"** (the ladder's escalating step). This is as designed; my first expectation was wrong.
- **The Senior AM's $100 limit counts everyone's reductions for the agency that month,** as Module 58 describes.

**Not done or limited:**

- It runs through the services, not a browser. A person still needs to click through before go-live.
- It hasn't been run on the live site, because the test agency isn't loaded there (the owner's decision).

**Verified:**

- `tsc --noEmit` exit 0. No code or database change outside the new suite.
- **90 tests passed** (`script/verify-desk-walkthrough.ts`, on the local test database).
- **Fault check:** 22 deliberate faults in the services the walkthrough covers: overage gate and authorisers, charge abilities and limits, credits, classification, escalation, assignment, renewals, legal holds, notifications and reassignment.
  - **21 were caught on the first pass.** The miss was a weak test: "a listed charge can't be raised" sent no note, so it was refused for the missing note. It now gives a reason and checks the message.
  - **22 of 22 are caught now.**
- Full regression: **68 suites, 5,673 checks, all passing**, `tsc` clean, on the local test database. The three older non-Desk suites fail as before (acceptance, proposal, tracking).

### Phase 3 — Task System Core (17 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 28 | Task API: create, scoped list, detail, transition, assign, notes | 3.0 | | ✅ Done |
| 29 | Agency: submit service request (insured picker, request type, complexity, details, attachments) | 2.5 | | ✅ Done |
| 30 | Task documents: upload / download / remove on R2, internal vs agency-visible, sensitivity category, every view and download logged | 2.5 | ✏️ Q4 | ✅ Done |
| 31 | Pod queue for VAs: queue, filters, pick up / assign, "My tasks" | 3.0 | | ✅ Done |
| 32 | Internal task workspace: status and waiting reason, internal and agency notes, history timeline, documents, reassign, complexity and billing review | 3.0 | | ✅ Done |
| 33 | Agency tracker: simplified statuses, "Needs your attention", completed work, agency task view | 3.0 | | ✅ Done |

### Phase 4 — Account Manager Portal & Communication (11 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 34 | AM dashboard: assigned agencies, open requests, overdue, items to review, upcoming renewals from policy expirations | 3.0 | | ✅ Done |
| 35 | AM per-agency view: drill-down into one agency's accounts and work | 2.5 | | ✅ Done |
| 36 | Messaging: agency ↔ AM general thread, plus per-task conversation | 3.0 | | ✅ Done |
| 37 | Email notifications: new request, assigned, needs attention, completed | 2.5 | | ✅ Done |

### Phase 5 — Subtasks, Service Levels & Oversight (17 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 38 | Subtasks: manual creation, parent / child display, parent completion rule | 2.5 | | ✅ Done |
| 39 | Follow-up rules engine + admin editor (e.g. Renewal completed → AMS update in Pod 1) | 2.5 | | ✅ Done |
| 40 | Admin workload view: all tasks across agencies and pods, reassign, escalate | 3.0 | | ✅ Done |
| 41 | Overdue alerts and escalation ladder: approaching / overdue tasks go to the assigned AM, then to the Operations Manager; scheduled check | 3.0 | 🆕 Q5 | ✅ Done |
| 42 | Turnaround metrics per pod, VA and agency, in business time excluding waiting periods | 3.0 | ✏️ Q5 | ✅ Done |
| 43 | Service usage and audit views: each agency's monthly usage against its plan allowances (included / overage / non-billable), audit log viewer | 3.0 | 🆕 Q4, Q6 | ✅ Done |

### Phase 6 — Hardening & Acceptance (7.5 h)

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 44 | Permission test suite: cross-agency access, producer scope, unauthorized VA, VA need-to-know and sensitive documents, restricted tasks, internal-note leak to agency | 3.0 | ✏️ | ✅ Done |
| 45 | Demo seed data, end-to-end walkthrough of all four views, bug fixes | 2.5 | | ✅ Done |
| 46 | Client handover report | 2.0 | | ✅ Done |

### Phase 7 — Client Feedback Before Launch (95.5 h, proposed 24 November 2026, revised the same day; ✅ complete 11 December 2026)

From the client's feedback and answers of 24 November 2026 (Section 11). One part of the design changes: access checks move from fixed roles to configurable positions and permissions (Modules 47–49). Who may see which agency's data does not change: it stays agency authorisation × pod × individual grants. Everything else extends the existing models. The first estimate was 55 h; the answers (configurable positions, reporting lines, the approval workflow, agency authorisation, the credit ledger, notifications for agency users and dashboards) add 40.5 h.

| # | Module | Hours | Change | Status |
|---|---|---:|---|---|
| 47 | Configurable roles and permissions: a permission catalogue and editable positions in the Super Admin portal (Super Admin / CEO, COO, Director of Virtual Operations, Director of Agency Operations, Senior Account Manager, Account Manager, Pod Leader, VA); one person can hold several positions; existing roles migrated (Operations Manager → COO) | 6.0 | ✏️ | ✅ Done |
| 48 | Access layer on permissions: every Desk check moves from fixed roles to permissions. Agency data and sensitive documents stay governed by agency authorisation, pods and individual grants, never by position or reporting line | 5.0 | ✏️ Q4 | ✅ Done |
| 49 | Permission suite rebuilt for positions, combined positions and reporting lines | 3.0 | ✏️ | ✅ Done |
| 50 | Reporting lines and coverage: who reports to whom; Senior AMs see the agencies, accounts and requests of the AMs they supervise; covering an absent AM; reassigning agencies between authorised AMs | 5.0 | 🆕 | ✅ Done |
| 51 | Virtual Operations tools: the Director creates and manages pods and Pod Leaders and assigns VAs within authorised agencies; Pod Leaders assign, reassign and escalate in their pods | 4.0 | 🆕 | ✅ Done |
| 52 | Dashboards: Director of Virtual Operations (workload, productivity, QA, SLA, capacity; allowances read-only, no prices), Director of Agency Operations (agencies, AM performance, utilization, approvals), COO (both) | 5.0 | 🆕 | ✅ Done |
| 53 | Account and request classification: Small Commercial / Middle-Market / Complex-Custom on the account, overridable per request; the AM sets it, Senior AM, Director of Agency Operations and COO override with a reason; VAs and Pod Leaders can only flag; audited | 3.5 | 🆕 D1 | ✅ Done |
| 54 | Plan admin screen: plans, monthly prices, allowances, monthly credits and maximum balance, custom agency plans, the one-time implementation fee; the client's figures entered. Contract fields editable only by CEO / authorised administrators | 4.0 | 🆕 D1 | ✅ Done |
| 55 | Overage price list: by service, standard / complex, classification, rush +50 %, Complete discounts, custom pricing for Complex / Custom; internal subtasks, routine QA and corrections of our own work never charged | 4.5 | 🆕 D1 | ✅ Done |
| 56 | Remarketing credit ledger: monthly issue, 90-day expiry, oldest first, maximum balance per plan with agency overrides; reserved when work begins, used on completion, released on cancellation; issued / available / reserved / used / expired / adjusted | 6.0 | 🆕 D1 | ✅ Done |
| 57 | Agency overage authorisation: agency settings (authorise standard overages automatically, require approval before billable work begins, monthly and per-request limits, which agency users may authorise); the request waits for authorisation when required | 6.0 | 🆕 D1 | ✅ Done |
| 58 | Internal charge approval: usage counts on completion, the charge stays pending; VA flags, Pod Leader verifies, AM reviews, Senior AM / Director / COO approve, adjust or waive within configurable limits per agency per month; approved charges become eligible for invoicing (invoicing itself stays out of scope, Q6); audited | 6.0 | 🆕 D1 | ✅ Done |
| 59 | Document categories separate from sensitivity: 11 configurable categories; sensitivity stays the access control; existing documents migrated | 4.0 | ✏️ D3 | ✅ Done |
| 60 | Configurable escalation ladder by position (VA → Pod Leader → AM → Director of Virtual Operations → COO), separate rules for urgent requests and approaching expirations | 5.0 | ✏️ Alerts | ✅ Done |
| 61 | Notifications for Desk staff and agency users: in-app list with unread count, role-specific events, financial notices only to authorised agency users, nothing internal shown to agencies; email / in-app preferences with mandatory notices for critical deadlines, security events and approvals | 7.0 | 🆕 Alerts | ✅ Done |
| 62 | Targets: the client's 17 internal targets entered; recurring loss-run follow-up every 3 business days; total elapsed time and the policy expiration shown beside waiting statuses | 3.5 | ✏️ D5 | ✅ Done |
| 63 | Automatic renewal work from policy expirations: outreach 120 days before, remarketing preparation 45–60 days before | 4.0 | 🆕 D5 | ✅ Done |
| 64 | Business calendar per agency: hours, time zone and holidays, used by targets, alerts and turnaround | 3.0 | ✏️ D2 | ✅ Done |
| 65 | Retention settings: unfinished imports expire after 30 days; removed documents recoverable for 30 days, then purged | 3.0 | 🆕 Retention | ✅ Done |
| 66 | Long-term retention: completed task history, audit log and import history kept 7 years (configurable); legal holds and exceptions per agency or request | 2.5 | 🆕 Retention | ✅ Done |
| 67 | Test agency with fictional insureds, policies and an AMS import file | 1.5 | 🆕 | ✅ Done |
| 68 | Pre-launch walkthrough of the client's scenarios, including positions, approvals and credits; fixes; handover report updated | 4.0 | 🆕 | ✅ Done |

---

## 4. Schedule Summary

| Phase | Modules | Hours | v1.0 hours |
|---|---|---:|---:|
| 0 — Foundation | 1–14 | 37.5 | 19.0 |
| 1 — Admin Setup | 15–19 | 13.0 | 10.0 |
| 2 — Insured Accounts | 20–27 | 22.5 | 17.0 |
| 3 — Task System Core | 28–33 | 17.0 | 17.0 |
| 4 — AM Portal & Communication | 34–37 | 11.0 | 11.0 |
| 5 — Subtasks, Service Levels & Oversight | 38–43 | 17.0 | 11.0 |
| 6 — Hardening & Acceptance | 44–46 | 7.5 | 7.5 |
| **Total, original plan** | **46 modules** | **125.5 h** | **92.5 h** |
| 7 — Client feedback before launch | 47–68 | 95.5 | – |
| **Total with Phase 7** | **68 modules** | **221.0 h** | |

**Progress:** All 46 modules of the original plan complete (125.5 h). Handover report: `THE_DESK_HANDOVER.md`. Phase 7 (Modules 47–68, 95.5 h), proposed on 24 November 2026 and revised after the client's answers, is also complete (11 December 2026): **all 68 modules done, 221.0 h**. What remains before real agencies go live is in the handover report, Sections 4 and 5.

The client's answers added **33 hours** (see Section 9), approximately:

| Answer | Added | Where |
|---|---:|---|
| Q2 — flexible imports with policies | 3 h | Module 26 |
| Q3 — agency-side roles and account assignment | 6 h | Modules 5, 23, part of 9 |
| Q4 — need-to-know access and audit log | 4.5 h | Module 8, part of 10, part of 43 |
| Q5 — business-hours service levels, holidays, pausing, escalation | 13 h | Modules 7, 11, 19, 41, parts of 13 and 18 |
| Q6 (+ Q1) — billing tracking, plans, agency AMS profile | 6.5 h | Module 6, parts of 13, 15 and 43 |

At **2–3 hours per day**, the full plan is approximately:

- **46 working days**, one module per day (42 remaining)
- **~9 working weeks** at 5 days per week
- **~11 calendar weeks** allowing for review cycles and client feedback

---

## 5. Data Model Changes

All new collections carry `agencyId` (where applicable) and are indexed on it, matching the existing tenant pattern.

### 5.1 Roles and organisation

```
UserRole           + ACCOUNT_MANAGER, DESK_VA, DESK_ADMIN   (internal staff: agencyId = null)
Agency             + deskEnabled, deskEnabledAt
Pod                name, code, description, isActive
PodMember          podId, userId, isLead
AgencyDeskAssignment  agencyId, primaryAmId, backupAmId
AgencyPodAccess    agencyId, podId, userId? (null = whole pod authorized)
```

### 5.2 Book of business

```
InsuredAccount     agencyId, name, dba, contact fields, address, industry,
                   status, externalRef (AMS id), importBatchId?, convertedFromLeadId?
Policy             agencyId, insuredId, carrier, lineOfBusiness, policyNumber,
                   effectiveDate, expirationDate, premiumCents, status
ImportBatch        agencyId, uploadedById, fileName, columnMapping, rowCount,
                   createdCount, skippedCount, errorRows, status, undoneAt
```

### 5.3 Tasks

```
Task               agencyId, insuredId?, policyId?, parentTaskId?,
                   type, title, description, priority, status,
                   podId, amId, assigneeId?, dueAt, slaDueAt,
                   source (AGENCY | AM | SYSTEM | AI), createdById, aiRunId?,
                   escalated, startedAt, completedAt
TaskEvent          taskId, agencyId, actorId?, kind (STATUS | NOTE | ASSIGN | DOC | ...),
                   visibility (INTERNAL | AGENCY), body, metadata, createdAt   (append-only)
TaskDocument       taskId, agencyId, storageKey, fileName, size, contentType,
                   visibility, uploadedById
TaskRoutingRule    taskType → podId, defaultPriority, turnaroundHours
TaskFollowUpRule   onTaskType + onStatus → createTaskType in podId
```

### 5.4 Status model

| Internal status (team sees) | Agency status (agency sees) |
|---|---|
| `NEW`, `ASSIGNED` | Received |
| `IN_PROGRESS`, `WAITING_ON_CARRIER`, `WAITING_ON_INSURED` *(v1.1)*, `QA_REVIEW` | In Progress |
| `WAITING_ON_AGENCY` | Needs Your Attention |
| `COMPLETED` | Completed |
| `CANCELLED` | Cancelled |

The service-level clock **pauses** in all three `WAITING_ON_…` statuses and resumes when work restarts (Module 13).

Initial request types: `COI`, `ENDORSEMENT`, `ACORD`, `AMS_ENTRY`, `POLICY_UPDATE`, `DOCUMENT_UPLOAD`, `RENEWAL`, `REMARKETING`, `LOSS_RUNS`, `NEW_BUSINESS`, `SUBMISSION`, `PROPOSAL_PREP`, `QA_REVIEW`, `OTHER`.

### 5.5 Additions in revision 1.1 (Modules 5–8)

```
Agency roles       ADMIN = Owner/Admin · AGENT shown as "Producer" · + CSR
User               + bookAccess (ALL | ASSIGNED) — set by the agency admin;
                     Admin always ALL, Producer defaults ASSIGNED, CSR either
InsuredAssignment  insuredId, userId, role (PRODUCER | SERVICE)   — several per account

Agency             + amsSystem (Applied Epic, AMS360, HawkSoft, EZLynx, QQCatalyst, Other)
                   + amsSystemOther, deskInstructions, credentialVaultRef
                     (a pointer to the password manager entry — never a password)
DeskPlan           code (CORE | GROWTH | COMPLETE), name, monthlyPriceCents,
                   allowances { managedAccounts, coi, endorsement, renewal, remarketingCredits }
AgencyDeskPlan     agencyId, planId, allowance overrides, startsOn
Task               + complexity (STANDARD | COMPLEX)
                   + billing: serviceCategory, billableUnits, billingClass
                     (INCLUDED | OVERAGE | NON_BILLABLE), billingStatus, countedInMonth

ServiceLevelTarget taskType, complexity?, priority?, agencyId? (agreement override),
                   businessMinutes  — or —  daysBeforeExpiration (renewal work)
BusinessCalendar   timeZone, working days, start / end time
Holiday            date, name
TaskStatus         + WAITING_ON_INSURED

TaskDocument       + sensitivity (GENERAL | POLICY | FINANCIAL | PERSONAL)
DeskStaffPermission userId, may view FINANCIAL / PERSONAL documents
Task               + restrictedToUserIds (only these staff, plus the AM, may see it)
DeskAuditLog       actorId, action, entity, entityId, agencyId, ip, userAgent, at
                   — every create / change / view / download, append-only
```

---

## 6. Key Design Decisions

- **One app, not a separate product.** Same login, so one person can later hold both an agency role and a Desk role without a second account.
- **One access layer.** Every Desk query goes through `lib/desk/access.ts`. No screen writes its own permission check.
- **One service layer.** Every task change goes through `lib/desk/tasks.ts`, so API routes, follow-up rules and (later) AI all obey the same routing, permissions and history.
- **Rules are data, not code.** Routing and follow-up rules live in the database and are edited by admins.
- **History is append-only.** `TaskEvent` rows are never edited or deleted.
- **Internal by default.** Notes and documents are internal unless explicitly marked agency-visible, so a mistake hides information rather than leaking it.
- **Cross-tenant access returns 404, not 403**, consistent with the proposal system.
- **Need-to-know for Desk staff (v1.1).** A VA does not browse an agency's book. They reach an insured or policy only through a task they are authorized to work: agency authorization × pod × any named restriction on the agency or task. Financial and personal documents need an explicit permission on top of that.
- **Credentials are never stored (v1.1).** The Desk keeps only a pointer to the password-manager entry for an agency's AMS or carrier logins.
- **Everything is logged (v1.1).** Every create, change, view and download goes to an append-only audit log, separate from the task history the agency sees.
- **Billing is classified at completion (v1.1).** When a task is completed, it is counted against the agency's monthly allowance for its service category and marked included, overage or non-billable. Invoicing is out of scope, but the data is accurate from day one.
- **Service levels are business time (v1.1).** Targets are measured in working hours on the Desk calendar, skip weekends and holidays, and pause while waiting on the agency, insured or carrier.

---

## 7. AI Readiness (no AI features in this plan)

- `Task.source = AI` and `Task.aiRunId` link AI-created work to the existing `AiRun` audit trail.
- AI-created tasks arrive as suggestions that a person accepts, in line with the existing AI guardrails in `AI_ROADMAP.md`.
- Structured types, statuses and policy dates make later automation possible: renewal tasks from expirations, document extraction into task fields, next-step recommendations.

---

## 8. Out of Scope for This Plan

- Individual workflows: renewal pipeline, COI workflow, endorsements, new business / submissions, QA checklists
- **Automatic renewal generation** from expiration dates. The data, indexes and expiration-anchored targets (90–120 / 45–60 days) are in place, so this is the first workflow to build next.
- AMS integrations (Applied Epic, AMS360, HawkSoft, EZLynx, QQCatalyst, etc.). AMS work is manual tasks for Pod 1.
- Storing carrier or AMS passwords. These stay in the client's password manager.
- AI features (task creation, extraction, drafting, recommendations)
- Invoicing and payment processing. Billable activity is tracked (Modules 6, 13, 43).
- The agency-facing usage dashboard. Usage data and an internal usage view are built (Module 43); the agency-facing version follows.
- Insured-facing (end-customer) portal

---

## 9. Client Answers (received 27 October 2026)

| # | Question | Client's answer | How the plan uses it |
|---|---|---|---|
| Q1 | AMS platforms | Any AMS: Applied Epic, AMS360, HawkSoft, EZLynx, QQCatalyst, others. AMS work is manual for Pod 1. Each agency's profile records its AMS and agency-specific instructions. Integrations later. | AMS system + instructions on the agency's Desk profile (Modules 6, 15). AMS integrations stay out of scope. |
| Q2 | Upload contents | Insured- and policy-level: named insured / DBA, address, contact, assigned producer, policy number, carrier, line, effective / expiration dates, premium, status. Several policies per insured. Flexible column mapping, preview, then import. Insured-only files allowed. Expiration dates are key for future renewals. | Fields already modelled in Module 3; the producer is linked through account assignment (Module 5). Mappings are remembered per agency (25). Multi-row grouping, insured-only rows and producer matching (26). |
| Q3 | Agency-side users | Owner/Admin sees everything. Producer sees assigned accounts unless granted more. CSR sees assigned accounts or the whole book. The agency admin manages this. Several producers / service staff per account. | CSR role, book-access setting, `InsuredAssignment` (5), access rules (9), admin screen (23). |
| Q4 | VA data access | Need-to-know: agency authorization, pod, individual permissions, task requirements. Restrict agencies or tasks to specific employees. Log all actions. Never store carrier / AMS passwords. | Sensitivity categories, staff permissions, task restriction, audit log (8), VA access rules (10), document logging (30), audit viewer (43). Credentials not stored. |
| Q5 | Turnaround targets | Configurable by type, priority and agency agreement. Initial targets below. Business hours, weekends, holidays, pause while waiting, overdue alerts, escalation to the AM then the Operations Manager. Internal targets, not guarantees. | Targets model and seed (7), SLA engine (11), pause / resume (13), editors (18, 19), escalation (41), metrics (42). |
| Q6 | Billing | Monthly retainer tiers (Core $1,500, Growth $2,500, Complete from $4,000) with allowances for managed accounts, COIs, endorsements, renewals and remarketing credits; overages billed separately. Track billable activity now; invoicing later. | Plans, allowances and task billing fields (6), classification at completion (13), usage view (43). |

**Client's initial turnaround targets** (seeded in Module 7, editable in Module 18):

| Request | Target |
|---|---|
| Standard COI | 4 business hours |
| Complex COI | 1 business day |
| Standard endorsement | 2 business days |
| Complex endorsement | 3 business days (or per carrier response) |
| AMS data entry / update | 1 business day |
| New-business submission preparation | 2 business days after complete information |
| Routine document request | 1 business day |
| Renewal outreach | Start 90–120 days before expiration |
| Renewal remarketing preparation | 45–60 days before expiration |

---

## 10. Decisions and Remaining Details

**Decisions made in this revision.** These are design choices for the client to see and correct if needed:

- **Existing roles are reused.** The platform's `ADMIN` role is the agency Owner/Admin. The existing `AGENT` role is shown as **Producer**, because agents already use leads and proposals and keep doing so. A new **CSR** role is added. The agency's CSR is labelled "CSR" throughout, to avoid confusion with the Desk's own Account Manager.
- **"Operations Manager" is the `DESK_ADMIN` role,** shown with that label. Escalations go to the assigned AM first, then to Desk Admins.
- **Complexity is chosen by the agency** when submitting (Standard by default). The AM or VA can reclassify it, and every reclassification is logged, because it affects both the target and billing.
- **Follow-up tasks are non-billable by default** (for example, the AMS update after a renewal), since they are part of the parent service. This is configurable per rule.
- **Renewal targets are anchored to the expiration date** rather than counted from creation. The target model supports both from the start.
- Internal staff (`ACCOUNT_MANAGER`, `DESK_VA`, `DESK_ADMIN`) have no `agencyId`; their access comes only from Desk assignments.
- `SUPER_ADMIN` keeps full access and can act as Desk Admin.

**Details still needed from the client.** None blocks work. Each is configurable, so a placeholder is used until confirmed:

| # | Detail | Needed by | Placeholder until then |
|---|---|---|---|
| D1 | Monthly allowances per tier (managed accounts, COIs, endorsements, renewals, remarketing credits) and which services can be billed as overage | Module 13 | Plans created with zero allowances; editable |
| D2 | Desk business hours, time zone and holiday list | Module 11 | Mon–Fri 9:00–17:00 US Eastern; US federal holidays; can be changed in the Module 19 editor once confirmed |
| D3 | Document sensitivity categories: are General / Policy / Financial / Personal the right four? | Module 8 | Those four |
| D4 | Can a Producer submit requests for accounts outside their assignment? | Module 9 | No: only accounts they can see |
| D5 | Targets for ACORD, Loss Runs, Proposal Prep, QA Review and Other (none given) | Module 12 | ✅ Given on 24 November and entered in Module 62 (seeded where missing) |

## 11. Client Feedback Before Launch (received 24 November 2026)

**Answered and already supported, no change:** document access by agency, user permission and sensitivity, with every view, download and change logged; Financial and Personal documents off for VAs by default and granted individually; pods never grant agencies by themselves, and each agency authorises whole pods or named VAs; the four pods as listed; Producers limited to assigned accounts, with the agency admin able to give the whole book; per-agency plan overrides; subtasks and QA reviews never billed; configurable targets by type, complexity and agency; working time measured apart from waiting. D2 default (Mon–Fri 9:00–17:00 US Eastern, federal holidays off) confirmed.

**Values received:**

- **Plans (D1):** Core $1,500/month: 100 managed accounts, 30 COIs, 15 endorsements, 10 renewals, 1 remarketing credit. Growth $2,500: 250, 75, 30, 25, 3. Complete from $4,000: 500, 150, 60, 50, 6. Implementation fee $1,000 one-time.
- **Overage prices:** COI $7 standard / $15 complex; endorsement $15 / $30; renewal $75 small commercial / from $175 middle-market; remarketing $175 / $450 (Complete: $150 / $400); new-business submission $100 / $250; full quote management $250 / $600; rush +50 %. Remarketing uses 1 credit (small commercial) or generally 3 (middle-market); credits roll over 90 days, with a configurable cap.
- **Targets (D5):** COI 4 business hours standard / 1 business day complex; endorsement 2 / 3 business days; AMS data entry 1 day; ACORD 1 day; loss-run initiation 4 hours, follow-up every 3 business days; proposal 1 / 2 days; QA review 4 hours / 1 day; new-business submission 2 days; routine document requests 1 day; other 2 days; renewal outreach from 120 days before expiration; remarketing preparation 45–60 days before.
- **Escalation:** 2 business hours before: assigned VA. Missed: VA and Pod Leader. 4 business hours over: Pod Leader and AM. 1 business day over: Director of Virtual Operations and AM. 2 business days over: Operations Manager. Separate rules for urgent requests and approaching expirations.
- **Retention (provisional):** unfinished imports 30 days; removed documents recoverable 30 days; completed task history, audit log and import history 7 years; with legal holds and exceptions.
- **Document categories (D3):** General, Policy, Financial, Personal, Quotes, Applications, Loss Runs, Certificates, Proposals, Underwriting, Agency Internal; configurable, and separate from sensitivity.

**Open questions (asked 24 November 2026, answered the same day — see below):**

1. What can a Senior Account Manager do that an Account Manager can't?
2. Is small commercial vs middle-market set per account or per request, and by whom?
3. Who approves, adjusts or waives overage, and must a charge be approved before it counts?
4. Is the remarketing-credit cap per plan, per agency, or both?
5. Are in-platform notifications for Desk staff only, or for agency users too?
6. Should the Director of Virtual Operations see billing and agency settings, or operations only?

**Still to come from the client:** R2 credentials (dedicated private production bucket, Object Read & Write on that bucket only), the initial team, the first agency's details, and the go-live date (after the pre-launch walkthrough).

### The client's answers (24 November 2026)

- **Organisation:** Founder / CEO → COO (replaces the Operations Manager) → two departments. **Virtual Operations:** Director of Virtual Operations → Pod Leaders → VAs. **Agency Operations:** Director of Agency Operations → Senior Account Managers → Account Managers. Roles, permissions, reporting lines, financial limits and escalation rules must be configurable in the Super Admin portal; one person may hold several positions. Reporting lines never grant sensitive documents or unauthorised agency data.
- **Senior Account Manager:** sees the agencies, accounts and requests of the AMs they supervise; covers absences; reassigns agencies between authorised AMs; monitors AM performance, service levels and utilization; handles escalated complaints; reviews and approves completed work; approves overages; adjusts or waives up to a limit; overrides classifications. Cannot change contracts, pricing or contracted allowances. The Director of Agency Operations oversees all Senior AMs, AMs and agency operations, with agency settings, billing, utilization and approvals within their authority.
- **Classification:** Small Commercial, Middle-Market, Complex / Custom, on the account by default and overridable per request. Based on complexity, policies, locations, underwriting, markets and workload, not premium alone. The AM sets it; Senior AM, Director of Agency Operations and COO override it; VAs and Pod Leaders can only flag. Billing changes need a reason and are audited.
- **Overage approval:** usage counts when the service is completed; the charge stays pending until approved, then becomes eligible for invoicing. VA flags; Pod Leader verifies; AM reviews and requests adjustments; Senior AM approves standard overages and adjusts or waives up to $100 per agency per month; Director of Agency Operations up to $500; COO within delegated authority; CEO / authorised administrator for exceptions and contracted pricing. Limits configurable. The Director of Virtual Operations has no billing authority by default. **Agency settings:** authorise standard overages automatically, require approval before billable work begins, monthly and per-request spending limits, which agency users may authorise. Internal subtasks, routine QA and corrections never create duplicate charges. All approvals, adjustments and waivers audited.
- **Credits:** per plan with agency overrides. Core 1 a month, maximum balance 3; Growth 3 / 9; Complete 6 / 18. Expire 90 days after issue, oldest used first. Small commercial remarketing 1 credit, middle-market generally 3, Complex may need custom pricing. Reserved when an authorised remarketing request begins, used on completion, released on cancellation unless billable work was performed and approved. Track issued, available, reserved, used, expired and adjusted. Director of Agency Operations, COO and authorised administrators adjust allowances and caps within their authority.
- **Notifications:** in-app for Desk staff and agency users, specific to role and permission. Staff: assignments, reassignments, upcoming deadlines, overdue, escalations, QA and corrections, internal messages, agency responses, billing approval requests, workload and capacity alerts. Agency: request confirmations, status updates, requests for information, completions, upcoming renewals, documents for review, messages, approval requests, overage authorisation requests, allowance and credit balance alerts; financial ones only to authorised agency users; never internal QA, staffing, performance, internal notes or reassignments. Email and in-app preferences configurable, with mandatory notices for critical deadlines, security events and required approvals.
- **Director of Virtual Operations:** operational access: all pods and Pod Leaders, VA profiles and assignments, queues and workload, productivity, SLA, turnaround, QA and capacity reporting, operational escalations, authorised agency operating instructions, agency allowances and utilization read-only. Creates and manages pods, manages Pod Leaders, assigns VAs within authorised agencies, distributes work. No default access to pricing, invoices, payment or company financial information, billing adjustments, subscription or contract changes, or sensitive-document permission administration. Department dashboards for both Directors; a consolidated dashboard for the COO.
- Marketing, accounting, finance, sales and engineering are separate departments, outside this hierarchy.

**Still open (asked 24 November 2026):** the Senior AM's sign-off on completed work, AM coverage dates, and workload and capacity alert thresholds.
