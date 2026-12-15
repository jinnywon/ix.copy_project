import { availableYears, summarise, winRate } from "./metrics.js";

const yearInput = byId("report-year");
const quarterInput = byId("report-quarter");
const currentYear = Number(new Intl.DateTimeFormat("en-AU", {year: "numeric", timeZone: "Australia/Sydney"}).format(new Date()));
const stats = byId("report-stats");
const tables = byId("report-tables");
const checks = byId("report-checks");
let records;
let revision = 0;

const quoteColumns = [
  ["Received", "received"], ["Sent", "sent"], ["Approved", "approved"], ["Win rate", "rate"]
];
const columns = [...quoteColumns, ["Termination requests", "requested"], ["Actual ends", "ended"], ["Refunds", "refunded"]];
const valueFor = (row, field) => field === "rate" ? winRate(row) : row[field].toLocaleString("en-AU");

function comparison(row, previous, field, year) {
  const diff = row[field] - previous[field];
  const change = diff ? (diff > 0 ? "+" : "") + diff.toLocaleString("en-AU") : "No change";
  return change + " vs " + year;
}

function metric(label, field, report, year) {
  const box = element("div");
  const detail = field === "rate" ? "Approved / sent" : comparison(report.total, report.previous, field, year - 1);
  box.append(element("span", label), element("strong", valueFor(report.total, field)), element("small", detail));
  return box;
}

function reportTable(title, group, rows, total, headers = columns, selected = "") {
  const panel = element("section", "", "panel report-table");
  panel.append(element("h2", title));
  const area = element("div", "", "table-area");
  const table = element("table");
  table.setAttribute("aria-label", title);
  const head = table.createTHead().insertRow();
  for (const label of [group, ...headers.map(([name]) => name)]) {
    const heading = element("th", label);
    heading.scope = "col";
    head.append(heading);
  }
  function addRow(section, label, values) {
    const tr = section.insertRow();
    const heading = element("th", label);
    heading.scope = "row";
    if (group === "Team" && label !== "Total") {
      const link = element("a", label + "  ›", "source-link");
      link.dataset.sheetLink = "";
      link.href = sheetPath("review", label);
      heading.replaceChildren(link);
    }
    if (label === selected) tr.className = "selected-period";
    tr.append(heading);
    for (const [, field] of headers) tr.append(element("td", valueFor(values, field)));
  }
  const body = table.createTBody();
  for (const [label, row] of rows) addRow(body, label, row);
  if (total) addRow(table.createTFoot(), "Total", total);
  area.append(table);
  panel.append(area);
  tables.append(panel);
}

function showChecks(report) {
  checks.replaceChildren();
  if (report.repeated.length) {
    const details = element("details", "", "review-warning");
    details.append(element("summary", "Repeated quote numbers to check · " + report.repeated.length));
    details.append(element("p", "Each number has at least one row in this period. Open it to check the team's records across all years."));
    const links = element("div");
    for (const item of report.repeated) {
      const link = element("a", item.team + " · " + item.number, "source-link");
      link.href = "/sor/?number=" + encodeURIComponent(item.number) + "#" + item.team;
      link.dataset.sheetLink = "";
      links.append(link);
    }
    details.append(links);
    checks.append(details);
  }
  const missing = report.missing;
  if (missing.requested || missing.refunded || missing.approved) {
    checks.append(element("p", "Missing dates across all years · Approval " + missing.approved +
      " · Termination request " + missing.requested + " · Refund " + missing.refunded, "review-warning"));
  }
}

function renderReport() {
  if (!records || byId("review-view").hidden) return;
  const year = Number(yearInput.value);
  const quarter = Number(quarterInput.value);
  const team = teamView();
  const dashboard = currentSheet() === "dashboard";
  const report = summarise(records, dashboard ? teams.slice(1) : [team], year, quarter);
  const period = quarter ? "Q" + quarter : "Full year";
  byId("report-period").textContent = (dashboard ? "All five teams" : "Team performance") + " · " + period + " " + year;
  stats.replaceChildren(...quoteColumns.map(([label, field]) => metric(label, field, report, year)));
  showChecks(report);
  tables.replaceChildren();
  if (dashboard) reportTable("Team comparison", "Team", report.teamRows, report.total);
  reportTable("Quarterly activity · " + year, "Quarter",
    report.quarters.map((row, i) => ["Q" + (i + 1), row]), report.annual, columns, period);
  reportTable("Quote types · " + period, "Type", report.byType, report.total, quoteColumns);
  if (!dashboard && report.byManager.size) {
    const managers = [...report.byManager].sort(([a], [b]) => a.localeCompare(b));
    reportTable("Sub managers · " + period, "Sub manager", managers, report.total, quoteColumns);
  }
  reportTable("Year comparison · " + period, "Year",
    [[String(year), report.total], [String(year - 1), report.previous]]);
  byId("report-content").hidden = false;
}

async function loadReport() {
  const id = ++revision;
  byId("report-title").textContent = currentSheet() === "dashboard" ? "Dashboard" : teamView() + " Review";
  byId("report-period").textContent = "";
  byId("report-loading").hidden = false;
  byId("report-content").hidden = true;
  message("report-error", "");
  records = null;
  try {
    const data = await api("/api/review");
    if (id !== revision) return;
    records = data;
    const years = availableYears(data, currentYear);
    const selected = Number(yearInput.value);
    yearInput.replaceChildren(...years.map(y => new Option(String(y), String(y))));
    yearInput.value = String(years.includes(selected) ? selected : currentYear);
    renderReport();
  } catch (error) {
    if (id === revision) message("report-error", error.message);
  } finally {
    if (id === revision) byId("report-loading").hidden = true;
  }
}

yearInput.addEventListener("change", renderReport);
quarterInput.addEventListener("change", renderReport);
byId("report-refresh").addEventListener("click", loadReport);
window.addEventListener("sorchange", () => {
  if (byId("review-view").hidden) revision++;
  else loadReport();
});
