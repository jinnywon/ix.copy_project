import { calculate, frequencies, money } from "./pricing.js";

const rows = byId("calc-rows");
const copy = byId("calc-copy");
const words = byId("calc-words");
const status = byId("calc-status");
const drafts = new Map();
let activeTeam;

function readRows() {
  return [...rows.children].map(row =>
    Object.fromEntries([...row.elements].filter(el => el.name).map(el => [el.name, el.value])));
}

function update() {
  const items = readRows();
  const result = calculate(items);
  drafts.set(activeTeam, items);
  byId("calc-add").disabled = items.length >= 50;
  [...rows.children].forEach((row, i) => {
    const line = result.lines[i];
    row.querySelector("legend").textContent = "Service " + (i + 1);
    const remove = row.querySelector("button");
    remove.disabled = items.length === 1;
    remove.setAttribute("aria-label", "Remove service " + (i + 1));
    const output = row.querySelector("output");
    output.classList.toggle("invalid", !line && !!items[i].price);
    output.textContent = line ? money(line.monthly) + " monthly · " + money(line.yearly) +
      " yearly · " + money(line.inc) + " incl. GST" : items[i].price ?
      "Use 1–999 visits and a non-negative price with up to 8 digits and 2 decimal places." : "";
  });
  for (const [id, value] of [["month",result.monthly],["year",result.yearly],["tax",result.tax],["total",result.inc]]) {
    byId("calc-" + id).textContent = value === undefined ? "—" : money(value);
  }
  words.value = result.text || "";
  copy.disabled = !result.text;
  status.textContent = !result.text && items.length > 1 ? "Complete or remove unfinished services to see the total." : "";
}

function addRow(item = {frequency: "Weekly", visits: "52", service: "", price: ""}) {
  const row = byId("calc-item").content.firstElementChild.cloneNode(true);
  const {frequency, visits, service, price} = row.elements;
  for (const label of frequencies.keys()) frequency.add(new Option(label, label));
  frequency.value = item.frequency;
  visits.value = item.visits;
  visits.readOnly = frequency.value !== "Custom";
  service.value = item.service;
  price.value = item.price;
  frequency.addEventListener("input", () => {
    const count = frequencies.get(frequency.value);
    visits.readOnly = count !== null;
    if (count !== null) visits.value = count;
  });
  row.querySelector("button").addEventListener("click", () => {
    row.remove();
    update();
    byId("calc-add").focus();
  });
  rows.append(row);
  return row;
}

function openCalculator(team) {
  activeTeam = team;
  rows.replaceChildren();
  byId("calc-title").textContent = team + " · Quote helper";
  const saved = drafts.get(team);
  if (saved) saved.forEach(addRow);
  else addRow();
  update();
}

rows.addEventListener("input", update);
byId("calc-add").addEventListener("click", () => {
  const row = addRow();
  update();
  row.elements.service.focus();
});
byId("calc-reset").addEventListener("click", () => {
  if (readRows().some(item => item.price || item.service) && !confirm("Clear this team's calculation?")) return;
  drafts.delete(activeTeam);
  openCalculator(activeTeam);
  rows.firstElementChild.elements.price.focus();
});
copy.addEventListener("click", async () => {
  const text = words.value;
  try {
    await navigator.clipboard.writeText(text);
    if (words.value === text) status.textContent = "Copied.";
  } catch {
    if (words.value !== text) return;
    words.focus();
    words.select();
    status.textContent = "Text selected. Press Ctrl+C or ⌘C to copy.";
  }
});
window.addEventListener("sorchange", ({detail}) => {
  if (detail.sheet === "calculator") openCalculator(detail.team);
});
