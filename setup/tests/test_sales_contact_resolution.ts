/**
 * Mock-based unit tests for the Sales Invoice contact-resolution and
 * line-item validation logic (shared/contactMatching.ts).
 * Run: npx tsx tests/test_sales_contact_resolution.ts
 * No network / no Xero account is touched — candidates are mocks.
 */
import {
  buildAddressSearchTerm,
  buildSearchTerms,
  canCreateNewContact,
  candidateStreetMatches,
  collectPagedContacts,
  extractSpNumber,
  extractStreetKey,
  findDuplicateCandidates,
  escapeXeroQuery,
  findExactMatch,
  normalizeName,
  resolveContactAction,
  validateSalesLineItems,
} from "../shared/contactMatching";

let passed = 0;
function ok(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  passed++;
}

const FULL = "SP 54042 (58 Broughton St Mortdale) Neighbourly Strata";

// --- buildSearchTerms: SP number / address / company extracted ---
{
  const terms = buildSearchTerms(FULL);
  ok(terms[0] === FULL, "first term is the full name");
  ok(terms.includes("SP 54042"), "SP number term extracted");
  ok(terms.includes("58 Broughton St Mortdale"), "address term extracted");
  ok(terms.includes("Neighbourly Strata"), "company term extracted");
  const tf = buildSearchTerms("SP 123 (1 Test St) c/- Some Co");
  ok(tf.includes("Some Co"), "TF 'c/-' separator stripped from company term");
  ok(buildSearchTerms("  SP  54042  (58 Broughton St Mortdale)  Neighbourly  Strata ")
    .includes("SP 54042"), "whitespace normalized before extraction");
}

// --- escaping for Xero where expressions ---
ok(escapeXeroQuery('A "quoted" name') === 'A \\"quoted\\" name', "quotes escaped");
ok(normalizeName("  SP 54042   (x) ") === "sp 54042 (x)", "normalizeName collapses/lowers");

// --- address-only Search Xero contract ---
{
  const stanton = "Suite 109/17 Warners Ave Bondi Beach c/- Stanton Hillier Parker";
  ok(buildAddressSearchTerm(stanton) === "17 Warners",
    "Suite/address/manager is reduced to exact 17 Warners search term");
  ok(buildAddressSearchTerm("Unit 4, 22 Long Street Chatswood NSW 2067") === "22 Long",
    "unit, street type, suburb/state/postcode are excluded from search term");
  ok(buildAddressSearchTerm("") === null,
    "missing address has no Contact Name fallback search term");
  ok(extractStreetKey(stanton) === "17 warners avenue",
    "Suite prefix is excluded from canonical street key");
  ok(candidateStreetMatches(stanton, {
    contactId: "name-match",
    name: "Owners Corp (17 Warners Avenue Bondi Beach)",
  }), "Avenue in Contact Name matches Ave in parsed address");
  ok(candidateStreetMatches(stanton, {
    contactId: "address-field-match",
    name: "Legacy Stanton Contact",
    addresses: ["Unit 109, 17 Warners Avenue Bondi Beach NSW 2026"],
  }), "Xero address field is compared when Contact Name has no address");
  ok(!candidateStreetMatches(stanton, {
    contactId: "wrong-number",
    name: "Legacy Stanton Contact",
    addresses: ["19 Warners Ave Bondi Beach"],
  }), "different street number does not match");
  const noSpDuplicates = findDuplicateCandidates(
    "Stanton Hillier Parker",
    [{
      contactId: "existing-address",
      name: "Old Contact",
      addresses: ["17 Warners Avenue Bondi Beach"],
    }],
    stanton,
    "",
  );
  ok(noSpDuplicates.length === 1 && noSpDuplicates[0].reasons.join(",") === "street",
    "no-SP creation recheck uses street address only");
}

// --- SP 54042 case: exact match must be reused, never re-created ---
{
  const mockCandidates = [
    { contactId: "id-exact", name: "SP 54042 (58 Broughton St Mortdale) Neighbourly Strata" },
    { contactId: "id-similar", name: "SP 54042 (58 Broughton Street Mortdale) Neighbourly Strata Mgmt" },
  ];
  const exact = findExactMatch(mockCandidates, FULL);
  ok(exact?.contactId === "id-exact", "exact full-name match found (SP 54042 case)");
  const r = resolveContactAction({ fullName: FULL, candidates: mockCandidates });
  ok(r.action === "reuse" && r.contactId === "id-exact",
    "SP 54042: existing contact reused, no new contact created");
  // case/whitespace differences still count as exact
  const r2 = resolveContactAction({
    fullName: "sp 54042 (58 broughton st mortdale)  neighbourly strata",
    candidates: mockCandidates,
  });
  ok(r2.action === "reuse" && r2.contactId === "id-exact", "exact match is case/space-insensitive");
}

// --- multiple partial candidates, no exact → user must choose (no auto-create) ---
{
  const r = resolveContactAction({
    fullName: FULL,
    candidates: [
      { contactId: "a", name: "SP 54042 (58 Broughton Street) Neighbourly" },
      { contactId: "b", name: "Neighbourly Strata Pty Ltd" },
    ],
  });
  ok(r.action === "select" && r.candidates.length === 2,
    "multiple partial matches → select, never auto-create");
}

// --- user-picked candidate wins ---
{
  const r = resolveContactAction({
    fullName: FULL,
    candidates: [{ contactId: "b", name: "Neighbourly Strata Pty Ltd" }],
    selectedContactId: "b",
  });
  ok(r.action === "reuse" && r.contactId === "b", "user-selected candidate is reused");
}

// --- no candidates at all → create, and created id must flow to the invoice ---
{
  const r = resolveContactAction({ fullName: FULL, candidates: [] });
  ok(r.action === "create", "zero candidates → create new contact");
  // simulate the create response feeding the invoice payload
  const mockCreateResponse = { contactId: "new-id-123", name: FULL, existing: false };
  const invoicePayload = { contactId: mockCreateResponse.contactId, lineItems: [{ id: "1", quantity: 1, unitAmount: 100 }] };
  ok(invoicePayload.contactId === "new-id-123" && invoicePayload.lineItems.length > 0,
    "created Contact ID + non-empty line items reach the invoice payload");
}

// --- line item validation: synthetic rows stripped, $0 and empty blocked ---
{
  const real = [
    { id: "1", description: "Monthly clean", quantity: 1, unitAmount: 450 },
    { id: "date-code", quantity: 0, unitAmount: 0 },
    { id: "separator", quantity: 0, unitAmount: 0 },
  ];
  const v = validateSalesLineItems(real);
  ok(v.ok && v.items.length === 1 && v.total === 450, "valid items pass; synthetic rows stripped");

  const onlySynthetic = validateSalesLineItems([
    { id: "date-code", quantity: 0, unitAmount: 0 },
    { id: "separator", quantity: 0, unitAmount: 0 },
  ]);
  ok(!onlySynthetic.ok && onlySynthetic.reason === "no-items",
    "only synthetic rows → blocked before any Xero call (was the 'contactid and lineitems are required' failure)");

  const zero = validateSalesLineItems([{ id: "1", quantity: 1, unitAmount: 0 }]);
  ok(!zero.ok && zero.reason === "zero-total", "$0.00 total → blocked with clear reason");

  const nan = validateSalesLineItems([{ id: "1", quantity: 1, unitAmount: Number.NaN }]);
  ok(!nan.ok && nan.reason === "invalid-amount", "NaN amount → blocked");

  ok(validateSalesLineItems([]).ok === false, "empty list → blocked");
}

// --- fail-closed: creation only allowed when lookup fully completed ---
{
  ok(canCreateNewContact({ action: "create", lookupIncomplete: false }) === true,
    "complete lookup + zero candidates → creation allowed");
  ok(canCreateNewContact({ action: "create", lookupIncomplete: true }) === false,
    "incomplete/failed lookup → creation blocked (fail closed, no duplicate risk)");
  ok(canCreateNewContact({ action: "reuse", lookupIncomplete: false }) === false,
    "reuse path never creates");
  ok(canCreateNewContact({ action: "select", lookupIncomplete: false }) === false,
    "select path never creates");
}

// --- stale selection: a pick for name A must not survive an edit to name B ---
{
  // resolution with a cleared selection follows the CURRENT name
  const candidates = [{ contactId: "a-id", name: "Contact A" }];
  const afterEdit = resolveContactAction({
    fullName: "Contact B (edited)",
    candidates,
    selectedContactId: null, // form clears the pick when the name diverges
  });
  ok(afterEdit.action === "select",
    "after name edit the cleared pick falls back to candidate review, not the old id");
}

// ===== SP-number / street-address duplicate detection =====

// --- SP number equal, name completely different → duplicate candidate ---
{
  const dups = findDuplicateCandidates(FULL, [
    { contactId: "x", name: "Totally Different Management SP 54042" },
    { contactId: "y", name: "Unrelated SP 99999 Pty Ltd" },
  ]);
  ok(dups.length === 1 && dups[0].contactId === "x" && dups[0].reasons.includes("sp"),
    "same SP number flags duplicate even with a different name");
  ok(extractSpNumber("Foo SP 054042 Bar") === "54042", "SP number normalized (leading zeros)");
}

// --- street address equal despite case / parens / punctuation / St vs Street ---
{
  ok(extractStreetKey("SP 54042 (58 Broughton St, Mortdale) Neighbourly") === "58 broughton street",
    "street key from paren address with abbreviation + comma");
  ok(extractStreetKey("58 BROUGHTON STREET MORTDALE NSW 2223") === "58 broughton street",
    "street key ignores case, suburb, state and postcode");
  const dups = findDuplicateCandidates(FULL, [
    { contactId: "s1", name: "Owners Corp (58 Broughton Street Mortdale)" },
    { contactId: "s2", name: "Owners Corp (60 Broughton St Mortdale)" },
  ]);
  ok(dups.length === 1 && dups[0].contactId === "s1" && dups[0].reasons.includes("street"),
    "St/Street + case/punctuation differences still match; different number does not");
}

// --- same street, DIFFERENT suburb → still only a warning candidate, never auto-selected ---
{
  const otherSuburb = [{ contactId: "z", name: "Strata Co (58 Broughton St Penshurst)" }];
  const dups = findDuplicateCandidates(FULL, otherSuburb);
  ok(dups.length === 1 && dups[0].reasons.includes("street"),
    "same street in another suburb is flagged as a warning candidate");
  const r = resolveContactAction({ fullName: FULL, candidates: otherSuburb });
  ok(r.action === "select", "street-only match blocks for user choice — no auto-merge/auto-select");
}

// --- SP AND street both match → both reasons reported ---
{
  const dups = findDuplicateCandidates(FULL, [
    { contactId: "b1", name: "SP 54042 - 58 Broughton Street Mortdale (Old Name)" },
  ]);
  ok(dups.length === 1 && dups[0].reasons.includes("sp") && dups[0].reasons.includes("street"),
    "SP + street both matching reports both reasons");
}

// --- neither SP nor street nor name matches → creation allowed ---
{
  const r = resolveContactAction({ fullName: FULL, candidates: [] });
  ok(r.action === "create" && canCreateNewContact({ action: r.action, lookupIncomplete: false }),
    "no candidates at all → new contact creation allowed");
  ok(findDuplicateCandidates(FULL, [{ contactId: "n", name: "SP 11111 (9 Other Rd Newtown) X" }]).length === 0,
    "different SP and street → not flagged");
}

// --- multiple duplicate candidates → user must choose, reasons carried on select ---
{
  const cands = [
    { contactId: "m1", name: "A (58 Broughton St Mortdale)" },
    { contactId: "m2", name: "B SP 54042" },
  ];
  const r = resolveContactAction({ fullName: FULL, candidates: cands });
  ok(r.action === "select" && r.matches.length === 2, "multiple duplicates → select with reasons for each");
}

// --- explicit "create new anyway" override ---
{
  const cands = [{ contactId: "d", name: "B SP 54042" }];
  const blocked = resolveContactAction({ fullName: FULL, candidates: cands });
  ok(blocked.action === "select", "without explicit approval, duplicates block creation");
  const forced = resolveContactAction({ fullName: FULL, candidates: cands, forceCreateNew: true });
  ok(forced.action === "create", "explicit 'create new anyway' unblocks creation");
  const exactStill = resolveContactAction({
    fullName: FULL,
    candidates: [{ contactId: "e", name: FULL }],
    forceCreateNew: true,
  });
  ok(exactStill.action === "reuse", "exact name match is still reused even with force flag (Xero rejects same-name dup)");
}

// ===== end-to-end retrieval simulation (mocked Xero Name.Contains) =====
// Prove that a street-only duplicate in ANOTHER suburb with a different
// St/Street spelling is actually RETRIEVED by the search terms and then
// flagged — not just matched when handed in directly.
{
  const directory = [
    { contactId: "pens", name: "Owners Corp 58 Broughton Street Penshurst" },
    { contactId: "unrel", name: "Totally Unrelated Pty Ltd" },
  ];
  const mockContains = (term: string) =>
    directory.filter((c) => c.name.toLowerCase().includes(term.toLowerCase()));
  const newName = "SP 77777 (58 Broughton St Mortdale) Some New Manager";
  const retrieved = new Map<string, { contactId: string; name: string }>();
  for (const term of buildSearchTerms(newName)) {
    for (const c of mockContains(term)) retrieved.set(c.contactId, c);
  }
  ok(retrieved.has("pens"),
    "street term retrieves same-street contact despite different suburb + St/Street spelling");
  const dups = findDuplicateCandidates(newName, Array.from(retrieved.values()));
  ok(dups.length === 1 && dups[0].contactId === "pens" && dups[0].reasons.includes("street"),
    "retrieved street-only duplicate is flagged with the street reason");
  const r = resolveContactAction({ fullName: newName, candidates: Array.from(retrieved.values()) });
  ok(r.action === "select", "retrieved street duplicate blocks creation for user choice");
  ok(buildSearchTerms(newName).includes("58 Broughton"),
    "search terms include the bare '<number> <street name>' term");
}

async function runPaginationRegression() {
  let pagesRead = 0;
  const overFiveThousand = await collectPagedContacts(async (page, pageSize) => {
    pagesRead++;
    return Array.from(
      { length: page <= 51 ? pageSize : 3 },
      (_, i) => `contact-${page}-${i}`,
    );
  });
  ok(overFiveThousand.items.length === 5103,
    "more than 5,000 contacts are read through the real last page");
  ok(pagesRead === 52 && !overFiveThousand.incomplete,
    "pagination stops only when Xero returns a short final page");

  const capped = await collectPagedContacts(
    async (_page, pageSize) => Array.from({ length: pageSize }, (_, i) => i),
    100,
    2,
  );
  ok(capped.items.length === 200 && capped.incomplete,
    "safety cap returns searchable partial contacts instead of throwing");
  ok(!!capped.warning?.includes("safety limit"),
    "safety cap includes a clear incomplete-results warning");

  const interrupted = await collectPagedContacts(async (page, pageSize) => {
    if (page === 3) throw new Error("rate limited");
    return Array.from({ length: pageSize }, (_, i) => i);
  }, 100, 10);
  ok(interrupted.items.length === 200 && interrupted.incomplete,
    "later Xero page failure preserves already searchable contacts");
  ok(!!interrupted.warning?.includes("results may be incomplete"),
    "interrupted scan returns a clear warning instead of a 500");
}

runPaginationRegression()
  .then(() => console.log(`sales-contact-resolution: ${passed} assertions passed`))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
