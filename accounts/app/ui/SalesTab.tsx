"use client";

import { useState } from "react";
import { ErrorBox, Loading, UpdatedNote, fmt, useApi } from "./shared";
import { BASE_PATH } from "@/lib/base";
import { sydneyToday } from "@/lib/invoices";
import { previousMonth } from "@/lib/months";
import { COUNT_GROUPS, FOC_LINE_METRIC, neededGrowthPerYear, sumItems, type CountSource } from "@/lib/targets";
import { COUNT_CODES, TEAM_BUCKETS, TEAM_RULES_FROM } from "@/lib/team-sales";

interface Segment { key: string; label: string; gross: number; net: number; count: number; invoices: number }
interface Amount { gross: number; net: number }
interface OtherDoc { number: string; date: string; contact: string; reference: string; gross: number; net: number }
interface Teams { teams: ({ key: string; docs: number } & Amount)[]; unknown: ({ type: string; docs: number } & Amount)[]; other?: OtherDoc[] }
interface Cell { org: string; month: string; segments: Segment[]; teams: Teams | null; liveInvoices: number; ww: { gross: number; net: number; invoices: number }; www: { gross: number; net: number; invoices: number }; wwNoR?: { gross: number; net: number; invoices: number }; invoiceCount: number; voidedCount: number; creditCount: number; gross: number; net: number; outstanding: number }
interface RepGroup { key: string; label: string; gross: number; net: number; count: number; lines?: { all: number; described: number; priced: number } }
interface Resp {
  readAt?: number;
  today: string; thisMonth: string; months: string[]; orgs: string[]; cells: Cell[];
  repeating: { name: string; groups: RepGroup[]; error?: string }[];
  snapshots: Record<string, { name: string; groups: RepGroup[]; recordedAt: string; note?: string }[]>;
  templateCounts: Record<string, { counts: Record<string, Record<string, number | undefined>>; codes?: Record<string, Record<string, number>>; note?: string }>;
  oneOffs: Record<string, ({ invoices: number; noPrice: number } & Amount) | null>;
}

/** Team rows (owner's sheet, 1 Oct 2026): S1–S5 also take TPM / TCCS gardening on typed references (C6,S3 · C3,G24). */
const TEAM_ROWS: { org: string; label: string; parts: [org: string, key: string][] }[] = [
  ...TEAM_BUCKETS.SOR.map((b) => ({
    org: "SOR",
    label: b.label,
    parts: [["SOR", b.key], ...(/^s\d$/.test(b.key) ? [["TPM", b.key], ["TCCS", b.key]] : [])] as [string, string][],
  })),
  { org: "TPM", label: "Commercial (C6)", parts: [["TPM", "commercial"]] },
  { org: "TPM", label: "Residential (.. / ....)", parts: [["TPM", "residential"]] },
  { org: "TCCS", label: "Commercial (C3)", parts: [["TCCS", "commercial"]] },
  { org: "TCCS", label: "Residential (.. / ....)", parts: [["TCCS", "residential"]] },
  // TF: Andy = Adriano + Leo + wwr together, the three below it (owner, 6 Oct 2026)
  ...TEAM_BUCKETS.TF.filter((b) => !["andy", "adriano", "leo", "other"].includes(b.key))
    .map((b) => ({ org: "TF", label: b.label, parts: [["TF", b.key]] as [string, string][] })),
  { org: "TF", label: "Andy (Adriano + Leo + wwr)", parts: [["TF", "adriano"], ["TF", "leo"], ["TF", "andy"]] },
  { org: "TF", label: "  ↳ Adriano", parts: [["TF", "adriano"]] },
  { org: "TF", label: "  ↳ Leo", parts: [["TF", "leo"]] },
  { org: "TF", label: "  ↳ wwr", parts: [["TF", "andy"]] },
  { org: "TF", label: "Other (no person in the reference)", parts: [["TF", "other"]] },
];
const TL_STRATA: [string, string][] = ["s1", "s2", "s3", "s4", "s5"].flatMap((k) => [["SOR", k], ["TPM", k], ["TCCS", k]] as [string, string][]);
const ANDY: [string, string][] = [["TF", "adriano"], ["TF", "leo"], ["TF", "andy"]];

/** "Sep 2026" (en-AU would write "Sept" — owner, 1 Oct 2026: "Sep"). */
const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });

/** "1–31 Aug" / "1–29 Feb": the exact invoice-date range each row covers. */
const rangeLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(y, mo, 0).getDate();
  return `1–${last} ${new Date(y, mo - 1, 1).toLocaleDateString("en-AU", { month: "short" })}`;
};

export function SalesTab() {
  // Default: last month only (owner, 1 Oct 2026 — Sep 2026 in October, Oct 2026 from 1 Nov).
  const [count, setCount] = useState(1);
  const [current, setCurrent] = useState(false);
  const [gst, setGst] = useState(true);
  const { data: raw, error, loading, reload } = useApi<Resp>(`/api/sales?months=${count}${current ? "&current=1" : ""}`);
  // Only show a copy for the months picked (owner, 13 Nov 2026: after "12 months" the 3-month table stayed on screen
  // with no sign of loading while the first 12-month read ran, about 40 seconds).
  const data = raw && raw.months.length === count && raw.months.includes(raw.thisMonth) === current ? raw : null;

  const months = data ? [...data.months].reverse() : []; // oldest → newest, left to right
  const cell = (org: string, month: string) => data?.cells.find((c) => c.org === org && c.month === month);
  const value = (c?: Cell) => (c ? (gst ? c.gross : c.net) : 0);
  const lastMonth = data?.months.find((m) => m !== data.thisMonth);

  // "Home" column = Timeless Clean's repeating templates without "Invoices only" (FOC + Timeless Clean only), from that
  // month's recorded snapshot (lib/snapshots.ts); this month falls back to the live figure. Below it: all
  // templates, as a cross-check (not added to the Total).
  const pickAmt = (g?: RepGroup) => (g ? (gst ? g.gross : g.net) : 0);
  const tcOf = (m: string) => {
    const snap = data?.snapshots?.[m]?.find((r) => /timeless clean/i.test(r.name));
    if (snap) return { groups: snap.groups, note: snap.note ?? `Recorded ${snap.recordedAt.slice(0, 10)}` };
    const live = m === data?.thisMonth ? data?.repeating.find((r) => /timeless clean/i.test(r.name) && !r.error) : undefined;
    return live ? { groups: live.groups, note: "Live (not recorded yet)" } : null;
  };
  const homeOf = (m: string) => {
    const tc = tcOf(m);
    if (!tc) return null;
    const g = (k: string) => tc.groups.find((x) => x.key === k);
    return { home: pickAmt(g("all")) - pickAmt(g("invoices-only")), all: pickAmt(g("all")), note: tc.note };
  };

  // Invoice counts per category and the 2035 targets (lib/targets.ts).
  const tcGroupFor = (m: string, key: string) => {
    const snap = data?.snapshots?.[m]?.find((r) => /timeless clean/i.test(r.name));
    const live = m === data?.thisMonth ? data?.repeating.find((r) => /timeless clean/i.test(r.name) && !r.error) : undefined;
    return (snap ?? live)?.groups.find((g) => g.key === key);
  };
  const countFrom = (src: CountSource, m: string): number | null => {
    if (src.kind === "segment") return cell(src.org, m)?.segments.find((x) => x.key === src.key)?.invoices ?? null;
    if (src.kind === "templates") return data?.templateCounts?.[m]?.counts?.[src.org]?.[src.key] ?? null;
    if (src.kind === "foc") return tcGroupFor(m, "foc")?.lines?.[FOC_LINE_METRIC] ?? null;
    return tcGroupFor(m, "cash")?.count ?? null;
  };
  const teamAmt = (org: string, key: string, m: string) => cell(org, m)?.teams?.teams.find((t) => t.key === key);
  const teamRow = (parts: [string, string][], m: string) => {
    const xs = parts.map(([o, k]) => teamAmt(o, k, m)).filter((x) => x !== undefined);
    return xs.length ? xs.reduce((a, x) => a + (gst ? x.gross : x.net), 0) : null;
  };
  const oneOff = (m: string) => {
    const x = data?.oneOffs?.[m];
    return x ? (gst ? x.gross : x.net) : 0;
  };
  const teamMonths = months.filter((m) => m >= TEAM_RULES_FROM);
  const groupTotal = (gi: number, m: string) => sumItems(COUNT_GROUPS[gi].items.map((it) => countFrom(it.source, m)));
  // Progress uses the newest month with recorded counts (a month is recorded on the 1st of the next month).
  const latestMonth = data?.months.find((m) => data.templateCounts?.[m]) ?? data?.months.find((m) => m !== data.thisMonth) ?? data?.months[0];
  const rowTotal = (m: string) => data!.orgs.reduce((s, o) => s + value(cell(o, m)), 0) + (homeOf(m)?.home ?? 0);

  return (
    <>
      <div className="filters">
        <div className="seg">
          <button className={count === 1 && current ? "on" : ""} onClick={() => { setCount(1); setCurrent(true); }}>This month</button>
          {/* Last month on its own (owner, 1 Oct 2026): the name moves on the 1st — Sep 2026 in October, Oct 2026 from 1 Nov. */}
          <button className={count === 1 && !current ? "on" : ""} onClick={() => { setCount(1); setCurrent(false); }}>
            {monthLabel(previousMonth(sydneyToday().slice(0, 7)))}
          </button>
          {[3, 6, 12].map((n) => (
            <button key={n} className={count === n ? "on" : ""} onClick={() => setCount(n)}>{n} months</button>
          ))}
        </div>
        <div className="seg">
          <button className={gst ? "on" : ""} onClick={() => setGst(true)}>Incl. GST</button>
          <button className={!gst ? "on" : ""} onClick={() => setGst(false)}>Excl. GST</button>
        </div>
        <label className="check">
          <input type="checkbox" checked={current} onChange={(e) => setCurrent(e.target.checked)} />
          Include this month (so far)
        </label>
        <button className="btn" onClick={reload} disabled={loading}>Refresh</button>
        <a
          className="btn"
          href={`${BASE_PATH}/api/sales/export?months=${count === 1 ? 3 : count}${current ? "&current=1" : ""}`}
          title="Excel file with everything on this tab (totals, breakdown, counts, Home)"
        >
          ⬇ Download Excel
        </a>
      </div>

      <UpdatedNote at={data?.readAt} hours={[12]} />
      <ErrorBox error={error} />
      <Loading on={loading && !data} />
      {loading && !data && <p className="hint">First load reads every invoice for each month — about 10–30 seconds, up to a minute for 12 months. After that it is cached.</p>}

      {data && (
        <>
          {lastMonth && (
            <div className="summary">
              <div>
                <span className="muted">Last month ({monthLabel(lastMonth)}) — all companies</span>
                <b>{fmt(rowTotal(lastMonth))}</b>
              </div>
              {data.orgs.map((o) => (
                <div key={o}><span className="muted">{o}</span><b>{fmt(value(cell(o, lastMonth)))}</b></div>
              ))}
              {homeOf(lastMonth) && <div><span className="muted">Home</span><b>{fmt(homeOf(lastMonth)!.home)}</b></div>}
              <div><span className="muted">Annualized (×12)</span><b>{fmt(rowTotal(lastMonth) * 12)}</b></div>
            </div>
          )}
          <p className="hint">
            Sales invoices actually issued (awaiting payment and paid — voided invoices are left out) minus credit
            notes and overpayments, by invoice date from the 1st to the last day of each month{gst ? ", including GST" : ", excluding GST"}.
            Hover a figure for invoice counts and what is still unpaid. Home = Timeless Clean&apos;s repeating invoices without
            &quot;Invoices only&quot;, as recorded on the 1st of the next month (Jun–Aug 2026 filled with later figures); the small
            &quot;all&quot; figure is for checking and is not in the Total.
            Annualized Total = Total × 12.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  {data.orgs.map((o) => <th key={o} className="num">{o}</th>)}
                  <th className="num" title="Timeless Clean repeating total without Invoices only">Home</th>
                  <th className="num">Total</th>
                  <th className="num">Annualized Total</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => {
                  const total = rowTotal(m);
                  return (
                    <tr key={m} className={m === lastMonth ? "highlight" : ""}>
                      <td>
                        {monthLabel(m)} <span className="muted">({rangeLabel(m)}{m === data.thisMonth ? ", so far" : ""})</span>
                      </td>
                      {data.orgs.map((o) => {
                        const c = cell(o, m);
                        return (
                          <td
                            key={o}
                            className="num"
                            title={c ? `${c.invoiceCount} invoices (${c.voidedCount} voided), ${c.creditCount} credit notes / overpayments · unpaid now ${fmt(c.outstanding)}` : ""}
                          >
                            {c ? fmt(value(c)) : ""}
                          </td>
                        );
                      })}
                      <td className="num" title={`FOC + Timeless Clean only · ${homeOf(m)?.note ?? "no record for this month"}`}>
                        {homeOf(m) ? fmt(homeOf(m)!.home) : <span className="muted">no record</span>}
                        {homeOf(m) && <div className="sub">all {fmt(homeOf(m)!.all)}</div>}
                      </td>
                      <td className="num strong">{fmt(total)}</td>
                      <td className="num strong">{fmt(total * 12)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <h3 style={{ margin: "24px 0 6px" }}>Breakdown by type</h3>
          <p className="hint">
            SOR: commercial = contact starts with *, work = reference contains &quot;www&quot;, strata = neither ·
            TF: retail = contact starts with _, commercial = contact starts with *, strata = neither ·
            TPM/TCCS: home = lines on accounts 202 + 2021, commercial = the rest · Gardening = lines on accounts 212 + 2002 + 2022 only (also inside the others).
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th></th>
                  {months.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.orgs.map((o) => {
                  const segs = cell(o, data.months[0])?.segments ?? [];
                  if (!segs.length) return null;
                  // SOR: an invoice can be both commercial (*) and work (www) — then it is counted in both.
                  const overlap = (m: string) => {
                    const c = cell(o, m);
                    if (!c || o !== "SOR") return 0;
                    const g = (k: string) => c.segments.find((x) => x.key === k)?.[gst ? "gross" : "net"] ?? 0;
                    return g("commercial") + g("strata") + g("work") - value(c);
                  };
                  return [
                    <tr key={`${o}-all`} className="group-head">
                      <td>{o} all</td>
                      {months.map((m) => <td key={m} className="num">{fmt(value(cell(o, m)))}</td>)}
                    </tr>,
                    ...segs.map((sg) => (
                      <tr key={`${o}-${sg.key}`}>
                        <td>{o} {sg.label.toLowerCase().startsWith("gardening") ? "↳ " : ""}{sg.label}</td>
                        {months.map((m) => {
                          const x = cell(o, m)?.segments.find((y) => y.key === sg.key);
                          return (
                            <td key={m} className="num" title={x ? `${x.count} invoices / credits` : ""}>
                              {x ? fmt(gst ? x.gross : x.net) : ""}
                            </td>
                          );
                        })}
                      </tr>
                    )),
                    ...(months.some((m) => Math.abs(overlap(m)) >= 0.01)
                      ? [
                          <tr key={`${o}-overlap`}>
                            <td className="muted">{o} both commercial and work (counted twice above)</td>
                            {months.map((m) => <td key={m} className="num muted">{fmt(overlap(m))}</td>)}
                          </tr>,
                        ]
                      : []),
                  ];
                })}
              </tbody>
            </table>
          </div>

          <h3 style={{ margin: "24px 0 6px" }}>Sales by team (from Sep 2026)</h3>
          <p className="hint">
            By the reference type (the part before the date, e.g. &quot;S2&quot; in &quot;S2 September 2026&quot;), as in the owner&apos;s
            Reference types sheet. A type like &quot;C2,S5&quot; splits the invoice: the first team gets everything except gardening
            (212+2002+2022), the second the gardening lines. S1–S5 include TPM / TCCS gardening on C6,S3 and C3,G24 · TPM / TCCS:
            contact &quot;..&quot; = residential, &quot;....&quot; = its 202+2021 lines residential, the rest commercial · SOR ww + team (wws3, wwc4 …) = that team, no team = www · Other = no type from the
            sheet in the reference (hover for the types).
          </p>
          {teamMonths.length === 0 ? (
            <p className="muted">Choose a range that includes Sep 2026 or later.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th></th>
                    {teamMonths.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {["SOR", "TPM", "TCCS", "TF"].filter((o) => data.orgs.includes(o)).map((o) => [
                    <tr key={`${o}-head`} className="group-head">
                      <td>{o} all</td>
                      {teamMonths.map((m) => <td key={m} className="num">{fmt(value(cell(o, m)))}</td>)}
                    </tr>,
                    ...TEAM_ROWS.filter((r) => r.org === o).map((r) => (
                      <tr key={`${o}-${r.label}`}>
                        <td>{o} {r.label}</td>
                        {teamMonths.map((m) => {
                          const v = teamRow(r.parts, m);
                          const own = teamAmt(r.parts[0][0], r.parts[0][1], m);
                          const extra = r.parts.slice(1).map(([po, pk]) => [po, teamAmt(po, pk, m)] as const).filter(([, x]) => x && x.gross);
                          const unknown = r.parts.length === 1 && r.parts[0][1] === "other" ? cell(o, m)?.teams?.unknown ?? [] : [];
                          const title = [
                            own ? `${own.docs} invoices / credits` : "",
                            ...extra.map(([po, x]) => `incl. ${po} gardening ${fmt(gst ? x!.gross : x!.net)}`),
                            ...unknown.slice(0, 15).map((u) => `${u.type}: ${fmt(gst ? u.gross : u.net)} (${u.docs})`),
                          ].filter(Boolean).join("\n");
                          return <td key={m} className="num" title={title}>{v === null ? "" : fmt(v)}</td>;
                        })}
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
          )}

          {teamMonths.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary className="strong" style={{ cursor: "pointer" }}>
                SOR www / TF Other invoices — in the company&apos;s sales, but no team / person in the reference
              </summary>
              {teamMonths.map((m) =>
                ["SOR", "TF"].map((o) => {
                  const list = cell(o, m)?.teams?.other ?? [];
                  if (!list.length) return null;
                  return (
                    <div key={`${o}-${m}`} style={{ marginTop: 12 }}>
                      <div className="strong">{o} · {monthLabel(m)} · {list.length} · {fmt(list.reduce((a, d) => a + (gst ? d.gross : d.net), 0))}</div>
                      <div className="table-scroll" style={{ maxHeight: 420 }}>
                        <table>
                          <thead><tr><th>Number</th><th>Date</th><th>Contact</th><th>Reference</th><th className="num">Amount</th></tr></thead>
                          <tbody>
                            {list.map((d, i) => (
                              <tr key={`${d.number}-${i}`}>
                                <td>{d.number}</td><td>{d.date}</td><td className="wrap-text">{d.contact}</td>
                                <td className="wrap-text">{d.reference || <span className="muted">(no reference)</span>}</td>
                                <td className="num">{fmt(gst ? d.gross : d.net)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                }),
              )}
            </details>
          )}

          <h3 style={{ margin: "24px 0 6px" }}>Site counts and 2035 targets</h3>
          <p className="hint">
            Sites counted from repeating invoices (each month recorded on the 1st of the next month). SOR: * = commercial, others strata ·
            TF: _ = retail, * = commercial, others strata · TPM/TCCS: .. = residential, .... = one commercial and one residential,
            others commercial · Timeless Clean repeating = its repeating invoices that are not FOC (contact &quot;-&quot;) or Invoices only (contact &quot;- ..&quot;). Progress and
            &quot;needed per year&quot; use {latestMonth ? monthLabel(latestMonth) : "the latest month"}.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th></th>
                  {months.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}
                  <th className="num">Target 2035</th>
                  <th className="num">Progress</th>
                  <th className="num">Needed per year</th>
                </tr>
              </thead>
              <tbody>
                {COUNT_GROUPS.map((g, gi) => {
                  const now = latestMonth ? groupTotal(gi, latestMonth) : null;
                  const need = now !== null && latestMonth ? neededGrowthPerYear(now, g.target2035, latestMonth) : null;
                  return [
                    ...g.items.map((it) => (
                      <tr key={`${g.key}-${it.label}`}>
                        <td>{it.label}</td>
                        {months.map((m) => {
                          const n = countFrom(it.source, m);
                          return <td key={m} className="num">{n === null ? "" : n.toLocaleString("en-AU")}</td>;
                        })}
                        <td></td><td></td><td></td>
                      </tr>
                    )),
                    <tr key={`${g.key}-total`} className="group-head">
                      <td>{g.label} total</td>
                      {months.map((m) => {
                        const n = groupTotal(gi, m);
                        return <td key={m} className="num">{n === null ? "" : n.toLocaleString("en-AU")}</td>;
                      })}
                      <td className="num">{g.target2035.toLocaleString("en-AU")}</td>
                      <td className="num">{now === null ? "" : `${((now / g.target2035) * 100).toFixed(1)}%`}</td>
                      <td className="num">{need === null ? "" : `${(need * 100).toFixed(1)}%`}</td>
                    </tr>,
                  ];
                })}
                <tr className="group-head">
                  <td>TF ww invoices — total amount (ref ww, not wwr)</td>
                  {months.map((m) => {
                    const c = cell("TF", m)?.wwNoR;
                    return <td key={m} className="num" title={c ? `${c.invoices} invoices` : ""}>{c ? fmt(gst ? c.gross : c.net) : ""}</td>;
                  })}
                  <td></td><td></td><td></td>
                </tr>
                {([["ww", "ww invoices — total amount (ref ww, not www)"], ["www", "www invoices — total amount (ref www + Timeless Clean one-off jobs)"]] as const).map(([k, label]) => (
                  <tr key={k} className="group-head">
                    <td>{label}</td>
                    {months.map((m) => {
                      const cs = data.cells.filter((c) => c.month === m);
                      const tc = k === "www" ? data.oneOffs?.[m] : null;
                      const total = cs.reduce((a, c) => a + (gst ? c[k].gross : c[k].net), 0) + (k === "www" ? oneOff(m) : 0);
                      const parts = cs.map((c) => `${c.org} ${fmt(gst ? c[k].gross : c[k].net)} (${c[k].invoices})`);
                      if (tc) parts.push(`Timeless Clean one-off ${fmt(gst ? tc.gross : tc.net)} (${tc.invoices} paid${tc.noPrice ? `, ${tc.noPrice} without a price` : ""})`);
                      return (
                        <td key={m} className="num" title={parts.join(" · ")}>
                          {cs.length ? fmt(total) : ""}
                        </td>
                      );
                    })}
                    <td></td><td></td><td></td>
                  </tr>
                ))}
                {/* Owner, 6 Oct 2026: TL strata = SOR teams S1–S5 (with TPM / TCCS gardening on typed refs); TF strata = TF all − Andy */}
                {([["TL STRATA (S1 + S2 + S3 + S4 + S5)", (m: string) => teamRow(TL_STRATA, m)],
                   ["TF STRATA (TF all − Andy)", (m: string) => {
                     const a = teamRow(ANDY, m);
                     return a === null || !cell("TF", m) ? null : value(cell("TF", m)) - a;
                   }]] as const).map(([label, f]) => (
                  <tr key={label} className="group-head">
                    <td>{label}</td>
                    {months.map((m) => {
                      const v = m >= TEAM_RULES_FROM ? f(m) : null;
                      return <td key={m} className="num">{v === null ? "" : fmt(v)}</td>;
                    })}
                    <td></td><td></td><td></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 style={{ margin: "24px 0 6px" }}>Sites by code (from Sep 2026)</h3>
          <p className="hint">
            Repeating invoices per count code from the owner&apos;s Reference types sheet (e.g. S2,G2 counts one S2 and one G2;
            types with no code are not counted). Each month is recorded on the 1st of the next month.
          </p>
          {teamMonths.length === 0 ? (
            <p className="muted">Choose a range that includes Sep 2026 or later.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th></th>
                    {teamMonths.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {(["SOR", "TF"] as const).map((o) => [
                    <tr key={`${o}-codes`} className="group-head">
                      <td>{o}</td>
                      {teamMonths.map((m) => (
                        <td key={m} className="num">
                          {data.templateCounts?.[m]?.codes?.[o] ? "" : <span className="muted">{m === data.thisMonth ? "recorded on the 1st" : "no record"}</span>}
                        </td>
                      ))}
                    </tr>,
                    ...COUNT_CODES[o].map((c) => (
                      <tr key={`${o}-${c.key}`}>
                        <td>{o} {c.label}</td>
                        {teamMonths.map((m) => {
                          const n = data.templateCounts?.[m]?.codes?.[o]?.[c.key];
                          return <td key={m} className="num">{n === undefined ? "" : n.toLocaleString("en-AU")}</td>;
                        })}
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
          )}

          <h3 style={{ margin: "24px 0 6px" }}>Timeless Clean — repeating invoices</h3>
          <p className="hint">
            Sum of the active repeating invoice templates as they are now (the Amount column in Xero&apos;s Repeating list),
            not by month. Invoices only = contact starting &quot;- ..&quot;, FOC = contact starting &quot;-&quot;, Timeless Clean only = all the others.
          </p>
          {data.repeating.length === 0 ? (
            <p className="muted">
              Timeless Clean is not connected yet — open the Repeating tab and press &quot;+ Connect Xero organisation&quot;.
            </p>
          ) : (
            <div className="table-scroll">
              <table style={{ maxWidth: 560 }}>
                <tbody>
                  {data.repeating.map((org) =>
                    org.error ? (
                      <tr key={org.name}><td>{org.name}</td><td className="danger">{org.error}</td></tr>
                    ) : (
                      org.groups.map((g, i) => (
                        <tr key={`${org.name}-${g.key}`} className={i === 0 ? "group-head" : ""}>
                          <td>{org.name} {g.key === "all" ? "all" : g.label}</td>
                          <td className="num" title={`${g.count} repeating templates`}>{fmt(gst ? g.gross : g.net)}</td>
                          <td className="muted">{g.count} templates</td>
                        </tr>
                      ))
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
