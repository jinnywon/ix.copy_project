// Rec Auto OK (owner, 10 Nov 2026): Xero's suggestion box often hides the invoice number (invoices with a Reference such as
// "S2 October 2026" — SP 32913 'INVINV-185552 OCORP SP32913' $689.03 showed "SP 32913 (61-63 Virginia St Harris Park)
// Ace Body Corporate", no number). The bank text names INV-185552; is it the suggested invoice? Yes only when INV-185552
// is open, for the contact shown, dated the suggestion's date, owing the bank amount, and is that contact's only open
// invoice with that date and amount. Pure (unit tested); the route reads Xero.

export interface InvLite { num: string; type: string; status: string; date: string; owing: number; contact: string }
export interface SuggestionQ { a: number; d: string; name: string } // bank cents, suggestion date YYYY-MM-DD, suggestion text

/** Letters and digits only, lower case. */
export const nz = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Does the suggestion text name this contact? (its first 16 letters/digits — "sp3291361 63virg…") */
export function nameMatches(contact: string, shown: string): boolean {
  const c = nz(contact).slice(0, 16);
  return c.length >= 6 && nz(shown).includes(c);
}

export function checkSuggestion(inv: InvLite | null, open: InvLite[], q: SuggestionQ): { match: boolean; why: string } {
  if (!inv) return { match: false, why: "invoice not in Xero" };
  if (inv.type !== "ACCREC") return { match: false, why: "not a sales invoice" };
  if (inv.status !== "AUTHORISED") return { match: false, why: `${inv.num} is ${inv.status.toLowerCase()}` };
  if (inv.owing !== q.a) return { match: false, why: `${inv.num} owes $${(inv.owing / 100).toFixed(2)}` };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.d) || inv.date !== q.d) return { match: false, why: `${inv.num} is dated ${inv.date}, suggestion ${q.d || "?"}` };
  if (!nameMatches(inv.contact, q.name)) return { match: false, why: `${inv.num} is for ${inv.contact.slice(0, 40)}` };
  const same = open.filter((o) => o.type === "ACCREC" && o.status === "AUTHORISED" && o.owing === q.a && o.date === q.d);
  if (same.length !== 1) return { match: false, why: `${same.length} open invoices of this contact on ${q.d} for this amount` };
  return { match: true, why: `${inv.num} = suggestion` };
}
