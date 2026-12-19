const date = value => value ? new Date(value + "T00:00:00Z") : null;
const dollars = cents => cents == null ? null : cents / 100;
const aud = '"$"#,##0.00';

export function createWorkbook(ExcelJS, source, team, from, to) {
  if (from && to && from > to) throw new RangeError("Invalid date range");
  const book = new ExcelJS.Workbook();
  const label = team;
  const range = [from && "From " + from, to && "To " + to].filter(Boolean).join("   ·   ") || "All dates";
  const inTeam = row => team === "ALL" || team === row.team;
  const within = value => (!from && !to) || (value && (!from || value >= from) && (!to || value <= to));
  const quotes = source.quotes.filter(q => inTeam(q) && within(q.received_date));
  const terms = source.terminations.filter(t => inTeam(t) && within(t.requested_date));
  const refunds = source.refunds.filter(r => inTeam(r) && within(r.refund_date));
  // A termination can refer to an older quote outside the exported period.
  const numbers = new Map(source.quotes.filter(inTeam).map(q => [q.id, q.number]));

  function sheet(name, headers, widths, rows, formats = {}, subtitle = range) {
    const ws = book.addWorksheet(name, {views: [{state: "frozen", ySplit: 3, showGridLines: false}]});
    ws.columns = widths.map(width => ({width}));
    ws.mergeCells(1, 1, 1, headers.length);
    ws.getCell("A1").value = "SOR   /   " + label + "    ·    " + name;
    ws.mergeCells(2, 1, 2, headers.length);
    ws.getCell("A2").value = subtitle;
    ws.getRow(3).values = headers;
    for (const values of rows) ws.addRow(values);
    ws.eachRow((row, i) => {
      row.height = i === 1 ? 30 : i === 3 ? 34 : 22;
      row.eachCell((cell, col) => {
        cell.font = {name: "Calibri", size: i === 1 ? 14 : 10, bold: i === 1 || i === 3,
          color: {argb: i === 1 || i === 3 ? "FFFFFFFF" : "FF17324B"}};
        const bg = i === 1 ? "FF14344D" : i === 3 ? "FF096D88" : i % 2 ? "FFFFFFFF" : "FFF0F6FA";
        cell.fill = {type: "pattern", pattern: "solid", fgColor: {argb: bg}};
        cell.alignment = {vertical: "middle", wrapText: true};
        if (i <= 3) return;
        if (formats[col]) cell.numFmt = formats[col];
        if (cell.value instanceof Date) cell.numFmt = "yyyy-mm-dd";
        if (typeof cell.value === "string") {
          const lines = cell.value.split("\n").reduce((n, s) =>
            n + Math.max(1, Math.ceil(s.length * 1.4 / (widths[col - 1] - 2))), 0);
          row.height = Math.max(row.height, Math.min(405, lines * 15 + 6));
        }
      });
    });
    if (rows.length) ws.autoFilter = {from: {row: 3, column: 1}, to: {row: rows.length + 3, column: headers.length}};
  }

  sheet("Quote", ["Team","Site","Quote no.","Request no.","Status","Service","Type","Sub manager","Contact","Strata company",
    "Strata manager","Strata email","Received","Due","Sent","Approved","Description","Team Force (TF)"],
    [10,36,19,19,16,26,22,22,25,28,23,34,16,16,16,16,60,19],
    quotes.map(q => [q.team,q.site,q.number,q.request_number,q.approved ? "Approved" : q.sent_date ? "Sent" : "Requested",
      q.service,q.kind,q.manager,q.contact,q.strata_company,q.strata_manager,q.strata_email,date(q.received_date),
      date(q.due_date),date(q.sent_date),date(q.approved_date),q.description,q.team_force ? "Yes" : "No"]), {}, "Received   ·   " + range);
  sheet("Termination", ["Team","Site","Quote no.","Service","Requested","Ended","Status","Note","Sub manager"],
    [10,36,20,26,16,16,25,54,22], terms.map(t => [t.team,t.site,numbers.get(t.quote_id) || "",t.service,
      date(t.requested_date),date(t.ended_date),t.ended_date ? "End date recorded" : t.requested_date ? "Awaiting end date" : "Dates pending",t.note,t.manager || t.linked_manager]), {}, "Requested   ·   " + range);
  sheet("Refund", ["Team","Site","Refund date","Amount (AUD)","Note","Sub manager"], [10,36,17,20,56,22],
    refunds.map(r => [r.team,r.site,date(r.refund_date),dollars(r.amount_cents),r.note,r.manager]), {4:aud}, "Refund date   ·   " + range);
  return book;
}

if (typeof document !== "undefined") {
  const exportButton = byId("export-excel");
  exportButton.addEventListener("click", async () => {
    const team = teamView();
    const form = document.getElementById("quote-filters");
    const from = form.elements.from.value;
    const to = form.elements.to.value;
    if (!form.reportValidity()) return;
    if (from && to && from > to) {
      message("range-error", "The end date must be on or after the start date.");
      form.elements.to.focus();
      return;
    }
    exportButton.disabled = true;
    exportButton.textContent = "Exporting…";
    message("export-error", "");
    try {
      if (!window.ExcelJS) await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/sor/exceljs.min.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
      const [quotes, terminations, refunds] = await Promise.all(
        ["quotes", "terminations", "refunds"].map(name => api("/api/" + name)));
      const book = createWorkbook(window.ExcelJS, {quotes, terminations, refunds}, team, from, to);
      const bytes = await book.xlsx.writeBuffer();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      }));
      link.download = "SOR-" + team + "-" + (from || "start") + "-to-" + (to || "end") + ".xlsx";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch (error) {
      console.error(error);
      message("export-error", "Could not export Excel. Check the local server and run npm ci in sor, then retry.");
    } finally {
      exportButton.disabled = false;
      exportButton.textContent = "Export Excel";
    }
  });
}
