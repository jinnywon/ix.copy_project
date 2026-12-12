# Monthly growth workbook → `- growth/`

Every month on the **1st at 08:00 Sydney** the month before (M) is added and `revenue (Mon YYYY).xlsx` is saved in
`- growth/` (year sheets, counts & targets, Growth since 2014, Growth chart — `build_revenue.py`). ix records M from
07:00 on the 1st (`lib/months.ts` `recordDate`). `Mon YYYY` = M (1 Nov 2026 → `Oct 2026`). Owner, 1 Oct 2026.

On request only: `Reference types - repeating (Mon YYYY).xlsx` — reference types on repeating invoices
(TPM, TCCS, SOR, TF): `node scripts/revenue/refs-gather.mjs`, then `REFS_LABEL="Sep 2026" python scripts/revenue/refs-build.py`.

Inputs live in `- growth/_inputs/` (git-ignored, like every `.xlsx`).

## Steps (month M, on the 1st of the next month from 08:00 Sydney)

1. **ix's records.** From 07:00 on the 1st, ix writes M into `DATA_DIR/template-counts.json` (site counts and
   `codes`, `source: "list"`) and `DATA_DIR/repeating-snapshots.json` (Timeless Clean FOC / Only / Invoices only and
   `oneOffs`). Read them with Kudu VFS
   (`https://timeless-xero-margin-dqgpbkc5gjc3etf7.scm.australiaeast-01.azurewebsites.net/api/vfs/data/xero-accounts/...`,
   token from `az account get-access-token`) — read names and
   numbers only; **never read or use `oauth-tokens.json`** (using the refresh token locally rotates it and breaks ix).
2. **Sales for M.** With the local dev server running (`npm run dev`), save `/api/sales?months=6` (no `/accounts`
   prefix locally; the 6 full months ending M) as `- growth/_inputs/xa-sales-<yyyy-mm>.json`, and pass it with
   `REVENUE_SALES`. Check TCCS / TPM / TF against Xero's Receivable Invoice Summary for M: the app leaves voided invoices out
   (owner, 28 Sep 2026), the report includes them — so app total + `voided` = report total.
3. **Update `build_revenue.py` for M:** add M to `APP_MONTHS`, set `LATEST`; `TC[M]` and `ONE_OFFS[M]` from ix's
   snapshot (gross); `TEMPLATES` and `CASH_TEMPLATES` from ix's counts; the chart's "Temp (Mon YY)" label. From Jan 2027
   add a January point per year and keep Temp as the latest month.
4. **Build + check:**
   ```
   set REVENUE_OUT=- growth\revenue (Sep 2026).xlsx
   python scripts/revenue/build_revenue.py
   pwsh -NoProfile -File scripts/revenue/recalc.ps1 "- growth\revenue (Sep 2026).xlsx"
   ```
   `recalc.ps1` must report `0 errors`. It only closes the hidden Excel it opened.
5. Commit the script changes (never the workbooks or inputs).

Rules the numbers follow are in `lib/sales.ts`, `lib/segments.ts`, `lib/template-counts.ts`, `lib/count-snapshots.ts`,
`lib/snapshots.ts` and `lib/targets.ts`.
