"use client";

import { ErrorBox, Loading, useApi } from "./shared";
import { ALL_SITES, COUNT_CODES, countIncludes } from "@/lib/team-sales";

// Monthly sites (owner, 7 Oct 2026): sites per count code for every month recorded, open to all staff.
// One site per address (owner, 8 Oct 2026 — lib/site-key.ts); the old 1% reduction is gone.

interface Resp { months: string[]; codes: Record<string, Partial<Record<"SOR" | "TF", Record<string, number>>>> }

const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });

export function SitesTab() {
  const { data, error, loading } = useApi<Resp>("/api/sites");
  const months = data?.months ?? [];
  const n = (m: string, org: "SOR" | "TF", k: string) => {
    const v = data?.codes[m]?.[org]?.[k];
    return v === undefined ? null : v;
  };
  return (
    <>
      <ErrorBox error={error} />
      <Loading on={loading && !data} />
      <p className="hint">
        Sites per code from the repeating invoices, one per address (different SP / BMC numbers, units or levels at the
        same address are one site; consumables invoices are left out). S2,G2 counts in both S2 and G2, but once in the
        total. Types with no code are not counted. Recorded on the 1st of the next month.
      </p>
      {data && months.length === 0 && <p className="muted">No month recorded yet.</p>}
      {data && months.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th></th>
                {months.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}
              </tr>
            </thead>
            <tbody>
              {(["SOR", "TF"] as const).map((org) => [
                <tr key={`${org}-total`} className="group-head">
                  <td>{org} total</td>
                  {months.map((m) => {
                    const v = n(m, org, ALL_SITES);
                    return <td key={m} className="num">{v === null ? "" : v.toLocaleString("en-AU")}</td>;
                  })}
                </tr>,
                ...COUNT_CODES[org].map((c) => (
                  <tr key={`${org}-${c.key}`}>
                    <td style={{ whiteSpace: "normal" }}>{org} {c.label} <span className="muted small">({countIncludes(org, c.key).join(" · ")})</span></td>
                    {months.map((m) => {
                      const v = n(m, org, c.key);
                      return <td key={m} className="num">{v === null ? "" : v.toLocaleString("en-AU")}</td>;
                    })}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
