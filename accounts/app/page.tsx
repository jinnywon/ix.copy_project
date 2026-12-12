"use client";

import { useEffect, useState } from "react";
import { AgedTab } from "./ui/AgedTab";
import { ContactsTab } from "./ui/ContactsTab";
import { InvoiceDetail } from "./ui/InvoiceDetail";
import { InvoicesTab } from "./ui/InvoicesTab";
import { PnlTab } from "./ui/PnlTab";
import { SitesTab } from "./ui/SitesTab";
import { SalesTab } from "./ui/SalesTab";
import { RepeatingTab } from "./ui/RepeatingTab";
import { PayrollTab } from "./ui/PayrollTab";
import { ActionsTab, type ActionPreset } from "./ui/ActionsTab";
import { OneOffTab } from "./ui/OneOffTab";
import { AskBar } from "./ui/AskBar";
import type { RenameProposal } from "@/lib/assistant";
import type { ContactRef } from "./ui/shared";
import { BASE_PATH } from "@/lib/base";
import { TopBar, type Me } from "./ui/TopBar";

interface Org { code: string; name: string; configured: boolean; readOnly?: boolean }

/** Tabs a read-only card (e.g. Timeless Clean, lib/orgs.ts READ_ONLY_ORGS) shows — owner, 29 Sep 2026. */
const READ_ONLY_TABS = new Set(["repeating", "contacts", "oneoff"]);

// Locked tabs are hidden from everyone else; their API routes also refuse them (lib/guard.ts).
//   lock "accounts" (🔒) = Accounts staff · lock "sales" (blue lock) = the Monthly sales list (lib/identity.ts)
const TABS = [
  { key: "invoices", label: "Unpaid invoices", lock: null },
  { key: "aged", label: "Aged by contact", lock: null },
  { key: "contacts", label: "Contacts", lock: null },
  { key: "repeating", label: "Repeating", lock: null },
  { key: "pnl", label: "Profit & Loss", lock: null },
  { key: "sites", label: "Monthly sites", lock: null }, // all staff (owner, 7 Oct 2026)
  { key: "sales", label: "Monthly sales", lock: "sales" },
  { key: "payroll", label: "🔒 Payroll", lock: "accounts" },
  { key: "actions", label: "Bulk actions", lock: null }, // open to all staff (owner, 29 Sep 2026)
  // Timeless Clean card only: one-off draft invoices (claire, miae, jenny.j, brian — lib/identity.ts)
  { key: "oneoff", label: "🔒 Bulk actions", lock: "oneoff" },
] as const;

/** Blue padlock for the Monthly sales tab (an emoji can't be recoloured). */
function BlueLock() {
  return (
    <svg className="blue-lock" width="13" height="15" viewBox="0 0 13 15" aria-label="Restricted" role="img">
      <path d="M3.5 6.5V4.5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="1" y="6.5" width="11" height="8" rx="1.8" fill="currentColor" />
    </svg>
  );
}
type Tab = (typeof TABS)[number]["key"];

export default function Home() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [org, setOrg] = useState("");
  const [tab, setTab] = useState<Tab>("invoices");
  const [contact, setContact] = useState<ContactRef | null>(null);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [preset, setPreset] = useState<ActionPreset | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${BASE_PATH}/api/orgs`).then((r) => r.json()).then((j) => setOrgs(j.orgs ?? []));
    fetch(`${BASE_PATH}/api/me`).then((r) => (r.ok ? r.json() : null)).then(setMe);
    // Result of "Connect Xero organisation" (?xero=connected: … | error: …) — show it once, then clean the URL.
    const result = new URLSearchParams(window.location.search).get("xero");
    if (result) {
      setNotice(result);
      if (result.startsWith("connected")) setTab("repeating");
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const readOnly = !!orgs.find((o) => o.code === org)?.readOnly;
  const tabs = TABS.filter((t) =>
    t.lock === null ||
    (t.lock === "accounts" ? me?.isAccounts : t.lock === "sales" ? me?.canSeeSales : me?.canOneOff && readOnly),
  ).filter((t) => !readOnly || READ_ONLY_TABS.has(t.key));

  // A tab renders only if this card offers it (read-only cards show Repeating and Contacts only).
  const show = (key: string) => tab === key && tabs.some((t) => t.key === key);

  const pickOrg = (code: string) => {
    setOrg(code);
    if (orgs.find((o) => o.code === code)?.readOnly && !READ_ONLY_TABS.has(tab)) setTab("repeating");
    setContact(null);
    setInvoiceId(null);
  };

  const reviewProposal = (p: RenameProposal) => {
    if (p.org !== org) pickOrg(p.org);
    setPreset({ scope: p.scope, rule: p.rule, nonce: Date.now() });
    setTab("actions");
  };

  const openContact = (c: ContactRef) => {
    setContact(c);
    setTab("contacts");
  };

  return (
    <main className="wrap">
      <TopBar me={me} active="accounts" />

      {notice && (
        <div className={notice.startsWith("connected") ? "okbox" : "error"}>
          {notice.startsWith("connected")
            ? `Xero ${notice.replace(/^connected:\s*/, "connected: ")} — pick any organisation and open the Repeating tab.`
            : `Could not connect Xero organisation — ${notice.replace(/^error:\s*/, "")}`}
          <button className="btn" style={{ marginLeft: 12 }} onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      <div className="orgs">
        {orgs.map((o) => (
          <button
            key={o.code}
            className={`org ${org === o.code ? "active" : ""}`}
            disabled={!o.configured}
            title={o.configured ? o.name : o.readOnly ? "Not connected — Repeating tab → + Connect Xero organisation" : "Xero keys not configured"}
            onClick={() => pickOrg(o.code)}
          >
            <strong>{o.code}</strong>
            <small>{o.configured ? o.name : o.readOnly ? `${o.name} — not connected` : "Not configured"}</small>
          </button>
        ))}
      </div>

      {!org ? (
        <p className="muted">Pick an organisation.</p>
      ) : (
        <>
          {!readOnly && <AskBar key={`ask-${org}`} org={org} isAccounts={!!me?.isAccounts} onReviewProposal={reviewProposal} />}
          <nav className="tabs">
            {tabs.map((t) => (
              <button key={t.key} className={tab === t.key ? "on" : ""} onClick={() => setTab(t.key)}>
                {t.lock === "sales" && <BlueLock />}
                {t.label}
              </button>
            ))}
          </nav>
          {/* Keys reset each tab's filters and the Ask AI chat when switching organisation.
              They must differ between siblings — a shared key={org} left stale Ask AI boxes on screen. */}
          <section className="panel" key={`panel-${org}`}>
            {show("invoices") && <InvoicesTab org={org} onOpenInvoice={setInvoiceId} />}
            {show("aged") && <AgedTab org={org} onOpenContact={openContact} />}
            {show("contacts") && (
              <ContactsTab org={org} selected={contact} onSelect={setContact} onOpenInvoice={setInvoiceId} />
            )}
            {show("sales") && me?.canSeeSales && <SalesTab />}
            {show("repeating") && <RepeatingTab org={org} isAccounts={!!me?.isAccounts} />}
            {show("pnl") && <PnlTab org={org} />}
            {show("sites") && <SitesTab />}
            {show("payroll") && me?.isAccounts && <PayrollTab org={org} />}
            {show("actions") && <ActionsTab org={org} preset={preset} />}
            {show("oneoff") && me?.canOneOff && <OneOffTab />}
          </section>
        </>
      )}

      {org && invoiceId && <InvoiceDetail org={org} id={invoiceId} onClose={() => setInvoiceId(null)} />}
    </main>
  );
}
