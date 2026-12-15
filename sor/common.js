"use strict";

if (window.self !== window.top) document.documentElement.classList.add("in-ix-tab");

const byId = id => document.getElementById(id);
const teams = ["ALL", "S1", "S2", "S3", "S4", "S5"];

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function message(id, text) {
  const node = byId(id);
  node.textContent = text;
  node.hidden = !text;
}

function teamView() {
  const team = location.hash.slice(1);
  return teams.includes(team) ? team : "ALL";
}

const sheets = {
  review: "Review", quotes: "Quote", terminations: "Termination",
  refunds: "Refund", calculator: "Quote helper"
};
const teamNav = byId("team-nav");
const registerNav = document.querySelector(".sections");
const dashboardLink = element("a", "Dashboard", "team dashboard-link");
dashboardLink.href = "/sor/dashboard";
teamNav.append(dashboardLink);
for (const team of teams) teamNav.append(element("a", team, "team"));
for (const [key, title] of Object.entries(sheets)) {
  const link = element("a", title);
  link.dataset.sheet = key;
  registerNav.append(link);
}

function sheetPath(sheet, team) {
  return "/sor/" + (sheet === "quotes" ? "" : sheet) + "#" + team;
}

function currentSheet() {
  return location.pathname.slice("/sor/".length) || "quotes";
}

function selectLink(link, selected) {
  if (selected) link.setAttribute("aria-current", "page");
  else link.removeAttribute("aria-current");
}

function showSheet() {
  const team = teamView();
  if (currentSheet() === "review" && team === "ALL") history.replaceState(null, "", "/sor/dashboard");
  const sheet = currentSheet();
  const dashboard = sheet === "dashboard";
  const panel = dashboard ? "review" : sheet;
  document.title = dashboard ? "SOR · Dashboard" : "SOR · " + team + " · " + sheets[sheet];
  selectLink(dashboardLink, dashboard);
  for (const link of teamNav.querySelectorAll("a:not(.dashboard-link)")) {
    const target = link.textContent;
    link.href = sheetPath(dashboard || (sheet === "review" && target === "ALL") ? "quotes" : sheet, target);
    selectLink(link, !dashboard && target === team);
  }
  registerNav.hidden = dashboard;
  for (const link of registerNav.children) {
    const key = link.dataset.sheet;
    link.hidden = key === "review" && team === "ALL";
    link.href = sheetPath(key, team);
    selectLink(link, key === sheet);
    byId(key + "-view").hidden = key !== panel;
  }
  window.dispatchEvent(new CustomEvent("sorchange", {detail: {sheet, team}}));
}

// Keep native links for bookmarks and new tabs. Normal clicks stay inside this ix document.
document.addEventListener("click", event => {
  const link = event.target.closest("#team-nav a, .sections a, a[data-sheet-link]");
  if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey ||
      event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (link.href === location.href) return;
  history.pushState(null, "", link.href);
  showSheet();
});
window.addEventListener("popstate", showSheet);
document.addEventListener("DOMContentLoaded", showSheet);

function searchKey(value) {
  const text = String(value ?? "").normalize("NFKC").toLowerCase().trim();
  return text.replace(/[\s#‐‑‒–—−-]+/g, "") || text;
}

function matchesText(term, values) {
  if (!term) return true;
  return values.some(value => {
    if (searchKey(value).includes(term)) return true;
    const date = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
    return date && [date[3] + "/" + date[2] + "/" + date[1],
      Number(date[3]) + "/" + Number(date[2]) + "/" + date[1]].some(d => d.includes(term));
  });
}

function findInRegister(event) {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented ||
      event.key.toLowerCase() !== "f" || document.querySelector("dialog[open]")) return;
  const input = document.querySelector(".sheet:not([hidden]) [data-find]");
  if (!input || !input.getClientRects().length) return;
  if (window !== window.top && (!window.frameElement || !window.frameElement.getClientRects().length)) return;
  event.preventDefault();
  input.focus({preventScroll: true});
  input.select();
  input.scrollIntoView({block: "center"});
}
document.addEventListener("keydown", findInRegister);
// ix displays SOR in a same-origin iframe. A shortcut may arrive before the first click inside it.
if (window.frameElement?.id === "ix-sor-panel") {
  const parentDocument = window.parent.document;
  const bind = () => parentDocument.addEventListener("keydown", findInRegister);
  bind();
  window.addEventListener("pageshow", bind);
  window.addEventListener("pagehide", () => parentDocument.removeEventListener("keydown", findInRegister));
}

async function api(path, options) {
  const response = await fetch("/sor" + path, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "Unable to load records.");
    error.review = result.review;
    throw error;
  }
  return result;
}
