const byId = name => document.getElementById("terminations-" + name);
const message = (name, text) => window.message("terminations-" + name, text);
const query = byId("query");
query.addEventListener("input", render);

const form = byId("form");
const dialog = byId("editor");
const field = (name) => form.elements.namedItem(name);
const fields = ["team", "site", "service", "requested_date", "ended_date", "note"];
let records = [];
let loaded = false;
let generation = 0;
let draft = null;
let saving = false;

function terminationStatus(r) {
  return r.ended_date ? "End date recorded" : r.requested_date ? "Awaiting end date" : "Dates pending";
}

function render() {
  const term = searchKey(query.value);
  const team = teamView();
  const visible = records.filter(r => (team === "ALL" || r.team === team) &&
    matchesText(term, [...fields.map(key => r[key]), r.manager || r.linked_manager, terminationStatus(r)]));
  byId("list-title").textContent = (team === "ALL" ? "All" : team) + " terminations";
  byId("count").textContent = String(visible.length);
  const fragment = document.createDocumentFragment();
  for (const r of visible) {
    const row = element("tr");
    row.dataset.terminationId = r.id;
    const site = element("td", r.site, "site");
    if (r.manager || r.linked_manager) site.append(element("small", r.manager || r.linked_manager));
    if (r.quote_id) {
      const link = element("a", "View linked quote", "source-link");
      link.dataset.sheetLink = "";
      link.href = "/sor/?record=" + encodeURIComponent(r.quote_id) + "#" + r.team;
      const detail = element("small");
      detail.append(link);
      site.append(detail);
    }
    const badge = element("td");
    const status = terminationStatus(r);
    badge.append(element("span", status, "pill " + (r.ended_date ? "approved" : "registered")));
    const actions = element("td");
    const edit = element("button", canEditTeam(r.team) ? "Edit" : "View", "edit");
    edit.type = "button";
    edit.setAttribute("aria-label", edit.textContent + " termination for " + r.site);
    edit.addEventListener("click", () => openEditor(r));
    actions.append(edit);
    row.append(element("td", r.team), site, element("td", r.service),
      element("td", r.requested_date || "—"), element("td", r.ended_date || "—"), badge, actions);
    fragment.append(row);
  }
  byId("list").replaceChildren(fragment);
  byId("table-area").hidden = visible.length === 0;
  byId("empty").hidden = visible.length > 0;
  if (loaded) {
    byId("empty-title").textContent = term ? "No matching terminations" : "No terminations yet";
    byId("empty-text").textContent = term ? "Change or clear the search." :
      canEditTeam(team) ? "Choose New termination to enter the site and service." : "This team has no terminations to display.";
  }
}

async function refresh() {
  const read = ++generation;
  try {
    const data = await api("/api/terminations");
    if (read !== generation) return;
    records = data;
    loaded = true;
    message("error", "");
    render();
  } catch (err) {
    if (read !== generation) return;
    message("error", err.message);
    if (!loaded) byId("empty-title").textContent = "The records could not be loaded.";
  }
}

function openEditor(record = null, quote = null) {
  if (!record && !canEditTeam(quote?.team || teamView())) {
    message("error", "This team is view only.");
    return;
  }
  form.reset();
  message("form-error", "");
  draft = {
    id: record ? record.id : crypto.randomUUID(),
    version: record ? record.version : null,
    quote_id: record ? record.quote_id : (quote ? quote.id : null)
  };
  if (record) {
    for (const name of fields) field(name).value = record[name];
  } else {
    field("team").value = quote ? quote.team : newTeam();
    field("site").value = quote ? quote.site : "";
  }
  draft.readOnly = Boolean(record && !canEditTeam(record.team));
  setEditorAccess(form, draft.readOnly);
  setRegisterManager(form, record, draft.readOnly, quote?.manager || record?.linked_manager);
  field("team").onchange = () => setRegisterManager(form, record, draft.readOnly);
  if (draft.quote_id) {
    field("team").disabled = true;
    field("site").readOnly = true;
  }
  byId("linked-info").hidden = !draft.quote_id;
  byId("sample").hidden = Boolean(record);
  byId("edit-title").textContent = draft.readOnly ? "View termination" : record ? "Edit termination" : "New termination";
  byId("save").textContent = record ? "Save changes" : "Save";
  dialog.showModal();
  field(record ? "ended_date" : "service").focus();
}

function closeEditor() {
  if (!saving) dialog.close();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving || draft.readOnly) return;
  const payload = { id: draft.id, quote_id: draft.quote_id, manager: field("manager").value };
  for (const name of fields) payload[name] = field(name).value.trim();
  if (!payload.site || !payload.service) {
    message("form-error", "Enter the site and the service that is ending.");
    return;
  }
  const isNew = draft.version === null;
  if (!isNew) payload.version = draft.version;
  message("form-error", "");
  saving = true;
  byId("save").disabled = true;
  try {
    await api(isNew ? "/api/terminations" : "/api/terminations/" + draft.id, {
      method: isNew ? "POST" : "PUT",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    dialog.close();
    byId("notice").textContent = "Termination saved.";
  } catch (err) {
    message("form-error", err.message);
  } finally {
    saving = false;
    byId("save").disabled = false;
  }
});

byId("new").addEventListener("click", () => openEditor());
byId("sample").addEventListener("click", () => {
  if (!draft.quote_id) field("site").value = "SP DEMO-0501 (15 Example St, Demo Town)";
  field("service").value = "Gardening";
  field("requested_date").value = "2026-11-04";
});
byId("reload").addEventListener("click", refresh);
byId("close").addEventListener("click", closeEditor);
byId("cancel").addEventListener("click", closeEditor);
dialog.addEventListener("cancel", e => { if (saving) e.preventDefault(); });
dialog.addEventListener("close", refresh);

window.addEventListener("sorchange", async ({detail}) => {
  if (detail.sheet !== "terminations") return;
  const url = location.href;
  render();
  await refresh();
  if (url !== location.href) return;
  const quoteId = new URLSearchParams(location.search).get("quote");
  if (!quoteId || !loaded || dialog.open) return;
  try {
    const quote = await api("/api/quotes/" + encodeURIComponent(quoteId));
    if (url !== location.href) return;
    if (quote.id !== quoteId) throw new Error("The linked quote could not be found.");
    history.replaceState(null, "", "/sor/terminations#" + quote.team);
    render();
    if (!dialog.open) openEditor(null, quote);
  } catch (err) {
    message("error", err.message);
  }
});
