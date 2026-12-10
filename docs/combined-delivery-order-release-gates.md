# Combined delivery order — release gates

One numbered delivery request may contain lines from two or more issued invoices. Use one customer, issuer, currency, and delivery address. Keep each line linked to the original sales item and, for split invoices, the original invoice part. No payments or invoice totals are changed.

The staged migration is deliberately not enabled. Do not apply it to production on its own.

Before enabling it:
1. Ship a Sales Tracking selector that presents only requestable quantities and submits one atomic request.
2. Show all invoice numbers in Stock's request list and DO History, and print the source invoice next to every item. Make secondary invoice numbers searchable.
3. Update single-invoice split availability to count combined DO lines, not just the invoice on the header. Test two allocations against the same SR item without over-requesting either invoice.
4. Protect edits that currently assume a single source order. Verify rejected or cancelled requests release the right quantities on every original invoice; verify correction rules after a Stock OUT.
5. Verify access with Sales, Stock Controller, Manager and Super Admin accounts. Test full and partial release, concurrent duplicate attempts, print/export, cancellation, and attempted deletion of both the first and last invoice on a combined DO.
6. First run integrations against synthetic records in a disposable database. Confirm one official DO number throughout, with no live warehouse test requests.
