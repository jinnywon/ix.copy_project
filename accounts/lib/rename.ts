// Bulk contact rename: pure planning logic (no network, unit tested).
// The server always recomputes the plan from the rule before writing, so the browser
// can only choose WHICH planned rows to apply — never send arbitrary new names.

export type MatchMode = "startsWith" | "contains" | "endsWith";

export interface RenameRule {
  match: MatchMode;
  find: string; // text to look for (case-insensitive)
  replace: string; // "" = remove
}

export interface NamedContact {
  id: string;
  name: string;
}

export type PlanStatus = "ok" | "conflict" | "duplicate" | "empty";

export interface PlanItem {
  contactId: string;
  before: string;
  after: string;
  status: PlanStatus;
  note: string;
}

export const MAX_FIND = 100;

export function validateRule(input: unknown): { error: string } | { rule: RenameRule } {
  const r = (input ?? {}) as Partial<RenameRule>;
  if (r.match !== "startsWith" && r.match !== "contains" && r.match !== "endsWith")
    return { error: "match must be startsWith, contains or endsWith" };
  if (typeof r.find !== "string" || r.find.length === 0 || r.find.length > MAX_FIND)
    return { error: `Find text is required (1–${MAX_FIND} characters)` };
  if (typeof r.replace !== "string" || r.replace.length > 200) return { error: "replace must be text (max 200)" };
  return { rule: { match: r.match, find: r.find, replace: r.replace } };
}

const tidy = (s: string) => s.replace(/\s{2,}/g, " ").trim();

/** New name, or null when the rule doesn't match this name. */
export function applyRule(name: string, rule: RenameRule): string | null {
  const lower = name.toLowerCase();
  const find = rule.find.toLowerCase();
  let out: string;
  if (rule.match === "startsWith") {
    // Leading spaces don't count: "  - Foo" starts with "- ".
    const lead = name.length - name.trimStart().length;
    if (!lower.slice(lead).startsWith(find)) return null;
    out = rule.replace + name.slice(lead + find.length);
  } else if (rule.match === "endsWith") {
    const trimmed = name.trimEnd();
    if (!trimmed.toLowerCase().endsWith(find)) return null;
    out = trimmed.slice(0, trimmed.length - find.length) + rule.replace;
  } else {
    if (!lower.includes(find)) return null;
    let i = 0;
    out = "";
    for (let at = lower.indexOf(find); at !== -1; at = lower.indexOf(find, i)) {
      out += name.slice(i, at) + rule.replace;
      i = at + find.length;
    }
    out += name.slice(i);
  }
  out = tidy(out);
  return out === name ? null : out;
}

/**
 * Build the rename plan.
 * @param candidates contacts the rule may touch (e.g. only those on repeating invoices)
 * @param allContacts every contact in the org (incl. archived) — used to detect name clashes
 */
export function buildPlan(candidates: NamedContact[], allContacts: NamedContact[], rule: RenameRule): PlanItem[] {
  const owner = new Map<string, string>(); // lower-case name -> contactId
  for (const c of allContacts) owner.set(c.name.trim().toLowerCase(), c.id);

  const items: PlanItem[] = [];
  for (const c of candidates) {
    const after = applyRule(c.name, rule);
    if (after === null) continue;
    items.push({ contactId: c.id, before: c.name, after, status: "ok", note: "" });
  }

  const afterCount = new Map<string, number>();
  for (const it of items) afterCount.set(it.after.toLowerCase(), (afterCount.get(it.after.toLowerCase()) ?? 0) + 1);

  for (const it of items) {
    const key = it.after.toLowerCase();
    const existing = owner.get(key);
    if (!it.after) {
      it.status = "empty";
      it.note = "New name would be empty";
    } else if (existing && existing !== it.contactId) {
      it.status = "conflict";
      it.note = "A contact with this name already exists";
    } else if ((afterCount.get(key) ?? 0) > 1) {
      it.status = "duplicate";
      it.note = "Would duplicate another renamed contact";
    }
  }

  items.sort((a, b) => a.before.localeCompare(b.before));
  return items;
}
