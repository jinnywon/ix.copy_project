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

for (const team of teams) {
  const link = element("a", team, "team");
  link.href = "#" + team;
  byId("team-nav").append(link);
}

function markTeam() {
  for (const link of document.querySelectorAll(".sections a")) link.hash = teamView();
  for (const link of byId("team-nav").children) {
    if (link.textContent === teamView()) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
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
