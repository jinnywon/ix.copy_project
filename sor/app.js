"use strict";

let selectedMail = null;
let mailSources = [];
const fields = ["description","team", "number", "request_number", "site", "contact", "manager", "kind", "service",
  "strata_company", "strata_manager", "strata_email", "received_date", "due_date", "sent_date", "approved_date"];
const form = byId("form");
const allServices = [...new Set(Object.values(quoteOptions).flatMap(options => options.service))];
const filters = byId("quote-filters");
const editor = byId("editor");
const input = (name) => form.elements.namedItem(name);
let quotes = [];
let loaded = false;
let editing = null;
let saving = false;
let readGeneration = 0;
let fileRead = 0;
let matchRead = 0;
let matchTimer;
let previousDraft = null;
const pageSize = 100;
let currentPage = 1;

function quoteStatus(q) {
  return q.approved ? "Approved" : q.sent_date ? "Sent" : "Requested";
}

function setQuoteChoices(manager, service) {
  const team = input("team").value;
  // An ALL draft may already have a service before the user picks a team.
  const choices = quoteOptions[team] || { manager: [], service: allServices };
  for (const [name, value] of Object.entries({manager, service})) {
    const select = input(name);
    const label = name === "manager" ? "sub manager" : "service";
    const placeholder = name === "manager" ? (team ? "Unassigned" : "Select a team first") : "Select service";
    select.replaceChildren(new Option(placeholder, ""), ...choices[name].map(text => new Option(text, text)));
    select.disabled = editing.readOnly || (!team && name === "manager");
    // Preserve historical labels on the original record only.
    const legacy = editing.original?.team === team && editing.original[name] === value;
    if (legacy && value && !choices[name].includes(value)) {
      select.add(new Option(value, value));
    }
    select.value = value;
    const unavailable = select.selectedIndex < 0;
    if (unavailable) select.value = "";
    message(name + "-hint", unavailable && team ? "“" + value + "” is unavailable for " + team + ". Select a " + label + "." : "");
  }
}

function fillQuoteFields(values) {
  for (const name of fields) {
    if (name !== "manager" && name !== "service") input(name).value = values[name] ?? "";
  }
  setQuoteChoices(values.manager || "", values.service || "");
  input("approved").checked = Boolean(values.approved);
  input("team_force").checked = Boolean(values.team_force);
  approvalFields();
}

function quoteValues() {
  const values = Object.fromEntries(fields.map(name => [name, input(name).value]));
  return {...values, approved: input("approved").checked, team_force: input("team_force").checked};
}

function render() {
  const team = teamView();
  const { query, status, from, to } = filters.elements;
  const term = searchKey(query.value);
  const numberOnly = query.value.trim().match(/^quote\s*#\s*(.+)$/i);
  const filtering = Boolean(term || status.value || from.value || to.value);
  const invalidRange = Boolean(from.value && to.value && from.value > to.value);
  message("range-error", invalidRange ? "The end date must be on or after the start date." : "");
  to.setAttribute("aria-invalid", String(invalidRange));
  const visible = invalidRange ? [] : quotes.filter(q => {
    if (team !== "ALL" && q.team !== team) return false;
    if (status.value && status.value !== quoteStatus(q)) return false;
    if (from.value || to.value) {
      if (!q.received_date || (from.value && q.received_date < from.value) ||
          (to.value && q.received_date > to.value)) return false;
    }
    if (numberOnly) return searchKey(q.number) === searchKey(numberOnly[1]);
    if (term === "tf" || term === "teamforce") return q.team_force;
    return !term || matchesText(term, fields.map(key => q[key]).concat(quoteStatus(q), q.manager || "Unassigned"));
  });
  byId("list-title").textContent = (team === "ALL" ? "All" : team) + " quotes";
  byId("count").textContent = String(visible.length);
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  currentPage = Math.min(currentPage, pages);
  const start = (currentPage - 1) * pageSize;
  const pageRows = visible.slice(start, start + pageSize);
  byId("quote-pagination").hidden = visible.length === 0;
  byId("page-summary").textContent = (start + 1) + "–" + (start + pageRows.length) + " of " + visible.length;
  byId("previous-page").disabled = currentPage === 1;
  byId("next-page").disabled = currentPage === pages;
  const fragment = document.createDocumentFragment();
  for (const q of pageRows) {
    const row = document.createElement("tr");
    row.dataset.quoteId = q.id;
    const site = element("td", q.site, "site");
    site.append(element("small", q.number || "No quote number"));
    if (q.request_number) site.append(element("small", "Request: " + q.request_number));
    for (const entry of mailSources.filter(m => m.quote_id === q.id)) {
      if (/^https:\/\//i.test(entry.link)) {
        const a = element("a", "Outlook · " + entry.subject);
        a.href = entry.link; a.target = "_blank"; a.rel = "noopener noreferrer";
        site.append(element("br"), a);
      }
    }
    const details = [q.strata_company, q.strata_manager, q.kind].filter(Boolean);
    if (details.length) site.append(element("small", details.join(" · ")));
    if (q.description) site.append(element("small", q.description));
    const label = quoteStatus(q);
    const badge = element("td");
    badge.append(element("span", label, "pill " + label.toLowerCase()));
    const actions = element("td");
    const writable = canEditTeam(q.team);
    const edit = element("button", writable ? "Edit" : "View", "edit");
    edit.type = "button";
    edit.setAttribute("aria-label", edit.textContent + " quote for " + q.site);
    edit.addEventListener("click", () => openEditor(q));
    const terminate = element("a", "New termination", "edit record-link");
    terminate.dataset.sheetLink = "";
    terminate.href = "/sor/terminations?quote=" + encodeURIComponent(q.id) + "#" + q.team;
    terminate.setAttribute("aria-label", "New termination for " + q.site);
    actions.append(edit);
    if (writable) actions.append(terminate);
    const tf = element("td", q.team_force ? "" : "—");
    tf.setAttribute("aria-label", q.team_force ? "Also requested from Team Force" : "No Team Force request");
    if (q.team_force) tf.append(element("span", "✓", "tf-mark"));
    row.append(element("td", q.team), site, tf, element("td", q.service || "—"),
      element("td", q.manager || "Unassigned"), element("td", q.received_date || "—"), element("td", q.sent_date || "—"),
      element("td", q.approved_date || "—"), badge, actions);
    fragment.append(row);
  }
  byId("list").replaceChildren(fragment);
  byId("table-area").hidden = visible.length === 0;
  byId("empty").hidden = visible.length > 0 || invalidRange;
  if (loaded) {
    byId("empty-title").textContent = filtering ? "No matching quotes" : "No quotes yet";
    byId("empty-text").textContent = filtering ? "Change or clear the filters to see more quotes." :
      canEditTeam(team) ? "Choose New quote to enter the first request." : "This team has no quotes to display.";
  }
}

async function refresh() {
  const generation = ++readGeneration;
  try {
    const data = await api("/api/quotes");
    if (generation !== readGeneration) return;
    quotes = data;
    loaded = true;
    message("error", "");
    render();
  } catch (err) {
    if (generation !== readGeneration) return;
    message("error", err.message);
    if (!loaded) byId("empty-title").textContent = "The records could not be loaded.";
  }
}

function localToday() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0")].join("-");
}

function approvalFields() {
  const checked = input("approved").checked;
  input("approved_date").disabled = !checked;
  input("approved_date").required = checked;
}

function showMatchReview() {
  const isDraft = editing?.version === null;
  const review = isDraft ? editing.review : null;
  const matches = review?.matches || [];
  const checking = isDraft && !review;
  byId("match-panel").hidden = !checking && !matches.length;
  byId("save").hidden = Boolean(matches.length || editing?.readOnly);
  byId("save").disabled = saving || checking;
  byId("save-separate").hidden = !matches.length;
  byId("save-separate").disabled = saving;
  byId("match-retry").hidden = !isDraft || !editing.lookupError;
  byId("match-info").textContent = editing?.lookupError || (checking ? "Checking all SOR teams…" :
    "Compare the records below. Open an existing quote or save this as a separate request.");
  const list = document.createDocumentFragment();
  for (const quote of matches) {
    const row = element("article", "", "match-row");
    row.append(element("strong", quote.team + " · " + (quote.number || "No quote number")),
      element("div", quote.site),
      element("p", "Service: " + (quote.service || "—") + " · Type: " + (quote.kind || "—")),
      element("p", "Date received: " + (quote.received_date || "—") + " · Approval: " +
        (quote.approved ? "Approved " + quote.approved_date : "Not approved")));
    if (quote.request_number) row.append(element("p", "Request: " + quote.request_number));
    const action = element("button", "Open existing quote", "edit");
    action.type = "button";
    action.disabled = saving;
    action.addEventListener("click", () => openMatchedQuote(quote.id));
    const footer = element("footer");
    footer.append(element("small", "Matched by " + quote.reasons.join(" and ")), action);
    if (editing.mailId && quote.link_allowed && canEditTeam(quote.team)) {
      const link = element("button", "Link email to this quote", "edit");
      link.type = "button";
      link.disabled = saving;
      link.addEventListener("click", () => linkDraftMail(quote));
      if (quote.description) row.append(element("p", quote.description));
      row.append(element("p", "Linking keeps the existing quote and the earliest received date. Draft edits will be discarded."));
      footer.append(link);
    }
    row.append(footer);
    list.append(row);
  }
  byId("match-list").replaceChildren(list);
}

function mailSupplement() {
  return {site: input("site").value.trim(), service: input("service").value.trim(),
    request_number: input("request_number").value.trim()};
}

async function linkDraftMail(quote) {
  if (saving || !editing?.mailId) return;
  const body = {mail_id: editing.mailId, mail_revision: editing.mailRevision, action: "link",
    quote_id: quote.id, quote_version: quote.version, supplement: mailSupplement()};
  saving = true;
  showMatchReview();
  try {
    await api("/api/mail/resolve", {method: "POST", headers: {"Content-Type":"application/json"},
      body: JSON.stringify(body)});
    clearMailSelection();
    editor.close();
    message("mail-feedback", "기존 견적에 연결했습니다.");
    await loadMail();
  } catch (err) {
    message("form-error", err.message);
    scheduleMatchCheck();
  } finally {
    saving = false;
    showMatchReview();
  }
}

function scheduleMatchCheck(delay = 0) {
  clearTimeout(matchTimer);
  const read = ++matchRead;
  if (editing?.version !== null) {
    showMatchReview();
    return;
  }
  const site = input("site").value.trim(), number = input("number").value.trim();
  const requestNumber = input("request_number").value.trim();
  editing.lookupError = "";
  editing.review = site || number || requestNumber ? null : { matches: [] };
  showMatchReview();
  if (editing.review) return;
  matchTimer = setTimeout(async () => {
    try {
      const params = new URLSearchParams({site, number, request_number: requestNumber});
      if (editing.mailId) {
        params.set("mail_id", editing.mailId);
        params.set("service", input("service").value.trim());
      }
      const review = await api("/api/quotes/matches?" + params);
      if (read !== matchRead) return;
      editing.review = review;
    } catch (err) {
      if (read !== matchRead) return;
      editing.lookupError = err.message;
    }
    showMatchReview();
  }, delay);
}

function releaseSourceFile() {
  const link = byId("source-file");
  if (link.hasAttribute("href")) URL.revokeObjectURL(link.href);
  link.removeAttribute("href");
}

async function openMatchedQuote(id) {
  if (saving) return;
  const read = matchRead;
  saving = true;
  showMatchReview();
  try {
    const quote = await api("/api/quotes/" + encodeURIComponent(id));
    if (read !== matchRead) return;
    previousDraft = { id: editing.id, source: editing.source, view: teamView(), mail: selectedMail, values: quoteValues() };
    if (previousDraft.view !== "ALL" && previousDraft.view !== quote.team) location.hash = quote.team;
    openEditor(quote);
  } catch (err) {
    message("form-error", err.message);
  } finally {
    saving = false;
    showMatchReview();
  }
}

function openEditor(q = null, source = null) {
  if (!q && !canEditTeam(selectedMail?.team || teamView())) return;
  fileRead++;
  releaseSourceFile();
  form.reset();
  byId("original-contact").hidden = !q?.contact;
  message("form-error", "");
  editing = { id: q ? q.id : crypto.randomUUID(), version: q ? q.version : null, source, original: q,
    readOnly: Boolean(q && !canEditTeam(q.team)) };
  setEditorAccess(form, editing.readOnly);
  const values = q ? {...q} : {team: newTeam()};
  byId("chat-review").hidden = !source;
  const fileLink = byId("source-file");
  fileLink.hidden = !source?.file;
  const serviceConflict = selectedMail?.draft.service && source?.draft.service &&
    selectedMail.draft.service !== source.draft.service;
  if (source) {
    const draft = source.draft;
    values.number = draft.number;
    values.request_number = draft.request_number;
    const labels = { site: "site", service: "service", received_date: "date received",
      strata_company: "strata company", strata_manager: "strata manager", strata_email: "strata email" };
    for (const name of Object.keys(labels)) {
      values[name] = draft[name];
    }
    const missing = Object.entries(labels)
      .filter(([name]) => !values[name] && !selectedMail?.draft[name])
      .map(([, label]) => label);
    let result = "Check the details before saving the quote.";
    if (draft.needsMailCrop) result = "The open message could not be separated from the inbox. Upload a crop of the message or enter the details manually.";
    else if (draft.ambiguousRequest) result = "Multiple requests found. Choose a file for one request or enter it manually.";
    else if (draft.ambiguousSite) result = "Multiple sites found. Enter the details for this quote only.";
    else if (serviceConflict) result = "The email and the new source indicate different services. Check both and choose a service.";
    else if (draft.serviceReview) result = "The service is unclear or more than one was mentioned. Check the request and choose a service.";
    else if (source.file && !source.parseText.trim()) result = "No clear text was found. Check the original file and enter the details.";
    else if (missing.length) result = "Check the source for " + missing.join(", ") + ".";
    byId("chat-result").textContent = result;
    byId("chat-original").textContent = source.text || "No text found.";
    byId("source-summary").textContent = source.file ? "View extracted text" : "View original message";
    if (source.file) {
      fileLink.href = URL.createObjectURL(source.file.slice(0, source.file.size, source.mime));
      fileLink.textContent = "Open original · " + source.file.name;
    }
    byId("chat-review").querySelector("details").open = false;
  }
  if (!q && selectedMail) {
    const draft = selectedMail.draft;
    for (const name of ["team","site","description","service","request_number","received_date"]) {
      if (name === "service" && (source?.draft.serviceReview || serviceConflict)) {
        values.service = "";
        continue;
      }
      if (name==="team" || name==="received_date" || !values[name]) values[name] = draft[name];
    }
    editing.mailId = selectedMail.id;
    editing.mailRevision = selectedMail.revision;
  }
  fillQuoteFields(values);
  byId("edit-title").textContent = editing.readOnly ? "View quote" : q ? "Edit quote" : "New quote";
  byId("save").textContent = q ? "Save changes" : "Save";
  if (source) {
    byId("edit-title").textContent = "Review quote draft";
    byId("save").textContent = "Save quote";
  }
  byId("sample").hidden = Boolean(q || source || selectedMail);
  byId("back-draft").hidden = !previousDraft || !q;
  scheduleMatchCheck();
  if (!editor.open) editor.showModal();
  input("site").focus();
}

function closeEditor() {
  if (!saving) editor.close();
}

function resetPage() {
  currentPage = 1;
  render();
}

filters.addEventListener("input", resetPage);
filters.addEventListener("submit", event => event.preventDefault());
byId("clear-filters").addEventListener("click", () => {
  filters.reset();
  resetPage();
});
byId("previous-page").addEventListener("click", () => {
  currentPage = Math.max(1, currentPage - 1);
  render();
});
byId("next-page").addEventListener("click", () => {
  currentPage++;
  render();
});
byId("new").addEventListener("click", () => {
  clearMailSelection();
  openEditor();
});
const chatText = byId("chat-text");
// Resolve the shared rules before the first paste. Loading only on submit
// leaves the previous editor's values around while the module graph loads.
const chatParser = import("/sor/kakao-draft.js").catch(() => null);
byId("chat-example").addEventListener("click", () => {
  chatText.value = "[Demo manager] [9:20 AM] SP DEMO-0502 (18 Example St, Demo Town)\nCould we get a gardening quote?\nDate received: 04/11/2026\nStrata company: Example Strata\nStrata manager: Casey Demo <casey@example.invalid>";
  chatText.setCustomValidity("");
  chatText.focus();
});
chatText.addEventListener("input", () => chatText.setCustomValidity(""));
byId("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  const original = chatText.value.trim();
  if (!original) {
    chatText.setCustomValidity("Paste a quote request to continue.");
    chatText.reportValidity();
    return;
  }
  const read = ++fileRead;
  const parser = await chatParser;
  if (read !== fileRead || editor.open || chatText.value.trim() !== original) return;
  if (!parser) {
    chatText.setCustomValidity("Could not read the request. Refresh the page or enter the quote manually.");
    chatText.reportValidity();
    return;
  }
  openEditor(null, { text: original, draft: parser.parseChatQuote(original) });
});
const fileInput = byId("quote-file");
const fileStatus = byId("file-status");
fileInput.addEventListener("change", () => { fileStatus.textContent = ""; });
window.addEventListener("sorchange", () => { fileRead++; });
byId("file-form").addEventListener("submit", async event => {
  event.preventDefault();
  const file = fileInput.files[0];
  if (!file || fileInput.disabled) return;
  const read = ++fileRead;
  fileInput.disabled = true;
  byId("read-file").disabled = true;
  fileStatus.textContent = "Opening file…";
  try {
    const { readQuoteFile, parseFileDraft } = await import("/sor/file-draft.js");
    const source = await readQuoteFile(file, text => { fileStatus.textContent = text; });
    if (read !== fileRead || editor.open) {
      fileStatus.textContent = "Choose Create draft from file again when you are ready.";
      return;
    }
    openEditor(null, { ...source, draft: parseFileDraft(source) });
    fileStatus.textContent = "";
  } catch (err) {
    fileStatus.textContent = err.message;
  } finally {
    fileInput.disabled = false;
    byId("read-file").disabled = false;
  }
});
byId("close").addEventListener("click", closeEditor);
byId("cancel").addEventListener("click", closeEditor);
for (const name of ["number", "site"]) input(name).addEventListener("input", () => scheduleMatchCheck(150));
input("team").addEventListener("change", () => {
  setQuoteChoices(input("manager").value, input("service").value);
  if (editing?.mailId) scheduleMatchCheck();
});
for (const name of ["manager", "service"]) input(name).addEventListener("change", () => message(name + "-hint", ""));
input("service").addEventListener("input", () => { if (editing?.mailId) scheduleMatchCheck(150); });
byId("match-retry").addEventListener("click", () => scheduleMatchCheck());
byId("back-draft").addEventListener("click", () => {
  if (saving || !previousDraft) return;
  const draft = previousDraft;
  previousDraft = null;
  if (teamView() !== draft.view) location.hash = draft.view;
  selectedMail = draft.mail;
  openEditor(null, draft.source);
  editing.id = draft.id;
  fillQuoteFields(draft.values);
  scheduleMatchCheck();
});
editor.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
editor.addEventListener("close", () => {
  clearTimeout(matchTimer);
  ++matchRead;
  releaseSourceFile();
  previousDraft = null;
  editing = null;
  byId("chat-original").textContent = "";
  refresh();
});
input("approved").addEventListener("change", () => {
  approvalFields();
  input("approved_date").value = input("approved").checked ? localToday() : "";
});
byId("sample").addEventListener("click", () => {
  const sample = { number: "DEMO-Q-0501", site: "SP DEMO-0501 (15 Example St, Demo Town)",
    strata_company: "Example Strata", strata_manager: "Casey Demo", strata_email: "casey@example.invalid",
    manager: "", kind: "Regular", service: "Cleaning",
    received_date: "2026-11-02" };
  fillQuoteFields({...quoteValues(), ...sample});
  scheduleMatchCheck();
});
form.addEventListener("submit", event => {
  event.preventDefault();
  saveQuote(false);
});
byId("save-separate").addEventListener("click", () => {
  if (form.reportValidity()) saveQuote(true);
});
async function saveQuote(separate) {
  if (saving || editing?.readOnly) return;
  const payload = { id: editing.id, ...quoteValues() };
  for (const name of fields) payload[name] = payload[name].trim();
  if (!payload.site) {
    message("form-error", "Enter an SP number or site address.");
    input("site").focus();
    return;
  }
  const isNew = editing.version === null;
  if (isNew) {
    if (!editing.review) return;
    if (editing.review.matches.length && !separate) {
      byId("save-separate").focus();
      return;
    }
    if (separate) payload.review_token = editing.review.review_token;
  }
  if (editing.mailId) {
    payload.mail_id = editing.mailId;
    payload.mail_revision = editing.mailRevision;
  }
  if (!isNew) payload.version = editing.version;
  saving = true;
  const read = matchRead;
  showMatchReview();
  message("form-error", "");
  try {
    const q = await api(isNew ? "/api/quotes" : "/api/quotes/" + editing.id, {
      method: isNew ? "POST" : "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    ++readGeneration;
    const index = quotes.findIndex(row => row.id === q.id);
    if (index >= 0) quotes[index] = q;
    else {
      quotes.unshift(q);
      currentPage = 1;
    }
    render();
    if (editing.source?.file) fileInput.value = "";
    else if (editing.source) chatText.value = "";
    if (editing.mailId) clearMailSelection();
    editor.close();
    loadMail();
    byId("notice").textContent = "Quote saved.";
  } catch (err) {
    if (err.review && read === matchRead) {
      editing.review = err.review;
      showMatchReview();
      byId("match-panel").scrollIntoView({ block: "nearest" });
    }
    message("form-error", err.message);
  } finally {
    saving = false;
    showMatchReview();
  }
}
window.addEventListener("sorchange", async ({ detail }) => {
  if (detail.sheet !== "quotes") return;
  const params = new URLSearchParams(location.search);
  if (params.has("number")) {
    filters.reset();
    filters.elements.query.value = "Quote #" + params.get("number");
    history.replaceState(null, "", "/sor/" + location.hash);
    filters.elements.query.focus();
  }
  resetPage();
  const id = params.get("record");
  const url = location.href;
  await refresh();
  if (!id || url !== location.href || !loaded || editor.open) return;
  const q = quotes.find(row => row.id === id);
  history.replaceState(null, "", "/sor/" + location.hash);
  if (q) openEditor(q);
  else message("error", "The linked quote could not be found.");
});
