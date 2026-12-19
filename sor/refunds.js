const byId = name => document.getElementById("refunds-" + name);
const message = (name, text) => window.message("refunds-" + name, text);
const query = byId("query");
query.addEventListener("input", render);

const editor = byId("editor");
const form = byId("form");
const field = name => form.elements.namedItem(name);
const dollars = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let refunds = [];
let editing;
let saving = false;
let readVersion = 0;
let loaded = false;

function readCents(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(trimmed)) {
    throw new Error("Enter an amount from 0 to 9999999999.99 with up to two decimal places and no commas.");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function render() {
  const term = searchKey(query.value.replace(/[$,]/g, ""));
  const team = teamView();
  const visible = refunds.filter(row => (team === "ALL" || row.team === team) &&
    matchesText(term, [row.team, row.site, row.note, row.refund_date, row.manager,
      row.amount_cents === null ? "Not entered" : (row.amount_cents / 100).toFixed(2)]));
  byId("list-title").textContent = (team === "ALL" ? "All" : team) + " refunds";
  byId("count").textContent = String(visible.length);
  const fragment = document.createDocumentFragment();
  for (const refund of visible) {
    const row = element("tr");
    row.dataset.refundId = refund.id;
    const amount = refund.amount_cents === null ? "Not entered" : dollars.format(refund.amount_cents / 100);
    const edit = element("button", canEditTeam(refund.team) ? "Edit" : "View", "edit");
    edit.type = "button";
    edit.setAttribute("aria-label", edit.textContent + " refund for " + refund.site);
    edit.addEventListener("click", () => openEditor(refund));
    const actions = element("td");
    actions.append(edit);
    const site = element("td", refund.site, "site");
    if (refund.manager) site.append(element("small", refund.manager));
    row.append(element("td", refund.team), site,
      element("td", refund.refund_date || "—"), element("td", amount), actions);
    fragment.append(row);
  }
  byId("list").replaceChildren(fragment);
  byId("table-area").hidden = !visible.length;
  byId("empty").hidden = Boolean(visible.length);
  if (loaded) {
    byId("empty-title").textContent = term ? "No matching refunds" : "No refunds yet";
    byId("empty-text").textContent = term ? "Change or clear the search." :
      canEditTeam(team) ? "Choose New refund to enter the site and amount." : "This team has no refunds to display.";
  }
}

async function refresh() {
  const version = ++readVersion;
  try {
    const data = await api("/api/refunds");
    if (version !== readVersion) return;
    refunds = data;
    loaded = true;
    message("error", "");
    render();
  } catch (err) {
    if (version !== readVersion) return;
    message("error", err.message);
    if (!refunds.length) byId("empty-title").textContent = "The records could not be loaded.";
  }
}

function openEditor(record = null) {
  if (!record && !canEditTeam(teamView())) return;
  form.reset();
  message("form-error", "");
  if (record) {
    for (const name of ["team", "site", "refund_date", "note"]) field(name).value = record[name];
    field("amount").value = record.amount_cents === null ? "" : (record.amount_cents / 100).toFixed(2);
  } else {
    field("team").value = newTeam();
  }
  editing = record || { id: crypto.randomUUID() };
  const readOnly = Boolean(record && !canEditTeam(record.team));
  setEditorAccess(form, readOnly);
  setRegisterManager(form, record, readOnly);
  field("team").onchange = () => setRegisterManager(form, record, readOnly);
  byId("sample").hidden = Boolean(record);
  byId("edit-title").textContent = readOnly ? "View refund" : record ? "Edit refund" : "New refund";
  byId("save").textContent = record ? "Save changes" : "Save";
  editor.showModal();
  field(record ? "amount" : "site").focus();
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (saving || !canEditTeam(editing.team || field("team").value)) return;
  saving = true;
  byId("save").disabled = true;
  message("form-error", "");
  try {
    const payload = { id: editing.id, currency: "AUD", amount_cents: readCents(field("amount").value) };
    for (const name of ["team", "site", "manager", "refund_date", "note"]) payload[name] = field(name).value.trim();
    const isNew = editing.version === undefined;
    if (!isNew) payload.version = editing.version;
    const saved = await api(isNew ? "/api/refunds" : "/api/refunds/" + editing.id, {
      method: isNew ? "POST" : "PUT",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    ++readVersion;
    const index = refunds.findIndex(r => r.id === saved.id);
    if (index === -1) refunds.unshift(saved);
    else refunds[index] = saved;
    render();
    editor.close();
    byId("notice").textContent = "Refund saved.";
  } catch (err) {
    message("form-error", err.message);
  } finally {
    saving = false;
    byId("save").disabled = false;
  }
});

function closeEditor() {
  if (!saving) editor.close();
}
byId("new").addEventListener("click", () => openEditor());
byId("reload").addEventListener("click", refresh);
byId("cancel").addEventListener("click", closeEditor);
byId("close").addEventListener("click", closeEditor);
byId("sample").addEventListener("click", () => {
  field("site").value = "SP DEMO-0501 (15 Example St, Demo Town)";
  field("refund_date").value = "2026-11-04";
  field("amount").value = "120.00";
});
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
editor.addEventListener("close", refresh);
window.addEventListener("sorchange", ({detail}) => {
  if (detail.sheet !== "refunds") return;
  render();
  refresh();
});
