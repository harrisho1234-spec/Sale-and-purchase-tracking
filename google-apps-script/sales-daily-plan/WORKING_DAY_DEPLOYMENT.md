# Evening Result: next working day at 10:00 a.m. Cambodia time

The existing Apps Script enforces the rule for Sales and Project. The change does not alter Morning Plans, manager-approved late submissions, edit approvals, attendance calculations, or sales records.

## Configure the confirmed roster

In the existing private **Sales Daily Plan & Results (Master)** workbook, add a tab named **Evening Work Calendar**. Use this exact header and YYYY-MM-DD dates. Sample rows are illustrative only:

| Kind | Account ID | Effective Date | Mon | Tue | Wed | Thu | Fri | Sat | Sun | Day Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| START | * | 2027-01-01 | | | | | | | | |
| WEEK | authorized account UUID | 2027-01-01 | WORK | WORK | WORK | WORK | WORK | WORK | OFF | |
| WEEK | rotating account UUID | 2027-01-01 | WORK | WORK | WORK | WORK | WORK | WORK | ROSTER | |
| DAY | rotating account UUID | 2027-01-10 | | | | | | | | OFF |
| DAY | * | 2027-01-01 | | | | | | | | OFF |

- Keep one START row with the confirmed rollout date, not in the past. With no valid START row the current rule stays in place.
- Use each person's verified app account UUID, not their name. A WEEK row applies from its effective date. Do not rewrite old schedule rows; add a new effective date. Only use a wildcard weekly row when it is a verified default for all affected staff.
- Weekly values are WORK, OFF or ROSTER. An individual DAY override takes precedence over a company-wide closure or opening. Add actual holiday closures and rotating days off from the confirmed roster. Keep the tab protected under existing workbook access controls; the app does not open or expose the staff attendance workbook.
- An unconfigured account keeps its existing calendar-day deadline, with a notice. A configured rotating date with no confirmed shift yet is shown as “Working day not confirmed” without a late flag or submission block. Publish rotating dates before the reporting week.
- The app saves the deadline used for new submissions to its existing audit log. Older reports are not reclassified.

## Publish and verify

1. Compare live source first to avoid overwriting any production-only changes. Add WorkingDeadline.gs and apply the focused changes to the existing Code.gs and CompanyDaily.gs.
2. Choose **Deploy → Manage deployments → Edit existing deployment → New version → Deploy**. Keep the same /exec URL, execution identity, access settings and Script Properties. No Supabase or proxy changes are required.
3. Publish the versioned frontend files. They use the server's actual deadline; the old deployed server continues to enforce the old rule until step 2 and roster configuration are complete.
4. Use a test workbook/account to confirm that Saturday reports for staff off Sunday are due Monday at 10 a.m., and Saturday reports for staff working Sunday are due Sunday at 10 a.m. Do not edit or submit real staff reports to test.
5. To stop applying the rule to new reports, remove the START row or revert the existing Apps Script version. Preserve the audit history and the same deployment URL.
