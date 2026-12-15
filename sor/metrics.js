const typeLabels = ["Regular", "Non-Reg One off", "Reg One off"];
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

function bucket(map, name) {
  if (!map.has(name)) map.set(name, totals());
  return map.get(name);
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
export function summarise(data, teams, year, quarter = 0) {
  const teamRows = new Map(teams.map(team => [team, totals()]));
  const byType = new Map(typeLabels.map(kind => [kind, totals()]));
  const byManager = new Map();
  const quarters = Array.from({length: 4}, totals);
  const total = totals();
  const previous = totals();
  const annual = totals();
  const missing = {requested: 0, refunded: 0, approved: 0};
  const numbers = new Map();
  const repeated = new Set();

  function count(row, field, date, quote = false) {
    if (!date) return false;
    const eventYear = Number(date.slice(0, 4));
    const index = Math.floor((Number(date.slice(5, 7)) - 1) / 3);
    const inPeriod = !quarter || index + 1 === quarter;
    if (eventYear === year - 1 && inPeriod) previous[field]++;
    if (eventYear !== year) return false;
    annual[field]++;
    quarters[index][field]++;
    if (!inPeriod) return false;
    total[field]++;
    teamRows.get(row.team)[field]++;
    if (quote) {
      const kind = row.kind?.trim();
      bucket(byType, types.get(normalise(kind)) || kind || "Unspecified")[field]++;
      bucket(byManager, row.manager?.trim() || "Unassigned")[field]++;
    }
    return true;
  }

  for (const q of data.quotes) {
    if (!teamRows.has(q.team)) continue;
    const received = count(q, "received", q.received_date, true);
    const sent = count(q, "sent", q.sent_date, true);
    const approved = q.approved && count(q, "approved", q.approved_date, true);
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
  return {total, previous, annual, quarters, teamRows, byType, byManager, missing,
    repeated: [...repeated].map(key => numbers.get(key))};
}
