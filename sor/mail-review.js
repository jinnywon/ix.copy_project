"use strict";

let pendingMail = [], dismissedMail = [];
let lastMailRequest = 0;
let mailView = "review", mailPage = 1, mailTeam = "";
const mailsPerPage = 8;
const mailBusy = new Set();
const mailSearch = byId("mail-search");
const mailFilter = byId("mail-filter");
const mailSort = byId("mail-sort");

function clearMailSelection() {
  if (selectedMail) fileRead++;
  selectedMail = null;
  byId("mail-context").hidden = true;
}

function mailButton(label, action) {
  const control = element("button", label, "edit");
  control.type = "button";
  control.addEventListener("click", action);
  return control;
}

function mailDetails(item) {
  return [
    item.received_date || "수신일 확인 필요",
    item.request_number && "요청번호 " + item.request_number,
    item.site || "현장 확인 필요",
    item.service || "서비스 확인 필요"
  ].filter(Boolean).join(" · ");
}

function addCandidate(card, item, quote) {
  const box = element("article", "", "mail-candidate");
  box.append(element("strong", quote.team + " · " + (quote.number || "견적번호 미지정")),
    element("span", quote.basis.join(" · ") + " 일치", "mail-basis"),
    element("p", mailDetails(quote)));
  if (quote.description) box.append(element("pre", quote.description));
  if (!canEditTeam(quote.team)) {
    box.append(element("p", "연결하려면 수신 팀과 기존 견적 팀 모두의 수정 권한이 필요합니다.", "mail-hint"));
  } else if (quote.conflicts.length) {
    box.append(element("p", quote.conflicts.join(" · ") + " 불일치로 연결할 수 없습니다.", "mail-warning"));
  } else {
    const earlier = item.received_date && (!quote.received_date || item.received_date < quote.received_date);
    box.append(element("p", earlier ? "연결하면 최초 접수일이 " + item.received_date + "로 변경됩니다."
      : "연결해도 담당 팀과 최초 접수일은 유지됩니다.", "mail-hint"));
    box.append(mailButton("기존 견적에 연결", () => resolveMail(item, "link", quote)));
  }
  card.append(box);
}

function mailCard(item, expanded) {
  const card = element("details");
  card.dataset.id = String(item.id);
  card.open = expanded.has(card.dataset.id);
  const label = mailView === "review" ? item.reasons[0] : mailView === "dismiss" ? "제외됨" :
    item.status === "link" ? "기존 견적에 연결됨" : "견적 등록됨";
  const title = element("summary");
  title.append(element("span", item.team, "mail-team"),
    element("strong", item.subject || "(제목 없음)"),
    element("span", label, "mail-label"), element("time", item.received_date || "날짜 확인"));
  card.append(title);
  const content = element("div", "", "mail-content");
  content.append(element("p", mailDetails(item), "mail-meta"));
  if (/^https:\/\//i.test(item.link)) {
    const link = element("a", "Outlook 원본 메일 열기");
    link.href = item.link;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    content.append(link);
  }
  if (!canEditTeam(item.team) && mailView !== "done") {
    content.append(element("p", "다른 팀의 메일은 요약만 볼 수 있습니다.", "mail-hint"));
  } else if (mailView === "review") {
    for (const reason of item.reasons.slice(1)) content.append(element("p", reason));
    if (item.draft.description) content.append(element("pre", item.draft.description));
    const original = element("details");
    original.open = expanded.get(card.dataset.id);
    original.append(element("summary", "메일 본문"), element("pre", item.body || "본문 없음"));
    content.append(original);
    if (item.matches.length) {
      content.append(element("strong", "기존 견적 후보 " + item.matches.length + "건"));
      for (const quote of item.matches) addCandidate(content, item, quote);
    }
    const actions = element("div", "", "mail-actions");
    actions.append(mailButton("새 견적으로 검토", () => {
      clearMailSelection();
      selectedMail = item;
      openEditor();
    }), mailButton("PDF·이미지·카톡으로 보완", () => {
      clearMailSelection();
      fileRead++;
      selectedMail = item;
      const context = byId("mail-context");
      context.replaceChildren(document.createTextNode(item.subject + " · 아래에서 파일 또는 카톡으로 초안을 만드세요. "),
        mailButton("선택 취소", clearMailSelection));
      context.hidden = false;
      context.scrollIntoView({block:"center"});
    }), mailButton("견적 요청 아님", () => resolveMail(item, "dismiss")));
    content.append(actions);
  } else if (mailView === "dismiss") {
    content.append(mailButton("확인 필요로 복구", () => resolveMail(item, "restore")));
  } else {
    content.append(mailButton("연결된 견적 열기", async () => {
      const team = teamView();
      try {
        const quote = await api("/api/quotes/" + encodeURIComponent(item.quote_id));
        if (team !== teamView() || currentSheet() !== "quotes" || editor.open) return;
        clearMailSelection();
        openEditor(quote);
      } catch (err) { message("mail-feedback", err.message); }
    }));
  }
  if (mailBusy.has(item.id)) content.querySelectorAll("button").forEach(b => b.disabled = true);
  card.append(content);
  return card;
}

function renderMail() {
  const team = teamView();
  if (mailTeam !== team) {
    mailTeam = team;
    mailView = "review";
    mailPage = 1;
    mailSearch.value = mailFilter.value = "";
    message("mail-feedback", "");
  }
  const inTeam = item => team === "ALL" || item.team === team;
  const groups = {review: pendingMail.filter(inTeam), done: mailSources.filter(inTeam),
    dismiss: dismissedMail.filter(inTeam)};
  byId("mail-count").textContent = groups.review.length;
  byId("mail-done").textContent = groups.done.length;
  byId("mail-dismiss").textContent = groups.dismiss.length;
  const total = groups.review.length + groups.done.length + groups.dismiss.length;
  byId("mail-tools").hidden = !total;
  for (const tab of byId("mail-tabs").children) {
    tab.setAttribute("aria-pressed", String(tab.dataset.view === mailView));
  }
  mailFilter.hidden = mailView !== "review";
  const term = searchKey(mailSearch.value);
  const items = groups[mailView].filter(item => {
    if (mailView === "review" && mailFilter.value && !item.flags.includes(mailFilter.value)) return false;
    return matchesText(term, [item.subject, item.site, item.service, item.request_number, item.received_date,
      item.team, item.draft?.description, ...(item.matches || []).flatMap(q => [q.team,q.site,q.number,q.request_number])]);
  });
  const order = mailSort.value === "old" ? 1 : -1;
  items.sort((a, b) => order * (a.received_date.localeCompare(b.received_date) || a.id - b.id));
  const pages = Math.max(1, Math.ceil(items.length / mailsPerPage));
  mailPage = Math.max(1, Math.min(mailPage, pages));
  const start = (mailPage - 1) * mailsPerPage;
  byId("mail-pages").hidden = pages === 1;
  byId("mail-page").textContent = mailPage + " / " + pages;
  byId("mail-prev").disabled = mailPage === 1;
  byId("mail-next").disabled = mailPage === pages;
  const hint = items.length ? team + " · " + items.length + "건" :
    groups[mailView].length ? "조건에 맞는 메일이 없습니다." :
    mailView === "review" ? "확인할 메일이 없습니다." : "해당 메일이 없습니다.";
  if (byId("mail-alert").textContent !== hint) byId("mail-alert").textContent = hint;
  const list = byId("mail-list");
  const expanded = new Map([...list.querySelectorAll(":scope > details[open]")]
    .map(n => [n.dataset.id, Boolean(n.querySelector("details[open]"))]));
  list.replaceChildren(...items.slice(start, start + mailsPerPage).map(item => mailCard(item, expanded)));
}

async function resolveMail(item, action, quote) {
  if (mailBusy.has(item.id) || !canEditTeam(item.team) || (quote && !canEditTeam(quote.team))) return;
  mailBusy.add(item.id);
  const team = teamView();
  const payload = {mail_id: item.id, mail_revision: item.revision, action,
    quote_id: quote?.id, quote_version: quote?.version};
  renderMail();
  let feedback;
  try {
    await api("/api/mail/resolve", {method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify(payload)});
    if (selectedMail?.id === item.id) clearMailSelection();
    feedback = {link:"기존 견적에 연결했습니다.", dismiss:"제외함으로 이동했습니다. 제외함에서 복구할 수 있습니다.",
      restore:"확인 필요 목록으로 복구했습니다."}[action];
  } catch (err) {
    feedback = err.message;
  } finally {
    mailBusy.delete(item.id);
    if (team === teamView()) message("mail-feedback", feedback);
    await loadMail();
  }
}

async function loadMail(refreshQuotes = true) {
  const request = ++lastMailRequest;
  try {
    const data = await api("/api/mail");
    if (request !== lastMailRequest) return;
    pendingMail = data.items;
    dismissedMail = data.dismissed;
    mailSources = data.sources;
    byId("mail-status").textContent = data.status;
    if (selectedMail && !pendingMail.some(item => item.id === selectedMail.id && item.revision === selectedMail.revision)) {
      clearMailSelection();
      message("mail-feedback", "다른 화면에서 선택한 메일을 처리했습니다. 목록을 다시 확인해 주세요.");
    }
    renderMail();
    if (!refreshQuotes) render();
  } catch (err) {
    if (request !== lastMailRequest) return;
    byId("mail-status").textContent = "메일 목록을 불러오지 못했습니다. " + err.message;
  }
  if (refreshQuotes) await refresh();
}

function resetMailPage() {
  mailPage = 1;
  renderMail();
}

byId("mail-tabs").addEventListener("click", event => {
  const tab = event.target.closest("button");
  if (!tab || tab.dataset.view === mailView) return;
  mailView = tab.dataset.view;
  clearMailSelection();
  mailSearch.value = mailFilter.value = "";
  message("mail-feedback", "");
  resetMailPage();
});
mailSearch.addEventListener("input", resetMailPage);
mailFilter.addEventListener("change", resetMailPage);
mailSort.addEventListener("change", resetMailPage);
byId("mail-prev").addEventListener("click", () => { mailPage--; renderMail(); });
byId("mail-next").addEventListener("click", () => { mailPage++; renderMail(); });

window.addEventListener("sorchange", ({detail}) => {
  clearMailSelection();
  if (detail.sheet === "quotes") {
    renderMail();
    loadMail(false);
  }
});
byId("reload").addEventListener("click", () => loadMail());
byId("editor").addEventListener("close", clearMailSelection);
setInterval(() => { if (currentSheet() === "quotes") loadMail(); }, 30000);
