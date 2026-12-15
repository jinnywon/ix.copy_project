"use strict";
let pendingMail = [];
let lastMailRequest = 0;
let lastTeam = "";
let previousIds = new Set();

function clearMailSelection() {
  selectedMail = null;
  byId("mail-context").hidden = true;
}

function button(label, action) {
  const control = element("button", label, "edit");
  control.type = "button";
  control.addEventListener("click", action);
  return control;
}

function renderMail() {
  const team = teamView();
  const items = pendingMail.filter(m => team === "ALL" || m.team === team);
  const ids = new Set(items.map(m => m.id));
  if (lastTeam !== team || items.some(m => !previousIds.has(m.id)) || previousIds.size !== ids.size) {
    byId("mail-alert").textContent = items.length ? team + " · 확인할 메일 " + items.length + "건" : "확인할 메일이 없습니다.";
  }
  previousIds = ids;
  lastTeam = team;
  byId("mail-count").textContent = String(items.length);
  const list = byId("mail-list");
  const expanded = new Set([...list.querySelectorAll("details[open]")].map(n => n.dataset.id));
  list.replaceChildren();
  for (const item of items) {
    const card = element("details");
    card.dataset.id = String(item.id);
    card.open = expanded.has(card.dataset.id);
    card.append(element("summary", item.team + " · " + item.subject + " — " + item.reasons[0]));
    for (const reason of item.reasons) card.append(element("p",reason));
    card.append(element("p","접수일 " + item.draft.received_date));
    if (/^https:\/\//i.test(item.link)) {
      const link = element("a","Outlook 원본 메일 열기");
      link.href = item.link; link.target = "_blank"; link.rel = "noopener noreferrer"; card.append(link);
    }
    const original = element("details");
    original.append(element("summary","메일 본문"),element("pre",item.body));
    card.append(original,button("새 견적으로 검토",()=>{clearMailSelection(); selectedMail=item; openEditor();}),
      button("PDF·이미지·카톡으로 보완",()=>{
        selectedMail=item;
        const context=byId("mail-context");
        context.replaceChildren(document.createTextNode(item.subject+" · 아래에서 파일 또는 카톡으로 초안을 만드세요. "),
          button("선택 취소",clearMailSelection));
        context.hidden=false;
        byId("file-form").scrollIntoView({block:"center"});
      }));
    if (item.candidate) card.append(button("기존 견적에 연결",()=>resolveMail(item,"link")));
    card.append(button("견적 요청 아님",()=>resolveMail(item,"dismiss")));
    list.append(card);
  }
}

async function resolveMail(item, action) {
  try {
    await api("/api/mail/resolve",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({mail_id:item.id,action})});
    if (selectedMail?.id===item.id) clearMailSelection();
    await loadMail();
  } catch (err) { message("error",err.message); }
}

async function loadMail(refreshQuotes = true) {
  const request = ++lastMailRequest;
  try {
    const data = await api("/api/mail");
    if (request !== lastMailRequest) return;
    pendingMail = data.items;
    mailSources = data.sources;
    byId("mail-status").textContent = data.status;
    if (selectedMail && !pendingMail.some(item=>item.id===selectedMail.id)) clearMailSelection();
    renderMail();
    if (!refreshQuotes) render();
  } catch (err) {
    if (request !== lastMailRequest) return;
    byId("mail-status").textContent = "메일 목록을 불러오지 못했습니다. "+err.message;
  }
  if (refreshQuotes) await refresh();
}

window.addEventListener("sorchange", ({detail}) => {
  clearMailSelection();
  if (detail.sheet === "quotes") {
    renderMail();
    loadMail(false);
  }
});
byId("reload").addEventListener("click",()=>loadMail());
byId("editor").addEventListener("close",clearMailSelection);
// app.js already loads the quotes and opens any linked termination's quote.
setInterval(() => { if (currentSheet() === "quotes") loadMail(); }, 30000);
