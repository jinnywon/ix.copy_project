// Setup: the invoice email for a new contact (owner, 12 Nov 2026). When the quote has no "Accounts:" line, the email
// the strata company's other Xero contacts use most (e.g. invoices@jamesons.com.au for every "c/- Jamesons Strata").
// Pure (tests/test_accounts_email.ts).

const OWN = /timelesscommercial|sorservices|teamforce|timelesscleaning/i;

/** The most used email among these contacts; ties go to an accounts / invoices address. "" when none. */
export function mostUsedEmail(contacts: { emailAddress?: string | null }[]): string {
  const n = new Map<string, number>();
  for (const c of contacts) {
    const e = (c.emailAddress ?? "").trim().toLowerCase();
    if (!e || !e.includes("@") || OWN.test(e)) continue;
    n.set(e, (n.get(e) ?? 0) + 1);
  }
  const acct = (e: string) => (/^(accounts?|invoices?|ap|payables?|billing)[@._-]/.test(e) ? 1 : 0);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || acct(b[0]) - acct(a[0]) || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
}

/** What to look the company up by in Xero contact names: "c/- Jamesons Strata" → "Jamesons Strata". */
export function companySearchTerm(company: string): string {
  return company.replace(/^\s*c\s*[/\\-]+\s*-?\s*/i, "").replace(/["\\]/g, "").replace(/\s+/g, " ").trim();
}
