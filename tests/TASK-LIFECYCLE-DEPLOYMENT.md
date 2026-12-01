# Daily task lifecycle — 30 November 2026

Implemented for existing Sales and Project task stores. The Manage Tasks control is available from Morning Plan and task screens. It offers single archive, selection of up to 100 visible tasks, bulk archive, an explicitly selected archived view, restore, and authorized confirmed deletion. Search/view changes clear the bulk selection. Archived tasks remain separate from their progress status.

Sales owners and existing authorized Sales reviewers can archive/restore their scoped tasks. Sales deletion retains the existing Manager/Admin/Super Admin review gate. Project owners can archive/restore approved assigned tasks; department managers retain their department scope. Project deletion remains Admin/Super Admin only. Every bulk item is validated before any task changes.

Deletion retains the original task row with a deletion marker. Submitted report rows, original task IDs, evening outcomes and existing audit entries are not rewritten by lifecycle operations. Deleted tasks cannot be restored through the task manager. Archived tasks may be restored. Existing submitted tasks can still receive Evening Results after archival/deletion. No actual staff tasks were archived or deleted during development.

Duplicate warnings are checked on the server under the save lock, using normalized title plus assignee, including archived tasks. Creation requires explicit continuation after the warning; records are never automatically merged. Existing historical duplicates remain unchanged.

## Deployment status and order

Not deployed or verified in production. The native browser deployment check was stopped by the computer-use tool because it could not establish the current browser URL reliably. Do not treat a GitHub source update as an Apps Script deployment.

1. Compare and back up the existing Apps Script project before applying these changes; preserve any unpublished production-only modifications.
2. Update both `google-apps-script/sales-daily-plan/Code.gs` and `CompanyDaily.gs` in the existing bound Apps Script project. Publish a new version of the existing web-app deployment without changing its URL or permissions.
3. Deploy both matching Supabase relays: `sales-daily-google-proxy` and `company-daily-google-proxy`. Preserve their current authentication configuration; neither authorization implementation nor database permissions are changed by this patch.
4. Publish the matching frontend files together, including the new `daily-task-lifecycle.js` and cache-version changes in `index.html`.
5. In an authorized test account, verify archive/default hiding, archived view, restore, bulk selection, duplicate cancellation/continuation and manager deletion confirmation. Confirm submitted AM/PM reports and history remain readable. The modal refuses lifecycle actions against an old Apps Script version.

Sheets append four task metadata columns automatically; no report migration or Supabase schema changes are required. Sheets writes are serialized but not transactional: infrastructure failure mid-bulk can leave a partial result, which should be reconciled before retrying. Existing historical deletions/cancellations are not reclassified.

## Validation

40 focused tests passed across lifecycle, Sales task revision/history, overdue alerts, Evening Result category rendering and image export. New lifecycle coverage includes both stores, whole-batch authorization rejection, restoration, confirmed deletion, retained rows/history/reports, PM after deletion, duplicate warnings and authenticated HTTP dispatch. JavaScript syntax checks and diff whitespace checks pass.

Seven additional legacy failures were reproduced on unchanged `origin/main` (8b7cbc1): two Company Daily fixture failures (`getLastColumn` missing), two Sales Daily failures (outdated expected validation and missing sessionStorage mock), two legacy Marketing access expectations, and the retired shared-renderer assertion. These are not reported as passing. The task-history Sheet mock was extended with its real column-capacity method for the added metadata columns.
