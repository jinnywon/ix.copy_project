import { availableYears, summarise, typeLabels, winRate } from "./metrics.js";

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
const comparisonColumns = [
  ...typeLabels.map(label => ({label, fields: quoteColumns.slice(1), kind: label})),
  {label: "Quote Total", fields: [["Sent", "quoteTotal"]], style: "sends"},
  {label: "Termination", fields: [["Requested", "requested"]], style: "terminations"},
];
const teamColumns = [
  ...comparisonColumns,
  {label: "Refund", fields: [["Processed", "refunded"]], style: "refunds"},
];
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
  return panel;
}

function matrixTable({title, className, axis, groups, rows, total, selected, headingTag = "h2"}) {
  const panel = element("section", "", "panel quarterly-report " + className);
  const area = element("div", "", "table-area");
  area.tabIndex = 0;
  area.setAttribute("role", "region");
  area.setAttribute("aria-label", title + " by quote type");
  const table = element("table", "", "team-matrix");
  table.setAttribute("aria-label", title);
  table.append(element("colgroup"));
  const head = table.createTHead();
  const titles = head.insertRow();
  const measures = head.insertRow();
  const first = element("th", axis, "row-label");
  first.scope = "col";
  first.rowSpan = 2;
  titles.append(first);
  for (const {label, fields, style} of groups) {
    const group = element("colgroup");
    group.span = fields.length;
    table.insertBefore(group, head);
    const heading = element("th", label, style);
    heading.scope = fields.length > 1 ? "colgroup" : "col";
    heading.colSpan = fields.length;
    titles.append(heading);
    for (const [name, field] of fields) {
      const cell = element("th", name, "metric-" + field);
      cell.scope = "col";
      measures.append(cell);
    }
  }
  function addRow(section, label, row) {
    const tr = section.insertRow();
    const heading = element("th", label, "row-label");
    heading.scope = "row";
    if (label === selected) {
      tr.className = "selected-period";
      heading.setAttribute("aria-current", "true");
    }
    tr.append(heading);
    for (const {kind, fields} of groups) {
      const values = kind ? row.byType.get(kind) : row;
      for (const [, field] of fields) tr.append(element("td", valueFor(values, field), "metric-" + field));
    }
  }
  const body = table.createTBody();
  for (const [label, row] of rows) addRow(body, label, row);
  if (total) addRow(table.createTFoot(), "Total", total);
  area.append(table);
  panel.append(element(headingTag, title), area);
  return panel;
}

function quarterlyTable(report, title, period, className) {
  return matrixTable({
    title, className, axis: "Quarter", groups: teamColumns, selected: period,
    rows: report.quarters.map((row, i) => ["Q" + (i + 1), row]), total: report.annual,
  });
}

function yearComparison(report, team, year, quarter) {
  const section = element("section", "", "year-comparison");
  const heading = element("h2", "Year comparison · " + team);
  heading.id = "year-comparison-title";
  heading.tabIndex = -1;
  section.setAttribute("aria-labelledby", heading.id);
  section.append(heading);
  const notes = ["Team totals use the sent date, approval date and termination request date."];
  for (const [label, row] of [[year - 1, report.previousYear.annual], [year, report.annual]]) {
    const other = row.sent - row.quoteTotal;
    if (other) {
      const count = other === 1 ? "1 quote" : other.toLocaleString("en-AU") + " quotes";
      notes.push("Quote Total excludes " + count + " sent in " + label + " with a different or missing type.");
    }
    if (!row.received && !row.sent && !row.approved && !row.requested && !row.ended && !row.refunded) {
      notes.push("No activity recorded in " + label + ".");
    }
  }
  section.append(element("p", notes.join(" ")));
  report.quarters.forEach((row, index) => {
    const rows = [[String(year - 1), report.previousYear.quarters[index]], [String(year), row]];
    const panel = matrixTable({
      title: "Quarter " + (index + 1) + " · " + (year - 1) + "–" + year, headingTag: "h3",
      className: "quarter-comparison", axis: "Year", groups: comparisonColumns, rows,
    });
    if (quarter === index + 1) panel.setAttribute("aria-current", "true");
    for (const [label, values] of rows) {
      for (const type of typeLabels) {
        const {sent, approved, approvedWithoutSentDate: missing} = values.byType.get(type);
        if (!sent || approved <= sent) continue;
        const reason = missing
          ? "The sent date is missing for " + missing + " of " + approved + " approved quotes."
          : "Approvals include quotes sent in other quarters.";
        panel.append(element("p", label + " · " + type + " — " + reason, "comparison-note"));
      }
    }
    section.append(panel);
  });
  return section;
}

function managerSection(report, roster, team, year, period) {
  const section = element("section", "", "manager-reports");
  section.dataset.team = team;
  const header = element("div", "", "manager-heading");
  const info = element("div");
  info.append(element("h2", "Sub managers · " + year));
  header.append(info);
  section.append(header);
  if (!report.managerReports.size) {
    info.append(element("p", "No activity recorded for this year."));
    return section;
  }
  info.append(element("p", "Each joint assignment appears as one group. Records without a sub manager count under Unassigned."));
  const filter = element("select");
  filter.setAttribute("aria-label", "Show sub manager");
  const names = [...report.managerReports.keys()];
  const rank = name => name === "Unassigned" ? roster.length + 1 :
    roster.includes(name) ? roster.indexOf(name) : roster.length;
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  filter.add(new Option("All sub managers (" + names.length + ")", ""));
  const panels = new Map();
  for (const name of names) {
    filter.add(new Option(name, name));
    const breakdown = report.managerReports.get(name);
    const panel = quarterlyTable(breakdown, name + " · " + year, period, "manager-total");
    const selected = report.byManager.get(name);
    const summary = element("div", "", "manager-summary");
    summary.append(element("strong", period));
    for (const [label, field] of quoteColumns) {
      summary.append(element("span", label + " " + valueFor(selected, field)));
    }
    const other = selected.sent - selected.quoteTotal;
    if (other) summary.append(element("span", "Other or missing type · " + other + " sent"));
    panel.append(summary);
    panels.set(name, panel);
    section.append(panel);
  }
  const previous = tables.querySelector(".manager-reports");
  const selection = previous?.querySelector("select")?.value;
  if (previous?.dataset.team === team && panels.has(selection)) filter.value = selection;
  function filterPanels() {
    for (const [name, panel] of panels) panel.hidden = Boolean(filter.value && filter.value !== name);
  }
  filterPanels();
  filter.addEventListener("change", filterPanels);
  const actions = element("div", "", "manager-controls");
  const jump = element("button", "Year comparison ↓", "quiet");
  jump.type = "button";
  jump.addEventListener("click", () => {
    const target = byId("year-comparison-title");
    target.focus({preventScroll: true});
    target.scrollIntoView({block: "start"});
  });
  actions.append(filter, jump);
  header.append(actions);
  return section;
}

function teamTotalTable(report, year, period, detailTables, expanded) {
  const panel = quarterlyTable(report, "Team Total · " + year, period, "team-total");
  const details = element("details", "", "activity-details");
  details.open = expanded;
  const summary = element("summary", "All activity and quote types");
  const other = report.annual.sent - report.annual.quoteTotal;
  const note = other
    ? "Quote Total excludes " + other.toLocaleString("en-AU") + (other === 1 ? " quote" : " quotes") +
      " sent in " + year + " with a different or missing type."
    : "Quote Total counts quotes sent across the three types.";
  summary.append(element("span", note));
  details.append(summary, ...detailTables);
  panel.append(details);
  return panel;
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
  const roster = quoteOptions[team]?.manager ?? [];
  const report = summarise(records, dashboard ? teams.slice(1) : [team], year, quarter, roster);
  const period = quarter ? "Q" + quarter : "Full year";
  byId("report-period").textContent = (dashboard ? "All five teams" : "Team performance") + " · " + period + " " + year;
  stats.replaceChildren(...quoteColumns.map(([label, field]) => metric(label, field, report, year)));
  showChecks(report);
  const expanded = tables.querySelector(".activity-details")?.open ?? false;
  const activity = reportTable("Quarterly activity · " + year, "Quarter",
    report.quarters.map((row, i) => ["Q" + (i + 1), row]), report.annual, columns, period);
  const kinds = reportTable("Quote types · " + period, "Type", report.byType, report.total, quoteColumns);
  const yearSummary = reportTable("Year comparison · " + period, "Year",
    [[String(year), report.total], [String(year - 1), report.previous]]);
  if (dashboard) {
    tables.replaceChildren(reportTable("Team comparison", "Team", report.teamRows, report.total), activity, kinds, yearSummary);
  } else {
    const details = [activity, kinds];
    if (report.byManager.size) {
      const managers = [...report.byManager].sort(([a], [b]) => a.localeCompare(b));
      details.push(reportTable("Sub managers · " + period, "Sub manager", managers, report.total));
    }
    details.push(yearSummary);
    tables.replaceChildren(teamTotalTable(report, year, period, details, expanded),
      managerSection(report, roster, team, year, period), yearComparison(report, team, year, quarter));
  }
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
