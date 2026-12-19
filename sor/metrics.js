export const typeLabels = ["Regular", "Non-Reg One off", "Reg One off"];
const types = new Map(typeLabels.map(label => [normalise(label), label]));
const placeholders = new Set(["", "n/a", "tbd", "tbc", "none", "미정", "없음"]);
function normalise(text) {
  return (text || "").normalize("NFKC").toLowerCase().replace(/[\s‐‑‒–—−-]+/g, "");
}

export function totals() {
  return { received: 0, sent: 0, approved: 0, requested: 0, ended: 0, refunded: 0 };
}

export function winRate({ approved, sent }) {
  return sent ? (approved * 100 / sent).toFixed(2) + "%" : "—";
}

function typeTotals() {
  return {...totals(), approvedWithoutSentDate: 0};
}

function bucket(map, name) {
  if (!map.has(name)) map.set(name, typeTotals());
  return map.get(name);
}

function activity() {
  return {...totals(), byType: new Map(typeLabels.map(label => [label, typeTotals()]))};
}

function breakdown() {
  return {annual: activity(), quarters: Array.from({length: 4}, activity)};
}

// Summary cards and the all-activity table include untyped quotes too.
function eventCounts({byType, quoteTotal, ...counts}) {
  return counts;
}

function addEvent(report, index, field, kind, row) {
  for (const period of [report.annual, report.quarters[index]]) {
    period[field]++;
    if (kind === null) continue;
    const group = bucket(period.byType, kind);
    group[field]++;
    if (field === "approved" && !row.sent_date) group.approvedWithoutSentDate++;
  }
}

function managerLabel(value) {
  const label = (value || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  return placeholders.has(label.toLowerCase()) ? "Unassigned" : label;
}

export function availableYears(data, year) {
  const years = new Set([year, year - 1]);
  function include(date) {
    if (date) years.add(Number(date.slice(0, 4)));
  }
  for (const q of data.quotes) {
    include(q.received_date);
    include(q.sent_date);
    if (q.approved) include(q.approved_date);
  }
  for (const t of data.terminations) {
    include(t.requested_date);
    include(t.ended_date);
  }
  for (const r of data.refunds) include(r.refund_date);
  return [...years].sort((a, b) => b - a);
}

// Each event belongs to its own calendar quarter. A December send and January
// approval are intentionally reported in different years, as on the review sheet.
export function summarise(data, teams, year, quarter = 0, roster = []) {
  const teamRows = new Map(teams.map(team => [team, totals()]));
  const teamReport = breakdown();
  const previousYear = breakdown();
  const {annual, quarters} = teamReport;
  const managerReports = new Map();
  const names = new Map([...roster, "Unassigned"].map(name => [name.toLowerCase(), name]));
  const missing = {requested: 0, refunded: 0, approved: 0};
  const numbers = new Map();
  const repeated = new Set();

  function count(row, field, date, kind = null) {
    if (!date) return false;
    const eventYear = Number(date.slice(0, 4));
    const index = Math.floor((Number(date.slice(5, 7)) - 1) / 3);
    const inPeriod = !quarter || index + 1 === quarter;
    if (eventYear === year - 1) addEvent(previousYear, index, field, kind, row);
    if (eventYear !== year) return false;
    addEvent(teamReport, index, field, kind, row);
    if (teams.length === 1) {
      // A joint label is a single assignment. Never divide or duplicate the
      // row, and keep names that have since disappeared from the team list.
      const label = managerLabel(row.manager);
      const key = label.toLowerCase();
      if (!names.has(key)) names.set(key, label);
      const name = names.get(key);
      if (!managerReports.has(name)) managerReports.set(name, breakdown());
      addEvent(managerReports.get(name), index, field, kind, row);
    }
    if (!inPeriod) return false;
    teamRows.get(row.team)[field]++;
    return true;
  }

  for (const q of data.quotes) {
    if (!teamRows.has(q.team)) continue;
    const kind = types.get(normalise(q.kind)) || q.kind?.trim() || "Unspecified";
    const received = count(q, "received", q.received_date, kind);
    const sent = count(q, "sent", q.sent_date, kind);
    const approved = q.approved && count(q, "approved", q.approved_date, kind);
    if (q.approved && !q.approved_date) missing.approved++;
    const number = normalise(q.number).replace(/#/g, "");
    if (!placeholders.has(number)) {
      const key = q.team + "/" + number;
      const found = numbers.get(key);
      const included = received || sent || approved;
      if (found && (included || found.included)) repeated.add(key);
      numbers.set(key, {team: q.team, number: q.number, included: included || found?.included});
    }
  }
  for (const t of data.terminations) {
    if (!teamRows.has(t.team)) continue;
    if (!t.requested_date) missing.requested++;
    count(t, "requested", t.requested_date);
    count(t, "ended", t.ended_date);
  }
  for (const r of data.refunds) {
    if (!teamRows.has(r.team)) continue;
    if (!r.refund_date) missing.refunded++;
    count(r, "refunded", r.refund_date);
  }
  // The workbook's Quote Total is R + O + RO sent. Keep other and untyped
  // rows in all-activity counts, even when a single quarter is selected.
  for (const report of [teamReport, previousYear, ...managerReports.values()]) {
    for (const period of [...report.quarters, report.annual]) {
      period.quoteTotal = typeLabels.reduce((sum, label) => sum + period.byType.get(label).sent, 0);
    }
  }
  const selected = report => quarter ? report.quarters[quarter - 1] : report.annual;
  const total = eventCounts(selected(teamReport));
  const previous = eventCounts(selected(previousYear));
  const byType = selected(teamReport).byType;
  const byManager = new Map([...managerReports].map(([name, report]) => [name, selected(report)]));
  return {total, previous, previousYear, annual, quarters, teamRows, byType, byManager, managerReports, missing,
    repeated: [...repeated].map(key => numbers.get(key))};
}
