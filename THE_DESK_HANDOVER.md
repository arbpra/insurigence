# The Desk — Handover Report

**Date:** 22 November 2026, updated 19 December 2026 (fixes from the client's first user testing)
**Covers:** the 46 modules of the Desk build plan (`THE_DESK_BUILD_PLAN.md`), 125.5 hours in total, and Modules 47–61 (positions, permissions, reporting lines and cover, Pod Leaders, dashboards, classification, plans, overage prices, remarketing credits, overage authorisation, charge approval, document categories, the escalation ladder, notifications) from Phase 7
**Code:** merged into `main` and deployed to https://insurigence.ai (Modules 47–48 on 26 November 2026)

---

## 1. Summary

The Desk foundation is built and tested. Inside the existing Insurigence app, with the same login and database, an agency can:

- upload its book of business;
- send work to The Desk;
- follow every request in one place.

Behind the scenes, Account Managers and the VA pods do the work.

Everything in the plan's scope is in place:

- the four views;
- insured accounts and imports;
- tasks with routing, subtasks, documents, notes and history;
- need-to-know access for Desk staff;
- business-hours service levels with alerts and escalation;
- billable-activity tracking.

It is live on https://insurigence.ai: the code is deployed, the database is updated, the overdue-alert schedule runs, a real email has arrived, and documents upload to file storage (R2, 16 December). Two things remain before real agencies use it (**Section 4, Going live**):

- confirm the allowances still missing: new business and general service (Module 54 entered the client's other figures);
- confirm two overage prices: whether new-business submissions ($100 / $250) and full quote management ($250 / $600) go by small commercial / middle-market, and which request types they cover.

**Section 5** lists the decisions that are yours to make.

---

## 2. What you have

### The four views

| View | Who uses it | Where | What it does |
|---|---|---|---|
| **Agency Portal** | The agency's Owner / Admin, Producers and CSRs | `/desk` | Overview of what needs their attention, all requests with simple statuses, sending a new request, accounts and policies, importing the book (Owner / Admin), messages with their Account Manager, and who in the agency sees which accounts (Owner / Admin) |
| **Account Manager Portal** | Account Managers | `/desk-ops` | Dashboard of open, due-soon and overdue work and upcoming renewals; each agency's accounts and work; messages with agencies; turnaround figures |
| **Pod / VA Portal** | VAs | `/desk-ops` | Their pod's queue to pick work up from, "My tasks", and the working page for a request: status, notes, documents, subtasks and history |
| **Insurigence Admin** | The COO, the Directors and the Super Admin, each as their position allows | `/super-admin/desk` and `/desk-ops` | Desk setup: agencies, staff, pods, routing and targets, business calendar, follow-up rules. Operations: workload across all agencies with reassigning and escalating, turnaround, monthly usage against plans, and the audit log |

Each person sees only the menu items they may use. A page they may not open sends them away, and the data behind it is refused as well.

### Positions and permissions (Modules 47–48)

What Desk staff may do comes from the positions they hold, which the **Super Admin** manages at `/super-admin/desk/positions`.

- **Each position has** a reach (all agencies, supervised, assigned, or pod authorisation only), a set of permissions, and the position it reports to.
- **One person can hold several** positions and gets everything they allow. A change applies on their next request.
- **Seven are set up:** Chief Operating Officer (replaces the Operations Manager), Director of Virtual Operations, Pod Leader, Virtual Agent, Director of Agency Operations, Senior Account Manager and Account Manager.
- **A new invite starts in the position for its role:** Operations Manager → COO, Account Manager → Account Manager, VA → Virtual Agent. Assign the Directors, Senior Account Managers and Pod Leaders on the Positions page.
- **A position or reporting line never opens sensitive documents or agency data by itself.** Restricted requests, document permissions and pod authorisation still apply.
- **Plans and prices:** only the COO and the Super Admin change them by default.
- **Alerts by position** came with Module 60 (the escalation ladder, below).

### Account Managers: reporting lines, cover and reassignment (Module 50)

On **Desk Operations → Account Managers**, for the COO, the Director of Agency Operations and Senior Account Managers (permission "Cover and reassign Account Managers"):

- **Who reports to whom,** person by person. Set by those who reach every agency. A Senior Account Manager then sees the agencies, accounts and requests of everyone below them, but no Financial or Personal file, restricted request or permission beyond their own position's.
- **Cover for an absent Account Manager,** from a start to an end date. The person covering works the absent AM's agencies and is sent what they are sent. It ends by itself at the end date, or can be ended early.
- **Moving an agency** to another Account Manager. Its open requests follow.
- A Senior Account Manager does all of this for themselves and the people below them only, and can't change reporting lines.
- When someone loses an agency this way, open work they can no longer reach goes back to the queue.

### Pod Leaders (Module 51)

- **Who leads a pod** is set on **Desk setup → Pods** by the COO and the Director of Virtual Operations: "Make Pod Leader" next to a member. Only someone in the Pod Leader position (or another position that hands out work in a pod) can be made one. A pod can have more than one.
- **A Pod Leader assigns, reassigns, escalates and moves work in the pods they lead,** and sees those pods on the **Workload** page. In other pods they belong to, they pick up work like any VA. To appoint one: give them the Pod Leader position on the Positions page, add them to the pod, then make them its leader.
- **Which VAs work for an agency:** for a pod the agency already authorises, the Director of Virtual Operations chooses every VA in the pod or named VAs only (Pods → Agency access). Authorising a pod for an agency stays in agency setup.

### Dashboards (Module 52)

- **Dashboards** in the operations sidebar. The **Virtual Operations** dashboard shows each pod and each person: open work, what was completed in the period and how much met its target, QA (passed or sent back for correction), and capacity. The **Agency Operations** dashboard shows each agency and each Account Manager: open work, completed work and targets, this month's use against the allowances, and what awaits a decision.
- **Who sees what:** the COO both; the Director of Virtual Operations every pod, with allowances read-only; a Pod Leader the pods they lead; the Director of Agency Operations every agency; a Senior AM their own and their team's agencies. Prices never appear on the dashboards.
- Who has a dashboard is a permission on each position (Positions page), so it can be given to another position or taken away.

### Classification (Module 53)

- Each account is **Small Commercial**, **Middle-Market** or **Complex / Custom**, shown on its page to Desk staff only. Its requests take it; a single request can have its own.
- The **Account Manager** sets it the first time. The **Senior AM**, the **Director of Agency Operations** and the **COO** change it, giving a reason. **VAs, Pod Leaders and Account Managers** flag a request or its account for a change, from the request page; the flag shows on the request, on the account page and on the Agency Operations dashboard until the classification changes or the flag is dismissed.
- Every change is in the account's history or the request's internal history, with its reason, and in the audit log. Agency users never see any of it.

### Plans (Module 54)

- **Desk setup → Plans** lists each plan: its monthly price, managed accounts, monthly allowances, remarketing credits and maximum balance, and the one-time implementation fee. The client's figures are entered. New plans, such as a custom plan for one agency, are created there.
- By default only the **COO** and the **Super Admin** change plans; the **Director of Agency Operations** sees them read-only.
- An agency's own price, allowances, credits and fee are set in its Desk setup; empty fields use the plan's.
- **New business and general service have no allowance yet:** until one is set on the Plans page, that work waits unclassified for billing.

### Overage prices (Module 55)

- **Desk setup → Plans → Overage prices** lists what work beyond an allowance costs: by standard / complex or by small commercial / middle-market, with "from" prices, the rush surcharge (50 %) and a plan's own prices (Complete's remarketing). The client's prices are entered.
- When overage work is completed, its charge is recorded with the price as it was then: the amount, or "custom" for Complex / Custom work, or "no price" where none applies. A later price change doesn't alter it.
- **Rush** is marked by staff in the request's review, at the agency's request; the agency sees it on its request.
- Subtasks, QA reviews, follow-ups and corrections of our own work are never charged.
- Charges are approved, adjusted or waived in Module 58; they are not invoiced.

### Remarketing credits (Module 56)

- Each agency on a plan gets its **remarketing credits** on the 1st of each month (its plan's, or its own), topped up only to its maximum balance. Credits last **90 days**; the oldest are used first.
- A remarketing request takes **1 credit for small commercial, 3 for middle-market**, or the number set in its review. Complex / Custom is priced individually.
- Credits are **reserved when work begins, used on completion, given back on cancellation.** Without enough credits, the work is charged as an overage at the remarketing price, authorised first if the agency asks for that (Module 57).
- **Usage → an agency's line** shows the balance, each month's credits and the history. The COO and the Director of Agency Operations can add or remove credits there, with a reason.
- Credits are issued, expired and settled by the run that follows the alert check (every 15 minutes on the live site, inside the app).

### Overage authorisation (Module 57)

- An agency can **require approval before work beyond its plan begins**: on its **Team** page (its Owner / Admin), or on its Desk page (the Director of Agency Operations, the COO). By default it doesn't, and work goes ahead as an overage.
- It can let **standard overages** (a listed price) go ahead automatically, up to a limit per request and per month, and name who besides its Owner / Admin may authorise.
- When work is about to begin on such a request, it **waits on the agency** (its clock stopped) and those who may authorise are emailed. They see the expected charge on the request and **authorise** (work starts) or **decline** (the request is cancelled).
- Without a classification, a request whose price depends on it can't be started until it is classified. After 2 business days without an answer, the Account Manager is told.

### Charge approval (Module 58)

- Every overage charge waits for approval in **Desk Operations → Charges** (and on the request). Approved charges are eligible for invoicing; waived ones charge nothing.
- A VA who worked the request can **flag** it for a billing review; the pod's leader **verifies** the flag; the Account Manager **reviews** it. None of these is required before approval.
- The **Senior AM** approves listed charges; the **Director of Agency Operations** and the **COO** also set the amount of "from", Complex / Custom and unpriced charges.
- Adjusting down or waiving counts toward a **monthly limit per agency, everyone's together**: Senior AM $100, Director $500, COO $1,000; the Super Admin has none. The Super Admin changes a position's limit on the Positions screen.

### Document categories (Module 59)

- Whoever attaches a file chooses **what kind of document it is**: General, Policy, Financial, Personal, Quotes, Applications, Loss Runs, Certificates, Proposals, Underwriting or Agency Internal.
- Each category **suggests a sensitivity**, which the person attaching can change. **Who can open a file still depends on its sensitivity alone**, so Financial and Personal files stay closed to those without the permission, whatever the category.
- Files attached before categories are filed by their sensitivity when the Desk seed runs.
- **Desk Admin → Document categories** (the COO): rename, describe, reorder, change a suggestion, add or switch off. Files keep their category and sensitivity.

### The escalation ladder (Module 60)

- As a request nears and passes its internal due time, **the people each step names are emailed**, in business hours. The standard ladder is yours: 2 hours before, the VA; missed, the VA and Pod Leader; 4 hours over, the Pod Leader and Account Manager, and the request is escalated; 1 day over, the Director of Virtual Operations and the Account Manager; 2 days over, the COO.
- **Urgent requests** and requests whose **policy expires within 30 days** have their own, shorter ladders (proposals to confirm, Section 5).
- A step names people by their relation to the request (its VA, Pod Leader, Account Manager) or by position. Only people who can open the request are told; if none can, the COO and Operations Managers are.
- **Desk Admin → Escalation ladder** (the COO, the Director of Virtual Operations): change each step's time, who it tells and which step escalates. Changes apply from the next check.

### Notifications (Module 61)

- **Everything that is emailed also appears in The Desk:** a bell at the top of every Desk page shows how many are unread (refreshed every minute), and **Notifications** in the menu lists them all, newest first. Opening one marks it read and goes to the request or page it is about.
- **New notices.** For **agencies**: a confirmation when a request is received; updates when it starts, resumes, is cancelled or gets a note shared with them; a document shared with them; remarketing credits expiring within 30 days. For **staff**: a request moved away from you; ready for QA review (to the Account Manager); corrections requested (to the VA); an internal note on a request you have or look after; an overage charge waiting for approval (to those who approve charges). For **both**: your access changed (a position given or taken, its permissions, sensitive-document access, an agency role or book access).
- **Each person chooses email, in-app or both** for each kind, on the Notifications page. **Overdue and escalated requests, approvals (overage authorisation, unanswered authorisations, charges to approve) and access changes are always sent both ways**, whatever is chosen.
- **Defaults:** most kinds both ways; "moved away from you", internal notes and request updates in-app only.
- **What agencies never get:** QA, staffing, reassignments, escalations, internal notes or charges. **Financial notices** (an overage to authorise, credits expiring) go only to the agency's Owner / Admins and the people it named to authorise overages.
- A notification is listed only while its person could still be told it: someone who loses access to a request no longer sees what was said about it. Like the emails, notifications never hold a request's title, details, notes, messages, file names or due dates.

### How a request flows

1. An agency sends a request for one of its accounts.
2. It is routed to the right pod with the agency's Account Manager attached, and gets its service-level target.
3. A VA picks it up, or the Account Manager assigns it.
4. The VA works it. If they need something, they ask the agency, which pauses the clock; the agency's reply restarts it.
5. Waiting on the carrier or the insured pauses the clock the same way.
6. Optionally, QA review.
7. It is completed. Completion counts it against the agency's monthly allowance, and a follow-up task is created where a rule says so (for example, the AMS update in Pod 1 after a renewal).
8. The agency sees it completed, with its history.

Each step is recorded in the request's history. Every action by anyone is also recorded in a separate audit log.

### Targets and follow-ups (Module 62)

- **All 17 of your internal targets are loaded** (your 24 November answers), adding ACORD (1 business day), loss runs (sent within 4 business hours, then a follow-up every 3 business days), proposals (1 / 2 days), QA review (4 hours / 1 day) and other work (2 days). Any target you have already set yourself is left alone.
- **Follow-ups while waiting.** In **Desk Admin → Routing & targets**, any target can ask for a follow-up every 1–30 business days while a request waits on the **carrier or the insured**. When it's time, whoever has the request (else its Account Manager) gets **"Follow up on request #N"** by email and in The Desk, and the request's internal history records it. Then the next one is set. Waiting on the agency never triggers follow-ups.
- **Beside a waiting status**, staff see how long the request has been open in all (waiting included), when its policy expires (amber within 30 days, red once expired) and when the next follow-up is due. Agencies never see this.

### Automatic renewals (Module 63)

- **Per agency, off until you turn it on** (the agency's Desk setup page: "Open renewal requests automatically"), because renewals count against the plan's allowance.
- When on, each active policy gets a **renewal request 120 days before it expires** (due 90 days before), unless one was already filed for it. The agency's Owner / Admins and its Account Manager are told.
- **60 days before**, each open renewal request gets an internal **"Remarketing preparation"** subtask (due 45 days before). It is never billed and uses no remarketing credit; if the account is remarketed, file a remarketing request as usual.
- The days follow the renewal and remarketing targets on the Routing & targets page. A cancelled automatic renewal isn't opened again for that term. Policies already within 90 days of expiration when it is switched on are left for the Account Manager.

### Business calendar per agency (Module 64)

- **Desk Admin → Business calendar → Agency calendars.** An agency can work its **own hours and time zone**, **skip the Desk holidays** (for one that works on US federal holidays), and have **its own days off**. Only Desk operations (the COO, the Director of Virtual Operations) can set it.
- That agency's requests then run on its calendar: due dates, waits, alerts, follow-ups and turnaround. **Billing months stay on the Desk's time zone**, so every agency's month turns over together.
- Open requests keep the due dates they have; a change applies to new ones. An agency you haven't set up runs on the Desk calendar as before. Its Desk setup page shows which calendar it uses.

### Retention (Module 65)

- **Desk Admin → Retention.** Two periods, **30 days each** as you proposed, which Desk operations (the COO, the Director of Virtual Operations) can set anywhere from 7 to 365 days. Every change is logged.
- **Unfinished imports** (uploaded, never committed) are removed, rows and all, once they have gone that long without a change. The agency's Import page shows the date. Committed and undone imports are kept: they are the import history (Module 66).
- **Removed documents** can be restored for that long, from **"Recently removed"** under the request's documents: by an Account Manager or anyone above, for any file they can see, and by whoever removed it while the request is open. Then the stored file is deleted for good; the request's history still shows it was attached and removed. Restoring is logged and shows in the history.
- Both are done by the scheduled check, which already runs every few minutes. **A shorter period applies to what is already waiting**, at the next run; the screen warns before saving.

### Long-term retention and legal holds (Module 66)

- **Three more periods on the Retention screen, 7 years each** as you proposed, settable from 1 to 25 years by Desk operations:
  - **closed requests**: a completed or cancelled request is deleted 7 years after its last activity, with its subtasks, history, notes, files and notifications. A request waits while any subtask is still open or recently active;
  - **the audit log**: entries are deleted 7 years after they were written;
  - **import history**: a committed or undone import, with its rows, is deleted 7 years after its last change. The accounts and policies it added stay in the book.
- **What stays when a request goes:** the remarketing-credit ledger, which keeps its balances, and the record that stops a renewal being opened twice. Neither is linked to the request any more. The deletion itself is logged with the request number and counts, never its title. Billing figures for a month more than 7 years old go with its requests.
- **Agencies with their own periods.** Any of the five periods can be set differently for one agency, longer or shorter, with a note. A period left empty follows the Desk's.
- **Legal holds.** Desk operations can place a hold on a whole agency, or on one request by its number, with a reason. A hold on a request covers that request and all its subtasks. While a hold is in place **nothing it covers is deleted**: not the 30-day items and not the long-term ones. Lifting a hold needs a note. Holds are logged and kept as a record after they are lifted. Desk staff see "On legal hold" on the request; agencies are never told.
- **The live site:** nothing is old enough yet. The oldest record is from 2026, so the first long-term deletions would come in late 2033.

### After the first user testing (19 December)

- **The Commercial GL intake form** ("No active Commercial GL intake form found"). Only agencies that signed up by themselves were given the standard form. Agencies created by the Super Admin, the demo and the test agency got none, so their intake failed. Now every agency gets the form when it is created, and the deploy adds it to any agency without one. A form an agency has switched off stays switched off. Removing the demo or the test agency now also removes its intake form, intakes, leads, quotes and proposals, and any stored quote documents.

- **New requests on the Account Manager's Overview.** A request the agency sends goes to its pod's queue, and its Account Manager is told under the bell, but the Overview only counted it. The Overview now opens with a **New requests** tile and list: requests sent in that nobody has picked up yet, newest first, from the manager's own agencies (every Desk agency for the COO and Directors). Each shows its agency, type, pod (or "not routed"), who sent it (or "Opened automatically" for automatic renewals), how long ago, and an Urgent or High badge. A request leaves the list once someone picks it up.

- **The Overview in tabs.** The count tiles stay at the top. Below them, the lists are now tabs, each with its count: **New requests** (the default), **To review**, **Overdue**, **Your agencies** and **Renewals**. Clicking the New requests, Overdue, To review or Renewals tile opens its tab. The tab and the renewal window are kept in the address, so a reload or a shared link opens the same view (for example `/desk-ops?tab=renewals&renewals=90`). The tabs work from the keyboard (arrow keys, Home, End) and with screen readers.

### Your answers (27 October), and how they were met

| Your answer | In The Desk |
|---|---|
| **Q1. Any AMS; AMS work is manual for now** | Each agency's Desk profile records its AMS and its own instructions for the team. AMS work goes to Pod 1 as tasks. |
| **Q2. Flexible imports, several policies per insured** | Upload any CSV or Excel export, then match its columns once (remembered per agency). You get a preview with errors before anything is saved, grouping of several policies under one insured, files with insureds only, and producer matching. An import can be undone. |
| **Q3. Owner / Admin, Producer, CSR** | The Owner / Admin sees everything and manages access. A Producer sees their assigned accounts. A CSR sees their assigned accounts or the whole book, as the Owner / Admin chooses. An account can have several producers and service staff. |
| **Q4. Need-to-know for VAs, everything logged, no passwords** | A VA sees only work for agencies that authorised their pod or them by name, in their own pod. They reach accounts only through that work. Financial and personal documents need a separate permission. An Account Manager or Operations Manager can restrict a request, with its subtasks, to named VAs, with a reason; VAs and the agency never see who is named or why. Every action is logged. No passwords are stored: The Desk keeps only a pointer to the entry in your password manager, and password-like text typed into The Desk is refused. |
| **Q5. Business-hours targets, pausing, escalation; internal only** | Your initial targets are loaded and can be edited. They count business hours on the Desk calendar, or an agency's own (Module 64), and skip weekends and holidays. The clock pauses while waiting. Overdue alerts climb an escalation ladder by position (the VA, Pod Leader, Account Manager, Director of Virtual Operations, COO), with shorter ladders for urgent requests and expiring policies, editable on screen (Module 60). Agencies never see targets or due dates. |
| **Q6. Track billable activity now, invoice later** | Plans (Core, Growth, Complete) and per-agency allowances. Each completed request is classed as included, overage or non-billable. A monthly usage page shows each agency against its plan. There is no invoicing yet, as you asked. |

---

## 3. How it was tested

- **68 automated test suites** with **5,705 checks**:
  - 43 Desk suites from Modules 1–44;
  - the demo walkthrough (83 checks);
  - restricting a request to named people (57 checks);
  - positions (75 checks), access by position (91 checks) and Pod Leaders (94 checks), the dashboards (62 checks), classification (67 checks), plans (64 checks), overage prices (87 checks) and remarketing credits (88 checks) and overage authorisation (85 checks), charge approval (92 checks), document categories (81 checks), the escalation ladder (54 checks), notifications (107 checks), targets and follow-ups (93 checks), automatic renewals (53 checks), agency calendars (79 checks), retention (99 checks) and long-term retention and legal holds (117 checks), the test agency (67 checks) and the pre-launch walkthrough (90 checks, below);
  - the two older text-matching and user-responses suites (25 checks).

  They all pass. They run against the real database through the real API routes, signed in as real people. Each one cleans up its own temporary records.
- **Permission suite (Module 44):** 123 checks that each person can do only what their role allows:
  - one agency's data can never be reached from another agency;
  - Producers stay within their accounts;
  - VAs see only what they are authorised for;
  - sensitive documents need the right permission;
  - restricted requests stay restricted;
  - internal notes never reach the agency.
- **Deliberate faults:** in many modules, mistakes were planted in the code on purpose, to prove the tests notice them. Nearly all were caught. Every miss either could do no harm or led to a stronger test.
- **Page walkthrough (Module 45),** on a production build, as six different people:
  - every page in each person's menu opens without an error;
  - each menu holds exactly the right items;
  - other areas send people away.

  The median page time was about 1 second.

### The pre-launch walkthrough (Module 68)

`script/verify-desk-walkthrough.ts` loads the test agency (Section 6) on a test database and walks your scenarios as each person in turn, through the same code the pages use. Then it removes everything. Most scenarios also check that the wrong person is refused.

| # | Scenario | Who | What was confirmed |
|---|---|---|---|
| 1 | The team | everyone | Each person signs in to their own side; the Account Manager and backup are in place. |
| 2 | A certificate | Producer → Service VA | It is filed on the Producer's own account and routed to Service / AMS, with the Account Manager and a due date. The VA picks it up, works it and completes it. It is within the plan, so there is nothing to bill. The other Producer, the Renewals VA, and a VA passing work to someone else are all refused. |
| 3 | The plan | COO | The COO sets no endorsements or renewals included, and turns on automatic renewals. The Account Manager and the Director of Virtual Operations are refused. |
| 4 | Overage authorisation | Owner / Admin, CSR | Standard and complex endorsements have listed prices ($15, $30), so they go ahead automatically within $250. A Middle-Market renewal is priced "from", so it waits on the agency with its clock stopped. The Owner / Admin is told in the app and sees the expected charge; the Account Manager sees it waiting, without the amount. The Owner / Admin authorises; the CSR declines another, which cancels it. A Producer and the Desk can't decide. |
| 5 | Charge approval | VA → Pod Leader → AM → Senior AM / Director / COO | Flag (a note is required), verify, review. The AM can't approve and sees no amounts. The Senior AM approves at a lower price (a reason is required) and waives two. A third would take $105 off this month, which is beyond $100, so it is refused with the reason given. The Director waives it, and the COO approves at the list price. Only the Director sets the amount of the "from" renewal. A listed charge can't be raised. Every step is in the audit log, with no amounts or notes. |
| 6 | Remarketing credits | Renewals VA | Growth issues 3 credits. Starting the request holds 1 and completing it uses it; cancelling gives it back. |
| 7 | Classification | VA, AM, Senior AM | The AM can't change a classification that is already set. The VA flags it instead, and the Senior AM changes it with a reason, which closes the flag. The AM raises a priority with a reason; a VA can't. |
| 8 | Escalation and alerts | AM, the alert check | The AM escalates with a reason; a VA can't. The managers are told; the VA sees it is escalated but not why. Five days later, the alert check takes the late work up the ladder. |
| 9 | Automatic renewals | the renewal run | Renewals are opened for policies 90–120 days out, except the one the agency had already filed. Preparation is opened under the renewal 47 days out. A second run opens nothing. |
| 10 | Cover and reassignment | Director of Agency Operations | The Director arranges cover for the Account Manager, then reassigns the agency, and the open work follows. A VA is refused. |
| 11 | A legal hold | COO | The COO places a hold on a request: staff see it and the agency doesn't. Lifting it needs a note. The AM is refused. |
| 12 | Dashboards and notices | Director of Virtual Operations, COO, Owner / Admin | No prices on any dashboard; a VA has none. The Owner / Admin's inbox has the authorisation request. No escalation reached the agency, and the Producer got no financial notice. |

**Findings.** No fault was found in the code. Three results show how your rules were read, and are worth confirming (Section 5):

- **"Standard overage" means a listed price, not standard complexity.** A complex COI or endorsement has a listed price ($15 / $30), so within the agency's limits it goes ahead without asking. Only charges priced "from" (Middle-Market and Complex / Custom renewals), and charges with no price, always wait.
- **Remarketing preparation needs the policy.** It opens only under a renewal request that names a policy. If the agency files a renewal without choosing the policy, no preparation step appears. Ask agencies to pick the policy.
- **The Senior AM's $100 is per agency, per month, and counts everyone's reductions together** (as Module 58 describes). In the walkthrough, the Senior AM had taken $75 off. A third $30 waiver was then refused, and the Director gave it instead.

**Not yet done: a person clicking through in a browser.** The development machine didn't have enough memory to run the browser checks from Module 38 onwards. The tests above cover what each page receives and what each action does, but the screens have not been seen in a browser since Module 37. **Please do one click-through before go-live** (the demo in Section 6 makes this quick).

---

## 4. Going live

These steps are for whoever runs the hosting. Steps 1–4 are required before go-live; steps 5 and 6 are needed for the first agency. **Status on 22 November 2026:** steps 1, 2, 3 and 5 are done; in step 4 everything but R2 is set; step 6 waits for R2. **Status on 16 December 2026:** steps 1–6 are done; R2 is set and a real document was uploaded, opened and removed.

**Status on 3 December 2026:** Modules 47–57 are live. On 26 November insurigence.ai was first found to be running a build without The Desk; the new code was then pulled, built and started, and the seven positions created. The site runs on an Ubuntu server behind nginx, so the server settings below belong **on that server**. **Alerts:** the app now runs the alert check itself every 15 minutes (`DESK_ALERT_CHECK_MINUTES=15` on the server); runs were confirmed at 02:34 and 02:48 UTC on 26 November. The GitHub schedule stays as a backup. Its runs from 23 to 25 November failed because the site was running a build without The Desk; the first run after the rebuild succeeded.

**Each time code is deployed,** on that server: `git pull origin main`, `npm ci`, `npm run db:push`, `npm run build`, `npm run db:seed:desk`, then restart the app. A push to GitHub alone doesn't update the site. **Module 50 needs both database steps:** `db:push` adds the reporting-line and cover collections (already added to the shared database on 26 November, so there it changes nothing), and `db:seed:desk` should print "Permissions added: team.manage → COO, DIRECTOR_AGENCY_OPS, SENIOR_AM" the first time (nothing on later runs). **Module 52:** `db:seed:desk` should print "Permissions added: dashboard.virtual_ops → COO, DIRECTOR_VIRTUAL_OPS, POD_LEADER" and "dashboard.agency_ops → COO, DIRECTOR_AGENCY_OPS, SENIOR_AM" the first time; until it has run, nobody sees the Dashboards page. **Module 53 needs both database steps:** `db:push` adds the classification collections, and `db:seed:desk` should print "Permissions added" for `classification.set`, `classification.override` and `classification.flag` the first time; until it has run, nobody can classify or flag. **Module 54:** `db:seed:desk` should print "Plan figures entered: CORE, GROWTH, COMPLETE" the first time (nothing on later runs, and a plan someone has already changed is left alone). **Module 55 needs both database steps:** `db:push` adds the price list and the charge fields, and `db:seed:desk` should print "Overage prices entered: COI, ENDORSEMENT, RENEWAL, REMARKETING, NEW_BUSINESS_SUBMISSION, QUOTE_MANAGEMENT" the first time (nothing on later runs). **Module 56 needs both database steps:** `db:push` adds the credit collections and their unique key, and `db:seed:desk` should print "Permissions added: credits.adjust → COO, DIRECTOR_AGENCY_OPS" the first time. Each agency's credits start with the month they are first caught up (by the scheduled run or by opening its Usage line); earlier months are not issued. **Module 57:** `db:push` adds the agencies' overage settings and the request fields; the seed prints nothing new. Nothing changes for an agency until it requires approval. **Module 58 needs both database steps:** `db:push` adds the review steps and the new fields, and `db:seed:desk` should print "Permissions added: charges.approve → COO, DIRECTOR_AGENCY_OPS, SENIOR_AM" and "charges.price → COO, DIRECTOR_AGENCY_OPS", and "Charge limits set: COO $1,000, DIRECTOR_AGENCY_OPS $500, SENIOR_AM $100" the first time; until it has run, nobody can approve charges. **Modules 59 and 60 need both database steps:** `db:push` adds the categories, the ladder steps and their fields; `db:seed:desk` should print "Document categories: GENERAL, POLICY, …" (all eleven), "Documents categorised: N" (every file already attached) and "Escalation ladders: STANDARD, URGENT, EXPIRING" the first time. **Until it has run, no file can be attached** (there are no categories to choose) **and no alert is sent** (the ladders are empty). On the first check after it, requests already well past their due time climb to their step on the new ladder and email the Director of Virtual Operations and the COO, including the demo's overdue requests until the demo is removed. **Module 61:** `db:push` adds the in-app notifications and preferences collections and one field on credit lots; the seed prints nothing new. From then on, **whoever sends a request receives a confirmation email** (each person can turn it off), and on the next scheduled run, agencies with remarketing credits expiring within 30 days have their Owner / Admins and authorisers told once. **Module 62 needs both database steps:** `db:push` adds the follow-up fields, and `db:seed:desk` should print "Service levels created: ACORD, LOSS_RUNS, PROPOSAL_PREP/STANDARD, PROPOSAL_PREP/COMPLEX, QA_REVIEW/STANDARD, QA_REVIEW/COMPLEX, OTHER" the first time. **It also fixes the scheduled alert check, which on the live site was stopping before sending anything** while two demo loss-run requests with no due date were open. On the first check after the deploy, **overdue requests (the demo's included) climb to their step on the escalation ladder and their people are emailed**, as described for Module 60. **Module 63:** `db:push` adds the agency switch and the claims collection; the seed prints nothing new. Nothing changes for an agency until "Open renewal requests automatically" is turned on in its Desk setup; the next scheduled run after that opens its renewal requests. **Module 64:** `db:push` adds the agency calendars and their days off; the seed prints nothing new. Nothing changes for an agency until its calendar is set. **Module 65:** `db:push` adds the retention settings and the document fields; the seed prints nothing new. **On the first scheduled check after it, unfinished imports untouched for more than 30 days are removed** (on the live site on 11 December there were none). Documents removed before this deploy had their files deleted at the time, so they can't be restored; from now on a removed file is kept for 30 days. **Module 66:** `db:push` adds the agency retention periods, the legal holds, three fields on the retention settings and three indexes; the seed prints nothing new. Nothing on the live site is old enough to be deleted until late 2033. **Module 67:** no database change. The test agency is created only when `npm run db:seed:desk-test` is run. **Module 68:** no code or database change on the site; a new test suite only. **16 December (storage):** no database change. Removing the demo or the test agency now deletes their uploaded files from R2 first, and refuses (removing nothing) if a file can't be deleted. **19 December (intake forms, New requests, Overview tabs):** no database change; `db:seed:desk` prints "Intake forms added: …" naming each agency that had no Commercial GL intake form (on the live site: the two demo agencies, Triple A Tech and Tester Agency A), and "none" on later runs.

| # | Step | Why |
|---|---|---|
| 1 | ✅ **Merge the branch** `feature/proposal-system` into `main` and deploy. Done 22 November 2026. | The Desk existed only on that branch. |
| 2 | ✅ **Update the production database** (the `insurigence` database on Atlas, which development has also been using): `npm run db:push`, then `npm run db:seed:desk`. Done on the server, 22 November 2026. | The first creates The Desk's collections and indexes. The second creates the defaults: the four pods, routing and follow-up rules, the three plans, your targets, the business calendar and holidays. It only creates what is missing, so running it again is safe. **Don't run `npm run db:seed` on a live database:** it resets the demo users' passwords. |
| 3 | ✅ **Confirm the database runs as a replica set.** MongoDB Atlas does by default, and the transactions run on it. | Requests, subtasks and history are saved together in one transaction, which needs a replica set. |
| 4 | ✅ **Set the server settings** in the table below. **Most important:** set up file storage (R2), and turn on the overdue-alert schedule. All done: the schedule, `APP_URL` and email in November, **R2 on 16 December 2026**. | Without R2, documents can't be uploaded. Without the schedule, nobody receives overdue or escalation alerts (the Workload page says so). |
| 5 | ✅ **Send one real email.** Done 22 November 2026: a Desk notification email arrived, from `noreply@insurigence.ai`. | Emails go through Resend, as invites already do. |
| 6 | ✅ **Upload one real document** to a request, then open it. Done 16 December 2026: a 39 KB image on demo request #11189 was uploaded, opened and removed; it is kept 30 days for restoring, then deleted by the retention run. | The storage code is tested, but never against your R2 bucket. |
| 7 | **Set up the team and the first agency**, in Desk setup (`/super-admin/desk`): see the steps below. | |

### Server settings

| Setting | Required? | What it does |
|---|---|---|
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | **Yes, for documents** | Cloudflare R2 file storage, in the same private bucket model as the existing quote documents. **Set on 16 December 2026** and checked with a real upload. |
| `DESK_CRON_SECRET` | **Yes, for alerts** | A random secret of at least 24 characters. A scheduler then calls `https://insurigence.ai/api/desk/cron/alerts` every 15 minutes with the header `Authorization: Bearer <secret>`. It suits any kind of hosting. Any scheduler that can send a header works. **Set up, as a backup:** GitHub Actions calls the check every 15 minutes (`.github/workflows/desk-alerts.yml`, using the repository secret `DESK_CRON_SECRET`, which must match the server's). It can also be run by hand from GitHub → Actions → Desk alert check → Run workflow. A failed call shows as a red run. GitHub can start scheduled runs a few minutes late, which doesn't matter for 2- and 4-hour thresholds. |
| `DESK_ALERT_CHECK_MINUTES` | Alternative to the schedule | For example `15`: the app runs the check itself while it is running. Suits a server that stays up, as the Ubuntu server does. **Set to `15` on the server since 26 November 2026; this is now the main check.** Using both settings is safe: no alert is sent twice. |
| `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` | Already set | Email sending, and the links in emails. `APP_URL` is `https://insurigence.ai` on the server. |
| `DESK_EMAIL_NOTIFICATIONS=off` | Only on test copies | Stops Desk emails and alerts. Use it on any staging or test copy that shares real data. |

Two safeguards apply whatever the settings:

- Emails are never sent to reserved addresses (`.invalid`, `.test`, `example.com` and similar).
- No setting can make The Desk store a password.

### Setting up the team and the first agency

1. **Staff** (`/super-admin/desk/staff`): invite the Operations Managers, Account Managers and VAs. They set their own passwords from the invite email.
2. **Pods** (`/super-admin/desk/pods`):
   - put each VA in their pod;
   - give a Financial or Personal document permission to the VAs who need it.
3. **Agency** (`/super-admin/desk/agencies`):
   - turn The Desk on;
   - choose the primary and backup Account Managers, the plan, the AMS and the agency's instructions;
   - add the pointer to its password-manager entry;
   - authorise the pods it uses, either whole pods or named VAs.

   The page shows a checklist of what is still missing.
4. **The agency's Owner / Admin** then:
   - imports the book (`/desk/import`);
   - invites their Producers and CSRs;
   - sets who sees which accounts (`/desk/team`).

---

## 5. Decisions that are yours

### Details from the plan (Section 10) still to confirm

Each one has a working placeholder, and can be changed on screen unless noted.

| # | Detail | Today | Where to change it |
|---|---|---|---|
| **D1** | **Monthly allowances per plan** (managed accounts, COIs, endorsements, renewals, remarketing credits), and which services can be billed as overage | **Entered (Module 54)** for managed accounts, COIs, endorsements, renewals and credits. **New business and general service: not set yet,** so that work is marked "not yet classified" rather than guessed; once set, waiting work is classified in the month it was completed. | Per plan: Desk setup → Plans. Per agency: the agency's Desk setup page. |
| D2 | Desk business hours, time zone, holidays | Mon–Fri 9:00–17:00 US Eastern, US federal holidays | Business calendar |
| D3 | Document categories | **Done (Module 59):** your eleven, each suggesting a sensitivity; the uploader must choose one. Sensitivity alone decides access. | Desk Admin → Document categories |
| D4 | Can a Producer send requests for accounts outside their assignment? | No, only accounts they can see | A code change |
| D5 | Targets for ACORD, Loss Runs, Proposal Prep, QA Review and Other | **Done (Module 62):** your 24 November figures, with loss-run follow-ups every 3 business days | Routing & targets |

### Questions raised during the build

- **Sample AMS exports.** The import was built and tested with sample files modelled on common AMS exports, not real ones. One real export from each AMS your first agencies use would confirm the column matching.
- **Unfinished imports and removed documents** (Module 65): 30 days each, your provisional answer, and changeable on the Retention screen. Confirm when final.
- **Long-term retention** (Module 66): 7 years for closed requests, the audit log and import history, your provisional answer, changeable on the Retention screen. At the end of the period they are deleted, not archived. Confirm when final, and whether any agency needs its own periods.
- **The urgent and expiring escalation ladders** (Module 60) are proposals: urgent requests 1 hour before, escalated 1 hour over, the COO after 1 day; expiring policies the Account Manager 4 hours before, escalated 2 hours over. "Expiring" means the policy expires within 30 days. All of it can be changed on the Escalation ladder screen except the 30 days.
- **The sensitivity each new document category suggests** (Module 59): Quotes, Applications, Loss Runs, Proposals and Underwriting suggest Policy documents; Certificates and Agency Internal suggest General. Applications and underwriting files often hold personal or financial details. Should those two suggest Personal?
- **Notification defaults** (Module 61): which kinds are emailed as well as shown in-app unless a person changes it (Section 2), and whether a confirmation email for every request is wanted, or in-app only.
- **Which agencies get automatic renewals** (Module 63): it is off for every agency until turned on, and whether renewals opened this way should count against the plan's allowance like any other renewal (they do).
- **Follow-ups for other request types** (Module 62): only loss runs follow up (every 3 business days), as you gave. Any other type can be given an interval on the Routing & targets page, for example endorsements waiting on the carrier.
- **Workload and capacity alerts** (Module 61) are not built: they need a rule, for example "a pod's unassigned work passes N" or "a VA has more than N open requests", and who is told. The Virtual Operations dashboard shows capacity meanwhile.
- **The demo** (Section 6). Should it be loaded on the shared database for your review? It creates working sign-ins, including an Operations Manager, so this is your call.
- **"Standard" overages** (Module 68). Within its limits, an agency's standard overages go ahead without asking. "Standard" was read as *a listed price*, so complex COIs and endorsements go ahead too. Should only standard-complexity work go ahead, so that complex work always waits for the agency?
- **The test agency** (Section 6, Module 67). Load it on the live site for the pre-launch walkthrough? Like the demo, it creates working sign-ins (9 Desk staff, including a COO, and 4 agency people), so this is your call.

---

## 6. The demo

`npm run db:seed:desk-demo` creates two demo agencies, their people and books, a demo Desk team, and requests at every stage. It is enough to see all four views working. It prints the sign-ins.

- **Password:** all demo people share one password. Set it with `DESK_DEMO_PASSWORD` (12 characters or more), or a random one is printed.
- **No email:** every demo address uses the reserved `desk-demo.invalid` domain, so no email can reach anyone.
- **Removing it:** `npm run db:seed:desk-demo -- --remove` takes it out; `-- --reset` takes it out and creates it again. Removal touches only demo records. It refuses to run if a real person has been added to a demo agency.
- **Before real agencies go live, remove the demo from that database.** The demo VAs sit in the real pods, so they would see the work of any real agency that authorises a whole pod. Removing it also deletes any files uploaded to its requests from R2, including the one kept from the 16 December storage check.

The demo was loaded on the live database for the owner's click-through on 22 November 2026, every sign-in was checked, and it was then removed (2 agencies, 10 people, 13 requests). **It was loaded again on 3 December 2026** for the client's VA testers (with a new password) and **is loaded now**: remove it before a real agency goes live.

### The test agency (Module 67)

`npm run db:seed:desk-test` creates **Lakeshore Insurance Group (test)** for the pre-launch walkthrough. It is separate from the demo, with its own command and domain, and prints the sign-ins.

- **A Desk team in every position, with your reporting lines.**
  - A COO.
  - The Director of Agency Operations, a Senior Account Manager and an Account Manager.
  - The Director of Virtual Operations, a Pod Leader, and three VAs (Service / AMS, Renewals, New business).
  - The Account Manager looks after the agency, with the Senior Account Manager as backup.
  - The Senior Account Manager, the Director of Agency Operations and the COO approve charges. The Account Manager and the VAs don't.
- **The agency's people:** an Owner / Admin, a CSR who sees the whole book, and two Producers.
- **Its book:** 24 fictional accounts with 40 policies, each account classified. One policy has already lapsed. Several expire 45–60 days out (remarketing preparation) and several around 120 days out (renewal outreach); the rest run through the year.
- **Plan and overage settings:** Growth plan. Overages need approval. Standard ones go through automatically within $250 a request and $1,000 a month. The Owner / Admin and the CSR can authorise.
- **No requests:** the walkthrough files them.
- **Two AMS export files** in `samples/desk/`, to import from the agency's Import page:
  - **An Applied Epic style policy list (CSV)**, with 19 rows. It adds 9 accounts and 16 policies. On the way it shows:
    - two rows with mistakes: a date that doesn't exist, and a status The Desk doesn't know;
    - an account already in the book, with one policy already there (a duplicate) and one new policy;
    - a producer nobody matches;
    - a cancelled policy and a quoted one.
  - **A HawkSoft style client export (Excel)** with a title block above the column names, which The Desk finds by itself. It adds 10 accounts and 16 policies, with no problems.
  - Every column in both files is matched automatically.
  - They were built for The Desk, not exported from a real system. **One real export from each AMS your agencies use is still the real test** (Section 5).
- **Password, email and removal:**
  - One shared password: `DESK_TEST_PASSWORD` (12 characters or more), or a random one is printed.
  - Every address uses the reserved `desk-test.invalid` domain, so no email can reach anyone.
  - `-- --remove` takes it out; `-- --reset` starts it again.
  - **Remove it before real agencies go live, for the same reason as the demo:** its VAs sit in the real pods.
- **Not loaded on the live site.** It's for you to load when the walkthrough starts.

---

## 7. Known limits

These were recorded module by module in the build plan. None blocks go-live.

**Agencies**
- An agency can't edit a request's title or details after sending it. They add a note instead.
- The agency's Overview page has no "needs your attention" count yet; that count is on the Requests page and in the email.
- Messages can't be edited, deleted or carry attachments. Files belong on a request.
- There's no unread-message count in the menu (the bell counts notifications, including new messages), and pages don't refresh by themselves; they update on each action or reload.

**Desk team**
- The sharing of a document (internal or agency-visible) can't be changed after upload.
- Subtasks can't be reordered, renamed or moved to another request.
- A follow-up rule triggers only on completion, creates one task, and leaves it unassigned in its pod's queue.
- Bulk changes on the Workload page are limited to 50 requests at a time.
- Account names on the Account Manager's agency page aren't links; there is no staff page for one account.

**Reports**
- Turnaround compares one period (the last 7, 30, 90 or 365 days), with no trend or chart, and covers up to 20,000 requests per report.
- Usage has no export; the audit log does (up to 5,000 entries per download).
- Usage for past months shows today's count of managed accounts, not the count at the time.

**Email**
- Emails are sent while the action happens, so a slow email provider slows that action. A failed email is recorded, but not retried.
- Each person chooses email and in-app per kind (Module 61), but there is no daily digest.
- Sharing a note with the agency is in-app only by default; each agency user can turn on its email.

**Notifications**
- The bell refreshes every minute and when the page regains focus; there are no browser or phone push notifications.
- Notifications (in-app and the email log) are kept for the closed-request period, 7 years by default (Module 66).
- No workload and capacity alerts yet (Section 5), and upcoming-renewal notices come with the automatic renewal work (Module 63).
- Credits expiring are announced once per batch, 30 days ahead; the agency can't see its credit balance in The Desk yet.

**Imports**
- At the largest allowed file size, saving takes about a minute and undoing about two. A host with a short request time limit could cut these off. An undo can be repeated, but your host's limit is worth checking.
- AMS "continuation" rows with a blank name are treated as errors, rather than taking the name above.

**Older parts of the app**
- The quote-document and document-summary uploads were lowered to 9 MB, to match the 10 MB limit on what reaches the server. Their larger files used to fail.
- The main app's pages (the dashboard and Super Admin) send an empty page and redirect in the browser once they have checked the session. This was so before The Desk. Nothing is exposed, because the data comes only from the API, which refuses. The Desk's own pages redirect on the server.

---

## 8. Not in this plan, and suggested next steps

As agreed in the plan's Section 8, these are not included:

- the individual workflows (renewal pipeline, COI, endorsements, new business, QA checklists);
- AMS integrations;
- AI features;
- invoicing;
- an agency-facing usage page;
- a portal for insureds.

Suggested order:

1. **Renewal pipeline.** Policy expiration dates, the indexes and the expiration-based targets (90–120 and 45–60 days) are already in place, and the Account Manager dashboard already lists upcoming renewals. Creating renewal requests automatically is the natural first workflow.
2. **COI workflow** for Pod 1, using the ACORD generation and COI assistant already in Insurigence.
3. **Invoicing** (plans are Module 54; overage prices and recorded charges are Module 55; remarketing credits are Module 56; the agency's authorisation is Module 57; approved charges are Module 58).
4. **AI assistance.** Tasks already record whether a person or AI created them, linked to the existing AI audit trail, so AI suggestions can follow the same rules as people.

---

## 9. For a developer taking over

| What | Where |
|---|---|
| Access rules (every Desk query) | `lib/desk/access.ts` |
| Task changes (every route, rule and future AI) | `lib/desk/tasks.ts` |
| Service levels and the business-hours clock | `lib/desk/service-levels.ts`, `lib/desk/business-time.ts` |
| Alerts and their schedule | `lib/desk/alerts.ts`, `lib/desk/escalation-ladder.ts` (the ladders), `lib/desk/alert-schedule.ts`, `instrumentation.ts` |
| Notifications: who is told, email and in-app | `lib/desk/notifications.ts` (sending), `lib/desk/notification-catalogue.ts` (each kind: side, mandatory, financial, defaults), `lib/desk/inbox.ts` (the list and preferences) |
| Menus and which roles see what | `lib/desk/navigation.ts` |
| Defaults and the demo | `lib/desk/defaults.ts`, `lib/desk/demo.ts` |
| The test agency and its AMS files | `lib/desk/test-agency.ts`, `script/seed-desk-test-agency.ts`, `samples/desk/` |
| Pages | `app/(desk)/desk` (agency), `app/(desk)/desk-ops` (team), `app/(main)/super-admin/desk` (setup) |
| The pre-launch walkthrough | `script/verify-desk-walkthrough.ts` (test database only: it refuses any other) |
| Tests | `script/verify-desk-*.ts`, each run with `npx tsx <file>` |
| Module-by-module record | `THE_DESK_BUILD_PLAN.md`: what was built, the design decisions, issues, limits and tests for each module |

Points to know:

- **Text search must be escaped.** On MongoDB, Prisma's `contains`, `startsWith` and `endsWith` are sent as regular expressions. Wrap user text in `literal()` from `lib/desk/literal-match.ts`.
- **Notes and documents are internal unless marked shared,** so a mistake hides information instead of leaking it.
- **Another agency's record answers "not found",** not "forbidden".
- **Request history is append-only.**
- **Every new notification kind goes in the catalogue** (`lib/desk/notification-catalogue.ts`) with its side. The sender refuses anyone on the wrong side, another agency's users, and unauthorised users for financial kinds, whatever the caller passes.
- **Run tests with Desk email off:** `DESK_EMAIL_NOTIFICATIONS=off`, and an empty `RESEND_API_KEY`. The tests use their own temporary records, which they remove. Run them on a local test database, not the live one: the document-categories and escalation-ladder suites refuse anything else, and the alerts suite needs the default ladders.
