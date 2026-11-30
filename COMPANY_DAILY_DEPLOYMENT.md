# Company Daily Work — production activation

The new Daily Work application source, Supabase role-access RPCs, role templates,
and the `company-daily-google-proxy` Edge Function are committed/deployed.
**The Google Apps Script project must be updated and redeployed** before staff
can save cross-department Daily Work records.

## Google Apps Script deployment

1. Open the Google Sheet used by the existing Sales Daily Plan:
   https://docs.google.com/spreadsheets/d/1dDxwdTB59YZa1j3PilEjCTdfhG-zWWDgCMpQhdLmz9s/edit
2. Open **Extensions → Apps Script** in the project currently powering Sales Daily.
   Compare the live `Code.gs` with
   [repo Code.gs](./google-apps-script/sales-daily-plan/Code.gs), and add the
   `company_` action route shown there. **Do not overwrite other production
   changes that may exist only in the deployed script.**
3. Create a script file named **CompanyDaily.gs** and paste the complete
   contents of [CompanyDaily.gs](./google-apps-script/sales-daily-plan/CompanyDaily.gs).
   Keep the current Script Properties `SHEET_ID`, `SUPABASE_URL`, and
   `SUPABASE_ANON_KEY`; do not put secrets in GitHub.
4. Deploy → **Manage deployments** → Edit the existing Web App → select
   **New version** → Deploy. Preserve **Execute as Me** and existing access
   settings. Do not change the existing `/exec` URL or Sales Daily integration.
5. In Sales & Order Management, sign in with a role enabled for Company
   Daily, open **Daily Work · All Departments**, and test one task, morning
   submission, evening result and manager review.

## Access and behavior

- Sales and Marketing keep their existing historic reports in their current
  modules; this new module stores new company daily tasks in separate tabs:
  `Company Daily Tasks`, `Company Daily Reports`, `Company Daily Audit`.
- The receiving department manager or Admin must approve cross-department
  assignments. Pending requests are not visible to the proposed assignee.
- Admin/Super Admin can review all departments; department managers can review
  their own department.
- Project, Project Manager, Product Assistant, Product Manager, and Stock Manager
  role templates were created in Supabase. Existing user roles were not changed.
- The new module is intentionally not a migration of historical Sales/Marketing
  report data. Leave old records in place.
- Automated push notifications and direct attachment uploads are **not** part
  of the initial version; use linked Drive files in task references for now.

## Test coverage

`node --test tests/company-daily.test.cjs`

After Apps Script deployment, confirm success with an authorized staff login
and Google Sheets audit rows; JavaScript syntax checks and mocked workflow tests
alone do not establish production readiness.

## Project Coordinator daily template (2026-11-28)

The Project Coordinator uses **Daily Work · All Departments**, with a Project-focused
Morning Plan, Evening Result, and task/To-Do view. Project task categories are
expanded to include site visits, customer/contractor coordination, delivery and
installation scheduling, project follow-up, inspection, technical coordination,
and documentation. Earlier categories remain valid.

**Deployment requirements (not satisfied by a GitHub Pages commit alone):**

1. In the Sales Daily workbook above, open **Extensions → Apps Script**.
2. Update the `CompanyDaily.gs` file to the current committed source in
   `google-apps-script/sales-daily-plan/CompanyDaily.gs`. Preserve the
   existing `Code.gs` and Script Properties; do **not** replace the full
   Apps Script project.
3. Save, then **Manage deployments → Edit existing web app → New version → Deploy**.
   Preserve the existing web app URL, owner, and access settings. Do not create
   a new endpoint or change credentials.
4. On the first Company Daily request, the existing **Company Daily Reports**
   sheet automatically gains three columns: `Late PM Allowed`,
   `Late Approved By`, and `Late Approved At`. Existing rows remain.
5. Assign an authorized employee the `project` role and a reviewer the
   `project_manager` role through **User & Access** (or use Admin /
   Super Admin for authorized review). At the time of the code review,
   the database had no active accounts with either Project role.
6. Test with a Project account: create a task, submit a multi-task Morning
   Plan, record an outcome for each task, submit Evening Result, and review
   as Project Manager/Admin. Test overdue To-Dos and a deliberately late
   Evening Result with manager approval in a safe test context.
7. Verify non-Project Sales and Marketing workflows remain unchanged.
   Confirm audit entries in **Company Daily Audit**.

**Late PM rules:** The Project Coordinator's first Evening Result is due by
10:00 AM Phnom Penh time on the day after the Morning Plan date. After this
deadline, a Project Manager/Admin may authorize a late submission through the
Project report review interface. Permission is checked server-side and
authorization is audit-logged. A requested correction after manager review
is not treated as an initial missing Evening Result.

**Limitations:** On-screen overdue task indicators are implemented; scheduled
push notifications for Project overdue tasks are **not yet implemented**.
Project Daily still uses the shared-work task backend and does not yet provide
every Sales-only draft, carry-forward, or revision-detail screen.

## Flexible Project Morning Plan — amendment rollout (2026-11-28)

Update only `CompanyDaily.gs` in the **same** Apps Script project. It contains new
Project-only actions and additional columns on the **Company Daily Tasks** and
**Company Daily Reports** tabs. The tab headers are extended in place, and old
records remain intact. Save and deploy a **new version of the existing web app**;
do not modify or replace `Code.gs`, other tabs, Script Properties, or URL.

The Project Coordinator may:
- Create a personal task before or after Morning Plan submission.
- Add extra tasks to the submitted plan **on the same work date** by giving a
  reason; the original task list is retained, and every amendment is audited.
- Edit owned Project task details and record dependencies on Customer, Sales,
  Stock, Technician, Supplier, Contractor, Designer, or Other.
- Use **Waiting on Others** and **Rescheduled** in the Evening Result, with a
  required explanation and follow-up date.
- Review amendment history while continuing to follow the next-day 10 AM
  Evening Result rule (subject to manager-authorized late submission).

The backend will reject amendments from non-Project users, unassigned or
unapproved tasks, missing explanations, and amendments after the Evening Result.
Project plan amendments are additions, not deletion of original work. Changes
to a task are separately recorded in the Company Daily Audit sheet.

**Known limitations:** A Project Coordinator with a custom role whose underlying
`app_users.role` is still `sales` will be treated as Sales by the Company Daily
backend. Correct the account's actual Project role before testing. Automatic
Project overdue push notifications and full draft/drag-and-drop support are not
implemented.

**Verification checklist:** With a test Project account, submit one AM task,
create and add a second task with a reason, confirm original versus additional
in the UI, submit a PM result with Waiting on Others and follow-up date, review
as Project Manager/Admin, and inspect the Company Daily Audit tab. Validate that
Sales and Marketing daily submissions still work.

## Project Coordinator approvals and edit requests — 30 November 2026

The new `CompanyDaily.gs` adds five columns to the **existing Company Daily Reports** sheet (in place, without removing earlier columns): `Project AM Review Status`, `AM Reviewed By`, `AM Reviewed At`, `Project AM Edit Requests JSON`, `Project AM Manager Comment`.

Deploy **the new Code.gs companion file `CompanyDaily.gs` only**, to the same bound Apps Script project and **existing web-app deployment**: paste the full updated `google-apps-script/sales-daily-plan/CompanyDaily.gs` contents, save, and select **Deploy → Manage deployments → Edit → New version → Deploy**. Keep original deployment ID and URL. **Do not replace `Code.gs` or recreate the Google spreadsheet.** The deployed Supabase proxy already allows the new actions.

Project daily workflow:
1. Staff submit Morning Plan for management review; original task IDs remain immutable in history.
2. Admin/Super Admin (or authorized Project Manager) opens **Daily Work → Approvals** and reviews AM separately from Evening Result.
3. After submission and before the Evening Result, Project staff can request an AM edit with a reason. Management approves or rejects it in Approvals.
4. If approved, staff can check/uncheck eligible tasks and **Save Approved Morning Plan Changes** once. The original list, edited list, request, reviewer and audit entries remain preserved. The revised AM plan returns to **Pending Review**.
5. A Project Evening Result is submitted for separate manager review. For corrections, management can request Evening Changes using the existing PM review path.

The new review and edit requests are **not active** until the latest `CompanyDaily.gs` is saved and deployed. The frontend and Supabase proxy have already been updated. The old Project and Sales daily data are not migrated or deleted. Existing Project AM submissions show pending review until processed by management.

**Verification:** sign in as one Project Coordinator to submit AM and request an edit; sign in as Admin to approve edit and review AM; return to Project account and save revised AM; submit PM; return to Admin to review PM. Check the **Company Daily Audit** sheet and confirm Sales/Marketing daily workflow unchanged.

## Project To-Do Quick Update & History — 30 November 2026

The Project Coordinator's **To-Do** tab now offers **Quick Update**, **History**, and **Details** on every personal To-Do. Quick Update uses the existing `company_save_task` backend, preserving title, assignment, linked plan references and other fields while updating status, progress, work result, dependencies and next follow-up. The history button uses the new read-only `company_project_task_history` action to show previous updates, editor and before/after field values from the existing **Company Daily Audit** tab (up to 60 latest events). It is restricted to the approved Project assignee or an authorized Project manager.

The GitHub frontend and the Supabase proxy (function v7) are deployed. **History requires the updated Apps Script**: replace the existing `CompanyDaily.gs` file in the SAME Apps Script project with the latest GitHub version, save, then **Deploy → Manage deployments → Edit → New version → Deploy**. Keep the deployment ID and web app URL unchanged. Quick Update can already save using the existing `company_save_task` action; the History action won't work until this deployment. No data deletion or schema migration is required.

## Admin / Super Admin task removal — 30 November 2026

The Daily Work Management **Tasks** tab now shows **Delete** for Admin/Super Admin on both Sales To-Do (legacy) and Company Shared-Work (Project) task rows. Staff and department managers do not see these new Delete buttons. The original Sales To-Do workflow already supports `todo_delete` and writes an audit entry; this flow physically removes the Sales To-Do row, so the UI requires two explicit confirmations. Existing submitted Sales Daily Plans are unaffected.

The Company Daily `company_delete_task` handler checks `role IN ('admin','super_admin')` and `all_departments=true` server-side, requires an explicit `DELETE` confirmation, and sets the task to **Cancelled** rather than removing it from Sheets. This prevents dangling task IDs in previously submitted Project Morning Plans, and writes `ADMIN_REMOVE_TASK` to **Company Daily Audit**. No existing tasks were deleted when adding this feature.

The Supabase company-daily relay was deployed with `company_delete_task` support (version 8). **The latest CompanyDaily.gs still must be deployed** to the same Google Apps Script web-app deployment for Company Daily Delete to work: paste updated `google-apps-script/sales-daily-plan/CompanyDaily.gs` into the existing script file, save, then **Deploy → Manage deployments → Edit → New version → Deploy**. Do not change the existing URL or replace `Code.gs`. Sales To-Do deletion uses the existing backend and requires no new Apps Script code.
