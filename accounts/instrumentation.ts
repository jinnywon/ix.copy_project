// Runs once when the Next.js server starts (see node_modules/next/dist/docs/01-app/02-guides/instrumentation.md).
// Background job: record Timeless Clean's monthly repeating totals (lib/snapshots.ts) and TPM/TCCS repeating site
// counts (lib/count-snapshots.ts). Hourly, so a month is recorded soon after 07:00 on its record day (the 1st of the next month);
// each check only calls Xero when something is missing (plus a 6-hourly call that keeps the Xero OAuth connection
// in use, so its refresh token never hits Xero's 60-day idle expiry).

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { recordMissingSnapshots } = await import("./lib/snapshots");
  const { recordMissingCounts } = await import("./lib/count-snapshots");
  const run = () => {
    recordMissingSnapshots().catch((err) => console.error("[snapshots] failed:", err instanceof Error ? err.message : err));
    recordMissingCounts().catch((err) => console.error("[counts] failed:", err instanceof Error ? err.message : err));
  };
  setTimeout(run, 30_000); // don't hold up server start
  setInterval(run, 3_600_000).unref();

  // Repeating check monthly report: built once on the repeating run day (the 30th) from 10:00 (lib/rep-check-monthly.ts).
  const { recordMonthlyReportIfDue } = await import("./lib/rep-check-monthly");
  const repMonthly = () => recordMonthlyReportIfDue().catch((err) => console.error("[rep-check] failed:", err instanceof Error ? err.message : err));
  setTimeout(repMonthly, 90_000);
  setInterval(repMonthly, 3_600_000).unref();

  // Outstanding payments: keep the server's copy fresh so the page opens at once (lib/outstanding-data.ts).
  const { warmOutstanding } = await import("./lib/outstanding-data");
  const warm = () => warmOutstanding().catch((err) => console.error("[outstanding] warm failed:", err instanceof Error ? err.message : err));
  setTimeout(warm, 45_000);
  setInterval(warm, 15 * 60_000).unref();

  // Accounts tabs: unpaid invoices per organisation and Monthly sales, same idea (lib/tab-warm.ts).
  const { warmTabs } = await import("./lib/tab-warm");
  const warmT = () => warmTabs().catch((err) => console.error("[warm] failed:", err instanceof Error ? err.message : err));
  setTimeout(warmT, 60_000);
  setInterval(warmT, 15 * 60_000).unref();

  // Invoice Review: the four organisations' repeating invoices, every 2 hours Mon–Fri 08:00–14:00 (lib/repeating-raw.ts).
  const { warmRepeating } = await import("./lib/repeating-raw");
  const warmR = () => warmRepeating().catch((err) => console.error("[warm] repeating failed:", err instanceof Error ? err.message : err));
  setTimeout(warmR, 75_000);
  setInterval(warmR, 15 * 60_000).unref();

  // Remittance mailbox: the last 7 days pre-read once a day Mon–Fri from 08:00 (owner, 22 Oct 2026), so Rec Auto OK's
  // lookups are quick (lib/remittance.ts). Checked hourly; runs only when today's read hasn't happened yet.
  const { warmRemittances } = await import("./lib/remittance");
  const warmM = () => warmRemittances().catch((err) => console.error("[remittance] pre-read failed:", err instanceof Error ? err.message : err));
  setTimeout(warmM, 120_000);
  setInterval(warmM, 3_600_000).unref();
}
