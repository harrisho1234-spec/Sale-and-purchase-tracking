# Sales & Order Management: agreed workflow checks

| Step | Expected outcome | Do not do |
| --- | --- | --- |
| SR → TK/RK | An issued invoice locks edits to its source SR. Use the invoice correction flow. | Do not reopen a converted SR to change the invoice. |
| Invoice → Request DO | Show “DO Request Created” only when confirmed. If submission is uncertain, check DO Requests before retrying. | Do not assume saving an invoice also saved a DO. |
| Combined DO | One official DO number with each quantity linked to its own invoice. | Do not move quantities between source invoices or duplicate a release. |
| Stock OUT | Tracked, arrived quantity, valid invoice link where required, and available stock at the chosen location. A pending approval deducts nothing. | Do not release from an unissued SR or through a duplicate legacy invoice. |
| Historical delivery | Verify existing shipment and ledger entries before correcting either source. If balances differ, confirm the physical count at the affected location. Record the original date and source; avoid repeating an entry already recorded in the stock sheet. | Do not use “Release All” to repair old delivery history or assume “not linked” means “not delivered.” |
| CN | A rejected number can be reused only when the rejected version has no posted activity; preserve that version and decision. Eligible returns increase stock when warehouse receipt is posted, not on manager approval alone. | Do not reuse active/posted CN numbers or repeat the receipt. |
| Audit | Retain the request and its decision, and log actual changes separately. | Do not erase approvals or old versions to clean up a record. |

## Check before publishing

Run `pnpm install --frozen-lockfile` and `pnpm run test:workflow`. GitHub runs the same focused checks on pull requests and on main. These checks use synthetic data and an in-memory database; they do not submit real invoices, approvals, or stock movements. They are not a replacement for validating a database migration in staging and checking the deployed app. The broader legacy test suite still needs separate triage; do not interpret a green focused check as coverage of every screen or role.
