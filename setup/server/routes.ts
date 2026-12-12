import { companySearchTerm, mostUsedEmail } from "./accounts-email";
import { teamReferenceCode } from "../shared/xeroSetupRules";
import type { Express, Request, Response, NextFunction } from "express";
import { type Server } from "http";
import { storage } from "./storage";
import { getXeroClient, getValidTokenForMode, setXeroTokenSet, buildXeroConsentUrl, exchangeCodeForToken, getXeroTenants, decodeJwtPayload, APP_MODE } from "./xero-client";
import { parseQuoteDocument, parseQuoteText } from "./file-parser";
import multer from "multer";
import { XeroClient } from "xero-node";
// session and MemoryStore are no longer used here — moved to server/auth.ts
import * as XLSX from "xlsx";
import crypto from "crypto";

function extractXeroError(error: any): string {
  const statusCode = error?.response?.statusCode || error?.statusCode;
  if (statusCode === 403 || statusCode === 401) {
    return "The Xero sign-in has expired. Refresh the page and connect Xero again.";
  }
  return (
    error?.response?.body?.Elements?.[0]?.ValidationErrors?.[0]?.Message
    || error?.body?.Elements?.[0]?.ValidationErrors?.[0]?.Message
    || error?.response?.body?.Detail
    || error?.body?.Detail
    || error?.message
    || "Something went wrong."
  );
}

import {
  buildAddressSearchTerm,
  candidateStreetMatches,
  escapeXeroQuery,
  extractSpNumber,
  extractStreetKey,
  findDuplicateCandidates,
  type ContactCandidate,
} from "@shared/contactMatching";
import { buildXeroContactPayload } from "./xero-contact-payload";
import { registerSuvRoutes } from "./suv";
import { registerHomeRoutes } from "./home";

const ALLOWED_TENANTS: Record<string, string[]> = {
  SOR: ["sor services"],
  TF: ["teamforce sydney", "teamforce"],
  TCCS: ["timeless commercial clean"],
  TPM: ["timeless property maintenance"],
};

// All available modes shown in the switcher
const AVAILABLE_MODES = [
  { id: "SOR",  title: "SOR",  fullTitle: "SOR Services",                   color: "blue" },
  { id: "TCCS", title: "TCCS", fullTitle: "Timeless Commercial Clean Sydney", color: "green" },
  { id: "TPM",  title: "TPM",  fullTitle: "Timeless Property Maintenance",    color: "purple" },
  { id: "TF",   title: "TF",   fullTitle: "TeamForce Sydney",                 color: "orange" },
];

// Single-mode deployments (APP_MODE=TCCS or TPM) only show that mode
function getDisplayModes() {
  const single = AVAILABLE_MODES.find(m => m.id === APP_MODE);
  return single ? [single] : AVAILABLE_MODES;
}

function isTenantAllowedForMode(tenantName: string, mode: string): boolean {
  const allowed = ALLOWED_TENANTS[mode] || [];
  const lower = tenantName.toLowerCase();
  return allowed.some(t => lower.includes(t));
}

const ALLOWED_MIMETYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/vnd.ms-outlook",
  "message/rfc822",
  "text/plain",
  "application/octet-stream",
];

const ALLOWED_EXTENSIONS = [".pdf", ".docx", ".doc", ".msg", ".eml", ".txt"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = "." + file.originalname.split(".").pop()?.toLowerCase();
    if (file.mimetype === "application/octet-stream") {
      if (ALLOWED_EXTENSIONS.includes(ext)) {
        cb(null, true);
      } else {
        cb(new Error("Supported formats: PDF, Word, Outlook (.msg), Email (.eml), Text (.txt)"));
      }
    } else if (ALLOWED_MIMETYPES.includes(file.mimetype) || ALLOWED_EXTENSIONS.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Supported formats: PDF, Word, Outlook (.msg), Email (.eml), Text (.txt)"));
    }
  },
});

// Middleware to require Xero auth (mode-aware)
async function requireXeroAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const mode = ((req.headers["x-app-mode"] as string) || AVAILABLE_MODES[0].id).toUpperCase();
    const token = await getValidTokenForMode(mode);
    if (!token) {
      return res.status(401).json({ error: "Not connected to Xero" });
    }
    setXeroTokenSet(token);
    (req as any).xeroToken = token;
    (req as any).appMode = mode;
    next();
  } catch (error) {
    return res.status(401).json({ error: "Xero authentication failed" });
  }
}

// ── OAuth nonce helpers ──────────────────────────────────────────────────────
/** Pending nonce TTL: 10 minutes. A flow not completed within this window is rejected. */
const NONCE_TTL_MS = 10 * 60 * 1000;

/**
 * Timing-safe string comparison. Returns false immediately if lengths differ
 * (length is not secret for fixed-length hex nonces). Uses crypto.timingSafeEqual
 * to prevent timing oracle attacks on the nonce bytes.
 */
function timingSafeStringEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  // ============ XERO AUTH ROUTES ============

  app.get("/api/app-config", (_req, res) => {
    const modes = getDisplayModes();
    res.json({
      modes,
      defaultMode: modes[0]?.id || "TCCS",
      mode: modes[0]?.id || "TCCS",
      title: modes[0]?.title || "Xero Auto-Connect",
    });
  });

  // Connect to Xero (initiate OAuth) — ?mode=TCCS or TPM
  // Generates a one-time nonce stored in the browser session and embedded in the HMAC state.
  // The OAuth callback verifies the nonce to bind the token to the browser that initiated.
  app.get("/api/xero/connect", async (req, res) => {
    try {
      const mode = ((req.query.mode as string) || AVAILABLE_MODES[0].id).toUpperCase();
      const host = req.get("host") || undefined;
      // Generate a one-time nonce and store in session BEFORE building the URL.
      const nonce = crypto.randomBytes(16).toString("hex");
      const sess = req.session as any;
      sess.pendingNonce = sess.pendingNonce || {};
      // Store nonce with creation timestamp for TTL enforcement in the callback.
      sess.pendingNonce[mode] = { nonce, createdAt: Date.now() };
      req.session.save((err) => {
        if (err) {
          console.error("[xero/connect] Session save failed:", err);
          res.status(500).json({ error: "Session save failed" });
          return;
        }
        const consentUrl = buildXeroConsentUrl(mode, host, nonce);
        res.json({ url: consentUrl });
      });
    } catch (error: any) {
      console.error("Failed to build consent URL:", error);
      res.status(500).json({ error: "Failed to initiate Xero connection" });
    }
  });

  // Xero OAuth callback
  app.get("/api/xero/callback", async (req, res) => {
    try {
      const code = req.query.code as string;
      const state = req.query.state as string;

      if (!code) {
        console.error("[xero] No code in callback:", req.query);
        return res.redirect("/setup?error=no_code");
      }

      const tokenData = await exchangeCodeForToken(code, state);
      const mode = tokenData.mode;
      const tenants = await getXeroTenants(tokenData.accessToken);

      const activeTenant = tenants.find(t => isTenantAllowedForMode(t.tenantName || "", mode)) || null;

      if (!activeTenant) {
        const names = tenants.map(t => t.tenantName).join(", ");
        const allowedKeywords = (ALLOWED_TENANTS[mode] || []).join(", ");
        console.error(`[xero] No allowed tenant for mode=${mode}. Available: ${names}. Expected keywords: ${allowedKeywords}`);
        return res.redirect(`/setup?error=wrong_tenant&mode=${mode}&expected=${encodeURIComponent(mode)}`);
      }

      let userEmail: string | null = null;
      if (tokenData.idToken) {
        try {
          const claims = decodeJwtPayload(tokenData.idToken);
          userEmail = claims.email || null;
        } catch (e) {
          console.warn("[xero] Failed to decode id_token:", e);
        }
      }

      // ── Nonce verification ────────────────────────────────────────────────
      // Nonce binds this OAuth flow to the exact browser session + mode that initiated it.
      // It is stored as { nonce, createdAt } in sess.pendingNonce[mode].
      // Rules: (1) must exist, (2) must not be expired (>10 min), (3) timing-safe match,
      //        (4) single-use — ALWAYS deleted regardless of outcome.
      const sess = req.session as any;
      const storedEntry = sess.pendingNonce?.[mode] as { nonce: string; createdAt: number } | undefined;
      const receivedNonce = tokenData.nonce;

      // Always consume the pending nonce first (single-use, regardless of success/failure).
      if (sess.pendingNonce) {
        delete sess.pendingNonce[mode];
      }

      if (!storedEntry) {
        console.error(`[xero] No pending nonce for mode=${mode}. Flow may have expired or already been used.`);
        req.session.save(() => {});
        return res.redirect("/setup?error=nonce_missing");
      }
      if (Date.now() - storedEntry.createdAt > NONCE_TTL_MS) {
        console.error(`[xero] Nonce expired for mode=${mode} (age=${Date.now() - storedEntry.createdAt}ms).`);
        req.session.save(() => {});
        return res.redirect("/setup?error=nonce_expired");
      }
      if (!receivedNonce || !timingSafeStringEqual(storedEntry.nonce, receivedNonce)) {
        console.error(`[xero] Nonce mismatch for mode=${mode}. Possible session hijack or CSRF attempt.`);
        req.session.save(() => {});
        return res.redirect("/setup?error=nonce_mismatch");
      }
      // ── End nonce verification ─────────────────────────────────────────────

      // 모드별 토큰 독립 저장 (다른 모드 토큰은 유지)
      await storage.upsertToken({
        xeroUserId: mode,
        xeroUserEmail: userEmail,
        accessToken: tokenData.accessToken,
        refreshToken: tokenData.refreshToken,
        tenantId: activeTenant.tenantId,
        tenantName: activeTenant.tenantName || null,
        expiresAt: tokenData.expiresAt,
      });

      // Grant scan authorization for this browser session.
      // Only stored after successful tenant validation + token save.
      sess.authorizedModes = sess.authorizedModes || [];
      if (!sess.authorizedModes.includes(mode)) {
        sess.authorizedModes.push(mode);
      }

      req.session.save((saveErr) => {
        if (saveErr) console.error("[xero] Session save failed after OAuth:", saveErr);
        res.redirect(`/setup?connected=true&mode=${mode}`);
      });
    } catch (error: any) {
      console.error("Xero callback error:", error);
      res.redirect("/setup?error=callback_failed");
    }
  });

  // Get Xero connection status for a specific mode (?mode=TCCS)
  app.get("/api/xero/status", async (req, res) => {
    try {
      const mode = ((req.query.mode as string) || AVAILABLE_MODES[0].id).toUpperCase();
      const token = await getValidTokenForMode(mode);
      if (!token) return res.json({ connected: false });
      res.json({
        connected: true,
        tenantName: token.tenantName,
        tenantId: token.tenantId,
        email: token.xeroUserEmail,
      });
    } catch (error) {
      res.json({ connected: false });
    }
  });

  // Get connection status for ALL modes at once
  app.get("/api/xero/all-status", async (_req, res) => {
    const result: Record<string, any> = {};
    for (const m of AVAILABLE_MODES) {
      try {
        const token = await getValidTokenForMode(m.id);
        result[m.id] = token
          ? { connected: true, tenantName: token.tenantName }
          : { connected: false };
        // 화면을 열 때 Contact 목록을 미리 받아 둔다 (읽기 전용). 견적서를 올리고 Search Xero 를 누를 때 기다리지 않게.
        if (token?.tenantId) prewarmContactDirectory(token);
      } catch {
        result[m.id] = { connected: false };
      }
    }
    res.json(result);
  });

  // Disconnect from Xero for a specific mode
  app.post("/api/xero/disconnect", async (req, res) => {
    try {
      const mode = ((req.body?.mode as string) || AVAILABLE_MODES[0].id).toUpperCase();
      await storage.deleteToken(mode);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Disconnect error:", error);
      res.status(500).json({ error: "Failed to disconnect" });
    }
  });

  // Get tenants
  app.get("/api/xero/tenants", requireXeroAuth, async (req, res) => {
    try {
      const token = (req as any).xeroToken;
      const tenants = await getXeroTenants(token.accessToken);
      res.json({ tenants });
    } catch (error: any) {
      console.error("Failed to get tenants:", error);
      res.status(500).json({ error: "Failed to get tenants" });
    }
  });

  // Switch tenant
  app.post("/api/xero/switch-tenant", requireXeroAuth, async (req, res) => {
    try {
      const { tenantId, tenantName } = req.body;
      const token = (req as any).xeroToken;

      await storage.updateToken(token.xeroUserId, {
        tenantId,
        tenantName,
      });

      res.json({ success: true, tenantId, tenantName });
    } catch (error: any) {
      console.error("Switch tenant error:", error);
      res.status(500).json({ error: "Failed to switch tenant" });
    }
  });

  // ============ CONTACT SEARCH ROUTE ============

  type ContactDirectory = {
    contacts: any[];
    incomplete: boolean;
    warning?: string;
  };
  const contactDirectoryCache = new Map<string, ContactDirectory & { expiresAt: number; loadedAt: number; fullLoadedAt: number }>();
  const contactDirectoryLoads = new Map<string, Promise<ContactDirectory>>();
  const CONTACT_CACHE_TTL_MS = 5 * 60 * 1000;
  const CONTACT_APPROVAL_TTL_MS = 10 * 60 * 1000;
  const CONTACT_DIRECTORY_SAFETY_PAGES = 1000;
  const CONTACT_PAGE_SIZE = 1000;                       // Xero 최대. 100개씩이면 SOR(9천+)에서 호출이 90번을 넘는다.
  const CONTACT_FULL_RELOAD_MS = 6 * 60 * 60 * 1000;    // 이 시간이 지나면 변경분 합치기 대신 전체를 다시 받는다.

  function issueContactApproval(tenantId: string, address: string): string {
    const street = extractStreetKey(address);
    const secret = process.env.SESSION_SECRET;
    if (!street || !secret) throw new Error("Contact approval cannot be issued");
    const payload = Buffer.from(JSON.stringify({
      tenantId,
      street,
      expiresAt: Date.now() + CONTACT_APPROVAL_TTL_MS,
    })).toString("base64url");
    const signature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
    return `${payload}.${signature}`;
  }

  function verifyContactApproval(token: string, tenantId: string, address: string): boolean {
    try {
      const secret = process.env.SESSION_SECRET;
      const street = extractStreetKey(address);
      const [payload, signature] = String(token || "").split(".");
      if (!secret || !street || !payload || !signature) return false;
      const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
      if (!timingSafeStringEqual(signature, expected)) return false;
      const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      return decoded.tenantId === tenantId
        && decoded.street === street
        && Number(decoded.expiresAt) >= Date.now();
    } catch {
      return false;
    }
  }

  function contactAddressStrings(contact: any): string[] {
    return (contact.addresses || [])
      .map((a: any) => [
        a.addressLine1, a.addressLine2, a.addressLine3, a.addressLine4,
        a.city, a.region, a.postalCode,
      ].filter(Boolean).join(" ").trim())
      .filter(Boolean);
  }

  function toContactCandidate(contact: any): ContactCandidate {
    return {
      contactId: contact.contactID,
      name: contact.name || "",
      email: contact.emailAddress || "",
      addresses: contactAddressStrings(contact),
    };
  }

  // 한 페이지(Xero 호출 1번). 429(분당 60회 제한)면 Retry-After 만큼 기다렸다 다시 한다.
  async function fetchContactPage(
    xero: ReturnType<typeof getXeroClient>,
    tenantId: string,
    page: number,
    modifiedSince?: Date,
  ): Promise<{ contacts: any[]; pagination?: any }> {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await xero.accountingApi.getContacts(
          tenantId, modifiedSince, undefined, "Name ASC", undefined,
          page, !!modifiedSince, false, undefined, CONTACT_PAGE_SIZE,
        );
        return { contacts: response.body.contacts || [], pagination: (response.body as any).pagination };
      } catch (error: any) {
        const status = error?.response?.statusCode || error?.response?.status || error?.statusCode;
        if (status !== 429 || attempt >= 2) throw error;
        const retryHeader = error?.response?.headers?.["retry-after"];
        const retryMs = Math.min(60_000, Math.max(1_000, Number(retryHeader || 60) * 1000));
        await new Promise((resolve) => setTimeout(resolve, retryMs));
      }
    }
  }

  // 모든 페이지를 모은다. 끝은 Xero 가 주는 pagination.pageCount 로 판단하고, 없으면 받은 개수로 판단한다.
  // (Xero 가 pageSize 를 무시하고 100개씩 주는 경우에도 첫 페이지에서 멈추지 않도록 실제 크기를 따른다.)
  async function fetchAllContactPages(
    xero: ReturnType<typeof getXeroClient>,
    tenantId: string,
    modifiedSince?: Date,
  ): Promise<{ items: any[]; incomplete: boolean; warning?: string }> {
    const items: any[] = [];
    for (let page = 1; page <= CONTACT_DIRECTORY_SAFETY_PAGES; page++) {
      try {
        const { contacts, pagination } = await fetchContactPage(xero, tenantId, page, modifiedSince);
        items.push(...contacts);
        const pageCount = Number(pagination?.pageCount) || 0;
        const effectiveSize = Number(pagination?.pageSize) || (contacts.length === 100 ? 100 : CONTACT_PAGE_SIZE);
        if (pageCount ? page >= pageCount : contacts.length < effectiveSize) return { items, incomplete: false };
      } catch (error: any) {
        console.error(`[xero] contact scan failed on page ${page} (${items.length} loaded):`, error?.message || extractXeroError(error));
        if (items.length === 0 && !modifiedSince) throw error;
        return {
          items,
          incomplete: true,
          warning: `Xero contact scan stopped after ${items.length} contacts; results may be incomplete.`,
        };
      }
    }
    return {
      items,
      incomplete: true,
      warning: `Xero contact scan reached the safety limit after ${items.length} contacts; showing searchable partial results.`,
    };
  }

  async function loadContactDirectory(
    xero: ReturnType<typeof getXeroClient>,
    tenantId: string,
  ): Promise<ContactDirectory> {
    const cached = contactDirectoryCache.get(tenantId);
    if (cached && cached.expiresAt > Date.now()) return cached;
    const pending = contactDirectoryLoads.get(tenantId);
    if (pending) return pending;

    const load = (async (): Promise<ContactDirectory> => {
      const startedAt = Date.now();
      // 전체 목록을 이미 온전히 갖고 있으면 그 뒤로 바뀐 Contact 만 받아 합친다 (Xero 호출 1번).
      // SOR 은 Contact 가 9천 개가 넘어서 매번 전체를 받으면 몇 분이 걸리고 분당 호출 제한에 걸린다.
      if (cached && !cached.incomplete && cached.fullLoadedAt > Date.now() - CONTACT_FULL_RELOAD_MS) {
        const since = new Date(cached.loadedAt - 2 * 60 * 1000);
        const delta = await fetchAllContactPages(xero, tenantId, since);
        if (!delta.incomplete) {
          const byId = new Map<string, any>();
          for (const c of cached.contacts) if (c.contactID) byId.set(c.contactID, c);
          for (const c of delta.items) {
            if (!c.contactID) continue;
            if (c.contactStatus && String(c.contactStatus) !== "ACTIVE") byId.delete(c.contactID);
            else byId.set(c.contactID, c);
          }
          const merged = { contacts: Array.from(byId.values()), incomplete: false as const, warning: undefined };
          contactDirectoryCache.set(tenantId, {
            ...merged,
            loadedAt: startedAt,
            fullLoadedAt: cached.fullLoadedAt,
            expiresAt: Date.now() + CONTACT_CACHE_TTL_MS,
          });
          return merged;
        }
      }

      const result = await fetchAllContactPages(xero, tenantId);
      console.log(`[xero] contact directory loaded: ${result.items.length} contacts in ${Math.round((Date.now() - startedAt) / 1000)}s${result.incomplete ? " (incomplete)" : ""}`);
      const directory = {
        contacts: result.items,
        incomplete: result.incomplete,
        warning: result.warning,
      };
      contactDirectoryCache.set(tenantId, {
        ...directory,
        loadedAt: startedAt,
        fullLoadedAt: startedAt,
        expiresAt: Date.now() + (result.incomplete ? 30_000 : CONTACT_CACHE_TTL_MS),
      });
      return directory;
    })();
    contactDirectoryLoads.set(tenantId, load);
    try {
      return await load;
    } finally {
      if (contactDirectoryLoads.get(tenantId) === load) contactDirectoryLoads.delete(tenantId);
    }
  }

  // 화면을 열 때(all-status) 조직별 Contact 목록을 미리 받아 둔다. 읽기 전용.
  // 공용 Xero 클라이언트(getXeroClient)는 요청마다 토큰을 갈아 끼우므로, 진행 중인 직원 요청과 섞이지 않게 전용 클라이언트를 쓴다.
  function prewarmContactDirectory(token: { tenantId: string; accessToken: string; refreshToken: string; expiresAt: number }) {
    const cached = contactDirectoryCache.get(token.tenantId);
    if ((cached && cached.expiresAt > Date.now()) || contactDirectoryLoads.has(token.tenantId)) return;
    const client = new XeroClient({
      clientId: process.env.XERO_CLIENT_ID || "",
      clientSecret: process.env.XERO_CLIENT_SECRET || "",
    });
    client.setTokenSet({
      access_token: token.accessToken,
      refresh_token: token.refreshToken,
      expires_at: token.expiresAt,
      token_type: "Bearer",
    });
    loadContactDirectory(client as ReturnType<typeof getXeroClient>, token.tenantId)
      .catch((error: any) => console.warn("[xero] contact prewarm failed:", error?.message || String(error)));
  }

  async function findContactsByStreetAddress(
    xero: ReturnType<typeof getXeroClient>,
    tenantId: string,
    address: string,
  ): Promise<{ contacts: ContactCandidate[]; incomplete: boolean; warning?: string }> {
    const query = buildAddressSearchTerm(address);
    if (!query) return { contacts: [], incomplete: false };

    // Xero has no Contact address Contains filter. Page through contacts so
    // addresses outside Contact.Name can be compared locally. Cache the full
    // directory briefly so auto-search, button search, submit, and final check
    // do not each consume the Xero request budget.
    const directory = await loadContactDirectory(xero, tenantId);

    // Send the address core (for example "17 Warners") to Xero as requested,
    // then union it with the cached directory so matches stored only in Xero's
    // address fields are still found.
    let directContacts: any[] = [];
    try {
      const direct = await xero.accountingApi.getContacts(
        tenantId,
        undefined,
        `Name.Contains("${escapeXeroQuery(query)}")`,
        "Name ASC",
        undefined, undefined, undefined, undefined, undefined, 100,
      );
      directContacts = direct.body.contacts || [];
    } catch (error: any) {
      console.warn(`[xero] direct address-name search failed (${query}); using scanned address data:`, error?.message || String(error));
    }
    const pool = new Map<string, any>();
    for (const contact of [...directory.contacts, ...directContacts]) {
      if (contact.contactID) pool.set(contact.contactID, contact);
    }

    const contacts = Array.from(pool.values())
      .map(toContactCandidate)
      .filter((candidate) => candidateStreetMatches(address, candidate))
      .slice(0, 25);
    return {
      contacts,
      incomplete: directory.incomplete,
      warning: directory.warning,
    };
  }

  app.get("/api/xero/contacts/search", requireXeroAuth, async (req, res) => {
    try {
      const address = (req.query.address as string) || "";
      const searchTerm = buildAddressSearchTerm(address);
      if (!searchTerm) {
        return res.status(400).json({ error: "A valid job or billing address is required for Xero contact search" });
      }

      const token = (req as any).xeroToken;
      const xero = getXeroClient();

      const result = await findContactsByStreetAddress(xero, token.tenantId, address);
      res.json({
        contacts: result.contacts,
        searchTerm,
        createApprovalToken: result.contacts.length > 0 && !result.incomplete
          ? issueContactApproval(token.tenantId, address)
          : undefined,
        incomplete: result.incomplete,
        warning: result.warning,
      });
    } catch (error: any) {
      console.error("Contact search error:", error);
      res.status(500).json({ error: "Failed to search contacts" });
    }
  });

  // ============ EXTRAS EXCEL PARSE ROUTE ============

  const excelUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
  registerSuvRoutes(app, requireXeroAuth, excelUpload); // SUV schedule → draft invoice (server/suv.ts)
  registerHomeRoutes(app, excelUpload); // Home week photo → weekly Excel (server/home.ts)

  app.post("/api/extras/parse", excelUpload.single("file"), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file was uploaded." });

      // 현재 모드 — "EXTRAS - TCCS" / "EXTRAS - TPM" 섹션 필터에 사용
      const parseMode = ((req.headers["x-app-mode"] as string) || "").toUpperCase();
      console.log(`[EXTRAS PARSE] mode="${parseMode}"`);

      const workbook = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true, cellStyles: true });

      interface RawRow { subName: string; planType: string; spNumber: string; address: string; date: string; type: string; description: string; amount: number; customerName?: string; }
      const rawRows: RawRow[] = [];

      // Normalize SP number: SP 0000 / SP 0 treated as "no SP" (use address for Xero search)
      function normalizeSP(sp: string): string {
        if (!sp) return "";
        const n = parseInt(sp, 10);
        if (isNaN(n) || n === 0) return "";
        return sp;
      }

      // True header row: has ≥2 distinct header-like label tokens
      function isHeaderRow(row: any[]): boolean {
        const tokens = row.map((c: any) => String(c ?? "").toLowerCase().trim());
        const labels = ["date", "sp", "address", "amount", "description", "type", "section", "note", "detail"];
        const matches = tokens.filter(t => labels.some(l => t.includes(l)));
        return matches.length >= 2;
      }

      // Section header: single-category label row (few non-empty cells)
      // Matches: "Light Extra", "Extra", "Extra(Cleaning)", "Receipt", "TF", "Gardening", "New Job", etc.
      const SECTION_RE = /^(Light\s+Extra|Extra(?:\s*\(?\s*(?:Cleaning|Light|Bins?|Garden)\s*\)?)?|Receipt|TF|Gardening|New\s+Job|Full\s+\w+)/i;

      function isSectionRow(row: any[]): string | null {
        const nonEmpty = row.filter((c: any) => String(c ?? "").trim() !== "");
        if (nonEmpty.length > 3) return null;
        const joined = nonEmpty.map((c: any) => String(c).trim()).join(" ");
        const m = joined.match(SECTION_RE);
        return m ? m[0].trim() : null;
      }

      // Only rows in these sections are "extras" worth parsing
      function isExtrasSection(section: string): boolean {
        return /^(Light\s+Extra|Extra|Receipt)/i.test(section);
      }

      // Sub-name row: single non-empty cell that is NOT a section, date, amount, or SP pattern
      function isSubNameRow(row: any[]): string | null {
        const nonEmpty = row.map((c: any) => String(c ?? "").trim()).filter(c => c);
        if (nonEmpty.length !== 1) return null;
        const v = nonEmpty[0];
        if (SECTION_RE.test(v)) return null;
        if (/SP\s*\d+/i.test(v)) return null;
        if (/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(v)) return null;
        if (/^\d+(\.\d+)?$/.test(v.replace(/[$,]/g, ""))) return null;
        if (/^(date|sp|address|amount|description|type|section|total|합계|소계)/i.test(v)) return null;
        return v;
      }

      console.log("[EXTRAS PARSE] sheets:", workbook.SheetNames);

      for (const sheetName of workbook.SheetNames) {
        const ws = workbook.Sheets[sheetName];
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

        // 디버그: 각 시트 첫 10행 출력
        console.log(`[EXTRAS PARSE] sheet="${sheetName}" totalRows=${rows.length}`);
        rows.slice(0, 10).forEach((r, i) => {
          const nonEmpty = r.map((c: any) => String(c ?? "").trim()).filter(c => c);
          if (nonEmpty.length > 0) console.log(`  row${i}:`, nonEmpty.slice(0, 8).join(" | "));
        });

        // ── 재익(JAKE) 양식 감지 ─────────────────────────────────────
        // 헤더행에 "site address" AND "price charged" 가 모두 있으면 이 양식
        {
          let jakeHeaderRow = -1;
          let jakeColSiteAddr = -1;
          let jakeColPrice = -1;
          for (let ri = 0; ri < Math.min(rows.length, 15); ri++) {
            const hdrs = rows[ri].map((c: any) => String(c ?? "").toLowerCase().trim());
            const hasSiteAddr = hdrs.some(h => /site\s*address/i.test(h));
            const hasPriceCharged = hdrs.some(h => /price\s*charged/i.test(h));
            if (hasSiteAddr && hasPriceCharged) {
              jakeHeaderRow = ri;
              hdrs.forEach((h, ci) => {
                if (/site\s*address/i.test(h)) jakeColSiteAddr = ci;
                if (/price\s*charged/i.test(h)) jakeColPrice = ci;
              });
              break;
            }
          }

          if (jakeHeaderRow !== -1) {
            console.log(`[EXTRAS PARSE] sheet="${sheetName}" → 재익(JAKE) 양식 감지 colSiteAddr=${jakeColSiteAddr} colPrice=${jakeColPrice}`);

            // 주소 정규화: 괄호, " - " 처리
            function normalizeJakeAddr(raw: string): { spNumber: string; address: string } {
              const s = raw.trim();
              // "SP 90373 (75-77 Great Western Hwy Parramatta)"
              const spFull = s.match(/^SP\s*(\d+)\s*\((.+?)\)\s*$/i);
              if (spFull) return { spNumber: spFull[1], address: spFull[2].trim() };
              // "sp (12-16 Bent St)" — no SP number
              const spNoParen = s.match(/^SP\s*\((.+?)\)\s*$/i);
              if (spNoParen) return { spNumber: "", address: spNoParen[1].trim() };
              // SP only (no parens), extract SP number
              const spOnly = s.match(/^SP\s*(\d+)\s+(.+)$/i);
              if (spOnly) return { spNumber: spOnly[1], address: spOnly[2].trim() };
              // First paren block
              const paren = s.match(/\(([^)]+)\)/);
              if (paren) return { spNumber: "", address: paren[1].trim() };
              // " - " separator
              const dash = s.match(/ - (.+)$/);
              if (dash) return { spNumber: "", address: dash[1].trim() };
              return { spNumber: "", address: s };
            }

            const seenAddrs = new Set<string>();
            for (let ri = jakeHeaderRow + 1; ri < rows.length; ri++) {
              const row = rows[ri];
              const rawAddr = String(row[jakeColSiteAddr] ?? "").trim();
              if (!rawAddr) continue;
              const joined = row.map((c: any) => String(c ?? "").trim()).join(" ");
              if (/sub\s*total|^\s*total\b|합계|소계/i.test(joined)) continue;
              // 헤더행 반복 건너뜀
              if (/site\s*address/i.test(rawAddr)) continue;

              const { spNumber, address } = normalizeJakeAddr(rawAddr);
              if (!address) continue;

              const dedupeKey = spNumber ? `SP${spNumber}` : address;
              if (seenAddrs.has(dedupeKey)) continue;
              seenAddrs.add(dedupeKey);

              const amount = jakeColPrice >= 0 ? parseFloat(String(row[jakeColPrice] ?? "0").replace(/[,$]/g, "")) || 0 : 0;

              rawRows.push({
                subName: sheetName,
                planType: spNumber ? "SP" : "",
                spNumber,
                address,
                date: "",
                type: "Extra",
                description: "",
                amount,
              });
            }

            console.log(`[EXTRAS PARSE] sheet="${sheetName}" 재익 양식 → ${seenAddrs.size}개 사이트 추출`);
            continue; // 이 시트는 재익 양식으로 처리 완료, 다음 시트로
          }
        }
        // ─────────────────────────────────────────────────────────────

        // "Extra" 시트 여부 — 시트 이름이 정확히 "Extra"인 경우만 (Extra Job 등 제외)
        const isExtraSheet = /^extra$/i.test(sheetName.trim());

        // Detect column mapping from a true header row (≥2 label keywords)
        let colDate = -1, colSP = -1, colAddress = -1, colType = -1, colDesc = -1, colAmount = -1, colSub = -1;
        let dataStartRow = 0;
        // Extra 시트는 전체 검색, 일반 시트는 처음 30행에서 헤더 탐색
        const headerScanEnd = isExtraSheet ? Math.min(rows.length, 10) : Math.min(rows.length, 15);
        for (let i = 0; i < headerScanEnd; i++) {
          if (isHeaderRow(rows[i])) {
            const header = rows[i].map((c: any) => String(c ?? "").toLowerCase().trim());
            header.forEach((h: string, ci: number) => {
              if (/^date$/i.test(h)) colDate = ci;
              else if (/sp.*num|^sp$/i.test(h)) colSP = ci;
              else if (/address/i.test(h)) colAddress = ci;
              else if (/type|section|category/i.test(h)) colType = ci;
              else if (/desc|detail|note/i.test(h)) colDesc = ci;
              else if (/amount|price|cost|\$/i.test(h)) colAmount = ci;
              else if (/sub|contractor/i.test(h)) colSub = ci;
            });
            dataStartRow = i + 1;
            break;
          }
        }

        // 비-Extra 시트: "Extras Below" 마커를 찾아 그 이후만 파싱
        // 마커가 없으면 시트 전체를 섹션 필터로만 파싱 (TF 파일 등 마커 없는 형식 지원)
        let effectiveStartRow = dataStartRow;
        let inExtrasRegion = false; // "Extras Below" 마커 이후 구역 플래그
        if (!isExtraSheet) {
          let extrasMarkerRow = -1;
          for (let i = 0; i < rows.length; i++) {
            const joined = rows[i].map((c: any) => String(c ?? "").trim()).join(" ");
            if (/extras?\s*below/i.test(joined)) {
              extrasMarkerRow = i + 1;
              break;
            }
          }
          // 마커가 있으면 그 이후부터, 없으면 헤더 이후 전체 파싱 (isExtrasSection 필터 적용)
          effectiveStartRow = extrasMarkerRow !== -1 ? Math.max(dataStartRow, extrasMarkerRow) : dataStartRow;
          inExtrasRegion = extrasMarkerRow !== -1;

          if (inExtrasRegion) console.log(`[EXTRAS PARSE] sheet="${sheetName}" Extras Below marker at row ${extrasMarkerRow - 1}, parsing from row ${effectiveStartRow}`);

          // extras 구역 진입: 컬럼 매핑을 초기화해 메인 인보이스 컬럼이 extras에 잘못 적용되는 것 방지
          // 그 후 마커 앞 5행 또는 마커 뒤 10행에서 extra 전용 헤더(Address/Date/Price 등) 탐색
          if (extrasMarkerRow !== -1) {
            let extraHeaderFound = false;

            // 1차: 마커 바로 위 최대 5행 역방향 스캔 (R31: Address | Date | Details | Price 패턴)
            const preStart = Math.max(0, extrasMarkerRow - 2); // extrasMarkerRow-1 = 마커행, extrasMarkerRow-2 = 그 위
            for (let i = preStart; i >= Math.max(0, extrasMarkerRow - 7); i--) {
              if (isHeaderRow(rows[i])) {
                extraHeaderFound = true;
                colDate = -1; colSP = -1; colAddress = -1; colType = -1; colDesc = -1; colAmount = -1; colSub = -1;
                const header = rows[i].map((c: any) => String(c ?? "").toLowerCase().trim());
                header.forEach((h: string, ci: number) => {
                  if (/^date$/i.test(h)) colDate = ci;
                  else if (/sp.*num|^sp$/i.test(h)) colSP = ci;
                  else if (/address|site/i.test(h)) colAddress = ci;
                  else if (/type|section|category/i.test(h)) colType = ci;
                  else if (/desc|detail|note/i.test(h)) colDesc = ci;
                  else if (/amount|price|cost|\$/i.test(h)) colAmount = ci;
                  else if (/sub|contractor/i.test(h)) colSub = ci;
                });
                console.log(`[EXTRAS PARSE] sheet="${sheetName}" extra header at pre-marker row ${i}: date=${colDate} addr=${colAddress} amount=${colAmount}`);
                break;
              }
            }

            // 2차: 마커 이후 10행 순방향 스캔
            if (!extraHeaderFound) {
              for (let i = extrasMarkerRow; i < Math.min(extrasMarkerRow + 10, rows.length); i++) {
                if (isHeaderRow(rows[i])) {
                  extraHeaderFound = true;
                  colDate = -1; colSP = -1; colAddress = -1; colType = -1; colDesc = -1; colAmount = -1; colSub = -1;
                  const header = rows[i].map((c: any) => String(c ?? "").toLowerCase().trim());
                  header.forEach((h: string, ci: number) => {
                    if (/^date$/i.test(h)) colDate = ci;
                    else if (/sp.*num|^sp$/i.test(h)) colSP = ci;
                    else if (/address|site/i.test(h)) colAddress = ci;
                    else if (/type|section|category/i.test(h)) colType = ci;
                    else if (/desc|detail|note/i.test(h)) colDesc = ci;
                    else if (/amount|price|cost|\$/i.test(h)) colAmount = ci;
                    else if (/sub|contractor/i.test(h)) colSub = ci;
                  });
                  effectiveStartRow = Math.max(effectiveStartRow, i + 1);
                  console.log(`[EXTRAS PARSE] sheet="${sheetName}" extra header at post-marker row ${i}: date=${colDate} addr=${colAddress} amount=${colAmount}`);
                  break;
                }
              }
            }

            // 3차: 헤더가 전혀 없으면 컬럼 매핑 전체 초기화 → full cell scan 사용
            if (!extraHeaderFound) {
              console.log(`[EXTRAS PARSE] sheet="${sheetName}" no extra header found — resetting column mapping for full-cell scan`);
              colDate = -1; colSP = -1; colAddress = -1; colType = -1; colDesc = -1; colAmount = -1; colSub = -1;
            }
          }
        }

        // inExtrasRegion이면 currentSection을 "Extra"로 초기화해 모든 행이 extras로 처리되게 함
        let currentSection = isExtraSheet ? "Extra" : (inExtrasRegion ? "Extra" : "Other");
        let currentSubName = sheetName.trim();
        let currentPlanType = "SP";
        let currentSP = "";
        let currentAddress = "";
        // "EXTRAS - TCCS" / "EXTRAS - TPM" 같은 회사별 구분 섹션 추적.
        // null = 구분 없음 (SOR 등 단일-엔티티 파일), "TCCS"/"TPM" = 해당 구역.
        // parseMode가 TCCS면 currentEntitySection이 "TCCS"일 때만 수집,
        // TPM이면 "TPM"일 때만, SOR/빈값이면 엔티티 섹션 무관하게 수집.
        let currentEntitySection: string | null = null;

        for (let i = effectiveStartRow; i < rows.length; i++) {
          const row = rows[i];
          if (!row || row.length === 0) continue;
          const nonEmptyCells = row.filter((c: any) => String(c ?? "").trim() !== "");
          if (nonEmptyCells.length === 0) continue;

          // WEEKLY TOTAL / TOTAL 행 → 파싱 중단 (인보이스 합계 행 이후 무시)
          const rowJoined = row.map((c: any) => String(c ?? "").trim()).join(" ");
          if (/weekly\s*total|^total\b/i.test(rowJoined)) break;

          // inExtrasRegion: 회사 라벨·합계 행 건너뜀 또는 Receipt 섹션 전환
          if (inExtrasRegion) {
            // "EXTRAS - TCCS" / "EXTRAS - TPM" / "EXTRAS - SOR" 등 엔티티 구분 마커
            // 예: "EXTRAS - TCCS   Rate   Hour   D"
            const entityMatch = rowJoined.match(/EXTRAS\s*[-–]\s*(TCCS|TPM|SOR|TF)\b/i);
            if (entityMatch) {
              currentEntitySection = entityMatch[1].toUpperCase();
              // currentAddress/SP 초기화 — 이전 섹션 주소가 이 섹션에 묻어오는 것 방지
              currentSP = ""; currentAddress = "";
              console.log(`[EXTRAS PARSE] sheet="${sheetName}" entity section → ${currentEntitySection}`);
              continue;
            }

            // "{회사} Receipt" → Receipt 섹션으로 전환 (오렌지/노란 색상 필터 적용)
            if (/^[A-Za-z]{1,8}\s+Receipt\s*$/i.test(rowJoined.trim())) {
              currentSection = "Receipt";
              console.log(`[EXTRAS PARSE] sheet="${sheetName}" switching to Receipt section`);
              continue;
            }
            // "{회사} Extra" 라벨, 합계 행, extra 전용 헤더행 → 건너뜀
            if (
              /^[A-Za-z]{1,8}\s+Extra\s*$/i.test(rowJoined.trim()) ||
              /\bSUB\s*TOTAL\b/i.test(rowJoined) ||
              /\bTOTAL\s+inc\s+GST\b/i.test(rowJoined) ||
              /^(address|site)\b.*\b(date|price|amount)\b/i.test(rowJoined)
            ) {
              console.log(`[EXTRAS PARSE] sheet="${sheetName}" skipping label/total row: "${rowJoined.trim().substring(0, 80)}"`);
              continue;
            }
          }

          // Receipt 섹션에서 오렌지색 행 건너뜀 (노란색만 포함)
          // 오렌지 기준: R≥200, G<200, B<80 (황색은 G≥200)
          if (/^receipt/i.test(currentSection)) {
            let isOrange = false;
            for (let c = 0; c < Math.min(row.length, 6); c++) {
              const cellAddr = XLSX.utils.encode_cell({ r: i, c });
              const cell = (ws as any)[cellAddr];
              const rgb = cell?.s?.fgColor?.rgb;
              if (rgb && rgb.length === 6) {
                const r = parseInt(rgb.substring(0, 2), 16);
                const g = parseInt(rgb.substring(2, 4), 16);
                const b = parseInt(rgb.substring(4, 6), 16);
                if (r >= 200 && g < 200 && b < 80) { isOrange = true; break; }
              }
            }
            if (isOrange) continue;
          }

          // Check for section header row
          const section = isSectionRow(row);
          if (section) {
            // inExtrasRegion에서 non-extras 섹션 헤더("TF", "Other" 등)가 나와도
            // currentSection을 extras로 유지 — 라벨 행으로 처리하고 계속
            if (!inExtrasRegion || isExtrasSection(section)) {
              currentSection = section;
            } else {
              console.log(`[EXTRAS PARSE] sheet="${sheetName}" skipping non-extras section header "${section}" inside extras region`);
            }
            continue;
          }

          // Check for sub-name row (single non-empty cell, not data-like)
          const subName = isSubNameRow(row);
          if (subName) {
            currentSubName = subName;
            continue;
          }

          // Skip true header rows encountered mid-sheet
          if (isHeaderRow(row)) continue;

          // Extract data from this row
          let spNum = "";
          let addr = "";
          let dateStr = "";
          let desc = "";
          let amount = 0;
          let planTypeLocal = "SP";
          let type = currentSection;

          // Column-mapped extraction (when headers were found)
          if (colDate >= 0 && row[colDate] != null && row[colDate] !== "") {
            const d = row[colDate];
            if (d instanceof Date) {
              dateStr = `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
            } else {
              dateStr = String(d).trim();
            }
          }
          if (colSP >= 0 && row[colSP] != null && row[colSP] !== "") {
            const spCell = String(row[colSP]).trim();
            const m = spCell.match(/(?:SP|DP)\s*(\d+)/i) || spCell.match(/^(\d+)$/);
            if (m) spNum = normalizeSP(m[1]);
          }
          if (colAddress >= 0 && row[colAddress] != null) addr = String(row[colAddress]).trim();
          // "Site Address" 셀이 "SP 94636 (1144-1146 Botany Rd Botany)" 형태면 SP번호+주소 분리
          if (colAddress >= 0 && addr && !spNum) {
            const spFromAddr = addr.match(/^[-\s]*(SP|DP)\s*(\d+)\s*(?:\(([^)]*)\)?)?/i);
            if (spFromAddr) {
              spNum = normalizeSP(spFromAddr[2]);
              planTypeLocal = spFromAddr[1].toUpperCase();
              addr = spFromAddr[3]?.trim() || "";
              if (!addr) {
                // 괄호 없는 경우: 나머지 텍스트를 주소로 사용
                addr = String(row[colAddress]).replace(/^[-\s]*(SP|DP)\s*\d+\s*/i, "").trim();
              }
            }
          }
          if (colType >= 0 && row[colType] != null && row[colType] !== "") type = String(row[colType]).trim() || currentSection;
          if (colDesc >= 0 && row[colDesc] != null) desc = String(row[colDesc]).trim();
          if (colSub >= 0 && row[colSub] != null && row[colSub] !== "") currentSubName = String(row[colSub]).trim();
          if (colAmount >= 0 && row[colAmount] != null && row[colAmount] !== "") {
            amount = parseFloat(String(row[colAmount]).replace(/[$,]/g, "")) || 0;
          }

          // Scan all cells for SP/address/date/amount when column mapping unavailable
          // Date objects → formatted string (avoids "Coordinated Universal Time" in rowStr)
          const rowStr = row.map((c: any) => {
            if (c instanceof Date) {
              const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
              return `${String(c.getDate()).padStart(2,"0")}-${months[c.getMonth()]}`;
            }
            return String(c ?? "").trim();
          }).join(" ").trim();

          // Helper: format a Date object as dd-Mon
          function formatCellDate(d: Date): string {
            const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
            return `${String(d.getDate()).padStart(2,"0")}-${months[d.getMonth()]}`;
          }

          if (!spNum && !addr) {
            // Full cell scan for SP/DP pattern — handles "SP 90668 (54-56 Keeler St Carlingford)"
            // "DP 286184 (1-7 Emily St Breakfast Point)" and "sp (5-7 Marlborough Rd Willoughby)"
            for (const cell of row) {
              const s = String(cell ?? "").trim();
              if (!s) continue;
              // SP/DP NNNN (address)
              const spM = s.match(/^(SP|DP)\s*(\d+)\s*(?:\(([^)]*)\)?)?/i);
              if (spM) {
                spNum = normalizeSP(spM[2]);
                addr = spM[3]?.trim() || "";
                if (spNum) planTypeLocal = spM[1].toUpperCase();
                break;
              }
              // sp (address) — no SP number
              const addrOnly = s.match(/^(?:sp|dp)\s*\(([^)]+)\)?/i);
              if (addrOnly) {
                addr = addrOnly[1].trim();
                break;
              }
            }
          }
          if (!spNum && !addr) {
            const globalSP = rowStr.match(/(SP|DP)\s*(\d+)/i);
            if (globalSP) { spNum = normalizeSP(globalSP[2]); planTypeLocal = globalSP[1].toUpperCase(); }
          }
          if (!addr) {
            const addrM = rowStr.match(/\(([^)]+)\)/);
            if (addrM) {
              const candidate = addrM[1].trim();
              // 타임존 문자열 제외 (예: "Coordinated Universal Time", "Eastern Standard Time")
              if (!/\btime\b|\bUTC\b|\bGMT\b/i.test(candidate)) {
                // Consumable/pricing descriptions 제외:
                // "$3 p/box, $2p/soap $1 small item" or "2ply paper towel" 같은
                // 소모품 단가 설명은 주소가 아님 — 도로명 접미어나 번지수 없으면 무시.
                const looksLikeAddr = (
                  /\b(St|Rd|Ave|Dr|Ln|Pl|Crt|Ct|Blvd|Hwy|Way|Pde|Cres|Crescent|Close|Grove|Terrace|Tce|Lane)\b/i.test(candidate) ||
                  /^\d+[-\d]*\s+\w/.test(candidate) ||  // "123 Foo..."
                  /^(SP|DP|CP|BMC)\s*\d+/i.test(candidate)
                );
                if (looksLikeAddr) addr = candidate;
              }
            }
          }
          // Plain street address (e.g. "193 Lakemba St Lakemba BMC...")
          if (!spNum && !addr) {
            for (const cell of row) {
              if (cell instanceof Date) continue;
              const s = String(cell ?? "").trim();
              if (
                /^\d+(?:[a-zA-Z]|-\d+)?\s+\w+.*\b(St|Rd|Ave|Dr|Ln|Pl|Crt|Ct|Blvd|Hwy|Way|Pde|Par|Cres|Crescent|Close|Grove|Terrace|Tce)\b/i.test(s) &&
                s.length >= 8
              ) {
                addr = s;
                break;
              }
            }
          }

          // TCCS/TPM 엔티티 섹션: "고객명 - 주소" 형식에서 고객명 추출
          // 예: "SafetyCulture - 72 Foveaux St Surry Hills" → customerName = "SafetyCulture"
          //      "...LegalVision ILP Pty Ltd - L7 & 8/241..." → customerName = "LegalVision ILP Pty Ltd"
          let customerName = "";
          if (currentEntitySection === "TCCS" || currentEntitySection === "TPM") {
            for (const cell of row) {
              if (cell instanceof Date) continue;
              const s = String(cell ?? "").trim().replace(/^[\s.…\-]+/, ""); // 앞 점/공백/대시 제거
              // "CompanyName - ..." 패턴: 첫 글자가 영문, " - " 뒤에 뭔가 있음
              const nameM = s.match(/^([A-Za-z][A-Za-z0-9 &.,()/'_]{1,}?)\s+-\s+\S/);
              if (nameM) {
                customerName = nameM[1].trim();
                break;
              }
            }
            if (customerName) {
              console.log(`[EXTRAS PARSE] TCCS/TPM customerName="${customerName}"`);
            }
          }
          if (!dateStr) {
            for (const cell of row) {
              const s = String(cell ?? "").trim();
              // Standard: 09/06/2025 or 09-06-25
              if (/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s)) { dateStr = s; break; }
              // "09-Jun" or "9-Jun" format
              if (/^\d{1,2}-[A-Za-z]{3}$/.test(s)) { dateStr = s; break; }
              // Date object from xlsx
              if (cell instanceof Date) { dateStr = formatCellDate(cell); break; }
            }
          }
          if (amount === 0 && colAmount < 0) {
            // For this format the last non-zero numeric cell is the total amount
            for (let ci = row.length - 1; ci >= 0; ci--) {
              const v = row[ci];
              if (v == null || v === "") continue;
              const n = parseFloat(String(v).replace(/[$,]/g, ""));
              if (!isNaN(n) && n > 0) { amount = n; break; }
            }
          }
          if (!desc && colDesc < 0) {
            // Skip: index 0-1 (date/day), SP-like cells, suburb/area cells, pure numbers
            const usedIdxs = new Set([colDate, colSP, colAddress, colType, colAmount, colSub].filter(x => x >= 0));
            const dayWords = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/i;
            desc = row
              .filter((_: any, ci: number) => !usedIdxs.has(ci) && ci > 1)
              .map((c: any) => String(c ?? "").trim())
              .filter((c: string) => {
                if (!c) return false;
                if (/^SP\s*\d+/i.test(c)) return false;
                if (/^\(/.test(c)) return false;
                if (dayWords.test(c)) return false;
                const n = parseFloat(c.replace(/[$,]/g, ""));
                if (!isNaN(n) && String(n) === c.replace(/[$,]/g, "")) return false;
                return true;
              })
              .join(" ")
              .trim();
          }

          // Update current site context when a new SP/address appears (even if no amount)
          if (spNum || addr) {
            currentSP = spNum;
            currentAddress = addr;
            if (spNum) currentPlanType = planTypeLocal;
          }

          // Skip rows with no amount (totals/headers/blanks)
          // Exception 1: Extra 시트 또는 inExtrasRegion은 주소 있으면 amount=0도 포함
          // Exception 2: dash-prefixed sub-description rows append to previous item
          if (amount === 0) {
            if ((isExtraSheet || inExtrasRegion) && (currentSP || currentAddress)) {
              // Extra 시트 / Extras Below 구역: 주소가 있으면 amount=0이어도 포함
            } else {
              if (rawRows.length > 0 && (isExtrasSection(currentSection) || inExtrasRegion)) {
                for (const cell of row) {
                  const s = String(cell ?? "").trim();
                  if (/^[-•]/.test(s) && s.length > 1) {
                    const lastRow = rawRows[rawRows.length - 1];
                    lastRow.description = lastRow.description
                      ? `${lastRow.description} / ${s}`
                      : s;
                    break;
                  }
                }
              }
              continue;
            }
          }

          // Only collect rows from Extra / Light Extra sections
          // Extra 시트 또는 inExtrasRegion(Extras Below 마커 이후)은 필터 건너뜀
          if (!isExtraSheet && !inExtrasRegion && !isExtrasSection(currentSection)) continue;

          // inExtrasRegion: 주소·SP 모두 없는 순수 라벨 행(예 "TF Extra") 건너뜀
          if (inExtrasRegion && !spNum && !addr && amount === 0) continue;

          // 엔티티 섹션 필터 — "EXTRAS - TCCS" / "EXTRAS - TPM" 마커가 있는 파일에서
          // parseMode에 맞는 섹션만 수집.
          // - TCCS/TPM 모드: 반드시 해당 엔티티 마커 안에 있어야 수집 (null 구역 = SOR 전용 → 건너뜀)
          // - SOR/기타 모드: 마커 없는 구역(null) 수집, TCCS/TPM 마커 구역은 제외
          if (parseMode === "TCCS" || parseMode === "TPM") {
            // TCCS/TPM 모드: 반드시 해당 섹션 마커 안에 있어야 함
            if (currentEntitySection !== parseMode) continue;
          } else if (currentEntitySection !== null) {
            // SOR 등: TCCS/TPM 마커 구역에 들어왔으면 건너뜀
            const modeToCollect = parseMode || "SOR";
            if (currentEntitySection !== modeToCollect) continue;
          }

          // TCCS/TPM: currentAddress/SP는 의미없음 — customerName만 사용
          rawRows.push({
            subName: currentSubName,
            planType: currentPlanType,
            spNumber: customerName ? "" : currentSP,
            address: customerName ? "" : currentAddress,
            date: dateStr,
            type: currentSection,
            description: desc,
            amount,
            customerName: customerName || undefined,
          });
          if (inExtrasRegion) {
            console.log(`[EXTRAS PARSE] ✓ extra row collected: addr="${currentAddress}" sp="${currentSP}" customer="${customerName}" date="${dateStr}" amt=${amount} desc="${desc.substring(0,40)}"`);
          }
        }
      }

      console.log(`[EXTRAS PARSE] total rawRows=${rawRows.length}`);

      // Group by normalised address so the same physical site is one card.
      // Normalisation: lowercase, strip trailing commas/periods, collapse whitespace.
      // Unit/apartment distinctions (different numbers) are preserved as separate keys.
      const _normaliseAddr = (raw: string): string =>
        raw.toLowerCase().replace(/[.,]+$/, "").replace(/,/g, "").replace(/\s+/g, " ").trim();

      const siteMap = new Map<string, { key: string; planType: string; spNumber: string; address: string; subName: string; items: any[]; total: number; customerName?: string }>();

      for (const row of rawRows) {
        // TCCS/TPM: customerName 기준으로 같은 고객을 묶음
        // Otherwise: use normalised address as the group key so multiple extras
        // at the same address (with or without SP number) merge into one card.
        const addrKey = _normaliseAddr(row.address || (row.spNumber ? `${row.planType || "SP"} ${row.spNumber}` : ""));
        const key = row.customerName
          ? `cust_${row.customerName}`
          : addrKey || `sp_${row.planType || "SP"}${row.spNumber}`;
        if (!siteMap.has(key)) {
          siteMap.set(key, { key, planType: row.planType, spNumber: row.spNumber, address: row.address, subName: row.subName, items: [], total: 0, customerName: row.customerName });
        }
        const site = siteMap.get(key)!;
        site.items.push({ date: row.date, type: row.type, description: row.description, amount: row.amount });
        site.total = parseFloat((site.total + row.amount).toFixed(2));
        if (!site.subName && row.subName) site.subName = row.subName;
      }

      // 엑셀 순서 그대로 유지 (Map은 삽입 순서 보존)
      const sites = Array.from(siteMap.values());

      res.json({ sites });
    } catch (error: any) {
      console.error("Extras parse error:", error);
      res.status(500).json({ error: "Could not read the Excel file: " + error.message });
    }
  });

  // ---- Xero Repeating Invoice 매칭 ----
  // 파싱된 사이트 목록을 받아 Xero에서 매칭되는 Repeating Invoice를 찾아 URL 반환
  app.post("/api/extras/match-xero", requireXeroAuth, async (req, res) => {
    const token = (req as any).xeroToken;
    const sites: Array<{ spNumber: string; address: string }> = req.body.sites || [];

    try {
      console.log(`[extras-match] ${sites.length}개 사이트를 Xero에서 매칭 중…`);

      // Xero Repeating Invoice 전체 가져오기 (직접 HTTP)
      let allTemplates: any[] = [];
      let page = 1;
      while (true) {
        const r = await fetch(`https://api.xero.com/api.xro/2.0/RepeatingInvoices?page=${page}`, {
          headers: {
            Authorization: `Bearer ${token.accessToken}`,
            "Xero-Tenant-Id": token.tenantId,
            Accept: "application/json",
          },
        });
        if (!r.ok) {
          const txt = await r.text();
          throw new Error(`Xero API ${r.status}: ${txt}`);
        }
        const data = await r.json();
        const templates: any[] = data.RepeatingInvoices || [];
        console.log(`[extras-match] 페이지 ${page}: ${templates.length}개`);
        if (templates.length === 0) break;
        allTemplates.push(...templates);
        if (templates.length < 100) break;
        page++;
        if (page > 100) break;
      }
      console.log(`[extras-match] 전체 템플릿: ${allTemplates.length}개`);

      // 각 사이트별로 매칭되는 Repeating Invoice 전부 찾기
      const results: Record<string, Array<{
        invoiceId: string;
        contactName: string;
        reference: string;
        url: string;
      }>> = {};

      for (const site of sites) {
        const key = site.spNumber ? `SP${site.spNumber}` : site.address || "unknown";
        const matches: typeof results[string] = [];

        for (const t of allTemplates) {
          const contactName: string = t.Contact?.Name || "";
          let matched = false;

          // SP 번호로 매칭
          if (site.spNumber) {
            const spM = contactName.match(/SP\s*(\d+)/i);
            if (spM && spM[1] === site.spNumber) matched = true;
          }

          // 주소 부분 문자열로 매칭 (SP 없을 때)
          if (!matched && site.address && site.address.length > 4) {
            if (contactName.toLowerCase().includes(site.address.toLowerCase())) matched = true;
          }

          if (matched) {
            matches.push({
              invoiceId: t.RepeatingInvoiceID,
              contactName,
              reference: t.Reference || "",
              url: `https://go.xero.com/AccountsReceivable/Edit.aspx?InvoiceID=${t.RepeatingInvoiceID}`,
            });
          }
        }

        results[key] = matches;
      }

      const matchedCount = Object.values(results).filter(v => v.length > 0).length;
      console.log(`[extras-match] 완료: ${matchedCount}/${sites.length}개 사이트 매칭`);

      res.json({ results, totalTemplates: allTemplates.length, matchedSites: matchedCount });
    } catch (err: any) {
      console.error("[extras-match] 오류:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ---- 사이트별 타겟 검색 → Edit URL 반환 (전체 템플릿 다운로드 없음) ----
  app.post("/api/extras/find-xero", requireXeroAuth, async (req, res) => {
    const token = (req as any).xeroToken;
    const sites: Array<{ key: string; planType: string; spNumber: string; address: string; customerName?: string }> = req.body.sites || [];

    // ---- 주소 정규화 및 매칭 헬퍼 ----
    function normalizeAddr(s: string): string {
      return s.toLowerCase().replace(/\s+/g, " ").replace(/^[\s,\.]+|[\s,\.]+$/g, "");
    }

    // Xero 연락처명에서 주소만 추출: "SP 3735 (5-7 Major St Coogee) c/- ..." → "5-7 major st coogee"
    function extractAddrFromContact(contactName: string): string {
      // 마지막 괄호 안 내용 우선
      const parenAll = [...contactName.matchAll(/\(([^)]+)\)/g)];
      if (parenAll.length > 0) {
        const last = parenAll[parenAll.length - 1];
        const content = last[1].trim();
        // Paren-number format: "(131) York St Sydney" — the number is the building/lot number
        // and the real address is AFTER the paren. Combine them.
        // Triggers when paren content is a short number (1–4 digits, optional letter suffix).
        if (/^\d{1,4}[a-zA-Z]?$/.test(content)) {
          const afterParen = contactName.slice((last.index ?? 0) + last[0].length)
            .replace(/\s*c\/-.*$/i, "").trim();
          if (afterParen) {
            return normalizeAddr(`${content} ${afterParen}`);
          }
        }
        return normalizeAddr(content);
      }
      // 괄호 없으면 "SP 숫자 " 접두어 제거
      return normalizeAddr(contactName.replace(/^(SP|DP)\s*\d+\s*/i, "").replace(/\s*c\/-.*$/i, "").trim());
    }

    // extra 주소 E가 Xero 연락처 주소 S에 매칭되는지 판별
    // 규칙: (1) 정규화 E == S  또는  (2) E의 모든 단어가 S에 포함 + 맨 앞 번지 반드시 일치
    function addressMatches(extraAddr: string, contactAddr: string): boolean {
      const e = normalizeAddr(extraAddr);
      const s = contactAddr; // 이미 normalizeAddr 적용됨
      if (!e || !s) return false;
      if (e === s) return true;
      if (s.includes(e)) return true;
      // 단어 포함 검사
      const words = e.split(/\s+/).filter(Boolean);
      if (words.length === 0) return false;
      // 번지(첫 번째 토큰) 정확 일치 필수
      const streetNum = words[0]; // e.g. "5-7", "193", "1-7"
      const sWords = s.split(/\s+/);
      if (!sWords.includes(streetNum)) return false;
      // 나머지 단어 모두 포함
      const rest = words.slice(1);
      return rest.every(w => s.includes(w));
    }

    function hasValidSpNumber(n: string) { return !!n && !/^0/.test(n); }
    function addressSearchTerm(address: string): string {
      const parenMatch = address.match(/\(([^)]+)\)/);
      const clean = parenMatch ? parenMatch[1].trim() : address;
      // 번지수 + 도로명 2토큰만 사용, 괄호 없음
      const street2 = clean.match(/\b(\d+\S*)\s+(\S+)/);
      if (street2) return `${street2[1]} ${street2[2].replace(/,/g, "")}`;
      const m = clean.match(/^(\S+\s+\S+)/);
      return m ? m[1].trim() : clean.trim();
    }
    function getSearchTerm(_planType: string, _spNumber: string, address: string): string {
      return addressSearchTerm(address);
    }

    // Xero RepeatingInvoices API 단일 쿼리 헬퍼
    async function xeroSearch(searchTerm: string): Promise<any[]> {
      const where = `Contact.Name.Contains("${searchTerm.replace(/"/g, "")}") AND Status!="DELETED"`;
      const url = `https://api.xero.com/api.xro/2.0/RepeatingInvoices?where=${encodeURIComponent(where)}`;
      const r = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token.accessToken}`,
          "Xero-Tenant-Id": token.tenantId,
          Accept: "application/json",
        },
      });
      if (!r.ok) return [];
      const data = await r.json();
      return data.RepeatingInvoices || [];
    }

    // 사이트별 병렬 API 호출 (최대 5개 동시)
    async function fetchForSite(site: { key: string; planType: string; spNumber: string; address: string; customerName?: string }) {
      const key = site.key || (site.spNumber ? `${site.planType || "SP"}${site.spNumber}` : site.customerName || site.address || "unknown");

      try {
        let list: any[] = [];

        // TCCS/TPM: 고객명으로만 검색 (SP·주소 검색 완전히 건너뜀)
        if (site.customerName) {
          list = await xeroSearch(site.customerName);
          console.log(`[extras-find] customerName="${site.customerName}" → ${list.length}개`);
          // 고객명 포함 필터
          const nameLower = site.customerName.toLowerCase();
          const filtered = list.filter((inv: any) => (inv.Contact?.Name || "").toLowerCase().includes(nameLower));
          if (filtered.length > 0) list = filtered;
        } else {
          // 1차: SP 번호 검색 (최우선 — SP 번호가 같아야 매칭)
          if (hasValidSpNumber(site.spNumber)) {
            const spTerm = `${site.planType || "SP"} ${site.spNumber}`;
            list = await xeroSearch(spTerm);
          }

          // 1.5차: SP 검색 1개 결과여도 주소 검색 추가 실행 →
          // 같은 주소에 SP 외 다른 인보이스(BMC·DP 등)가 있으면 모두 반환해
          // 프론트에서 "검색 (N)" 버튼으로 보여줌 (자동으로 Edit 열지 않음).
          // 예: SP 88921 (350 Bourke St) 1개 → BUT 주소 검색 "350 Bourke" → 2개 발견.
          // User 2026-07-23.
          if (list.length === 1 && site.address) {
            const addrTerm = addressSearchTerm(site.address);
            if (addrTerm) {
              const addrList = await xeroSearch(addrTerm);
              if (addrList.length > 1) {
                const filtered = addrList.filter((inv: any) => {
                  const contactAddr = extractAddrFromContact(inv.Contact?.Name || "");
                  return addressMatches(site.address, contactAddr);
                });
                if (filtered.length > 1) list = filtered;
              }
            }
          }

          // 2차 fallback: 주소 검색 (SP 없거나 SP 검색 0개)
          // 짧은 "번지+도로명" 검색: "60 Taylor St Darlinghurst" → "60 Taylor" 로 넓게 검색
          if (list.length === 0 && site.address) {
            const addrTerm = addressSearchTerm(site.address);
            if (addrTerm) list = await xeroSearch(addrTerm);
          }

          // 주소 기반 사후 필터링: Xero 반환값 중 실제로 extra 주소와 매칭되는 것만 유지
          if (site.address) {
            const filtered = list.filter((inv: any) => {
              const contactAddr = extractAddrFromContact(inv.Contact?.Name || "");
              return addressMatches(site.address, contactAddr);
            });
            // 필터 후 1개 이상이면 사용, 0개면 원본 유지 (너무 엄격하면 놓침)
            if (filtered.length > 0) list = filtered;
          }
        }

        // 후보 2개 이상 → suburb(마지막 단어)까지 일치하는 것 우선
        if (list.length > 1 && site.address) {
          const eParts = normalizeAddr(site.address).split(/\s+/);
          const suburb = eParts[eParts.length - 1];
          const withSuburb = list.filter((inv: any) => {
            const ca = extractAddrFromContact(inv.Contact?.Name || "");
            return ca.endsWith(suburb) || ca.includes(` ${suburb}`);
          });
          if (withSuburb.length === 1) list = withSuburb;
          else if (withSuburb.length > 1) list = withSuburb; // 여전히 여러 개면 모두 반환 ("확인 필요")
        }

        console.log(`[extras-find] key=${key} → ${list.length}개`);
        return {
          key,
          invoices: list.map((inv: any) => ({
            id: inv.RepeatingInvoiceID,
            contactName: inv.Contact?.Name || "",
            contactId: inv.Contact?.ContactID || "",
            reference: inv.Reference || "",
            editUrl: `https://go.xero.com/RepeatTransactions/Edit.aspx?invoiceID=${inv.RepeatingInvoiceID}&type=AR`,
          })),
        };
      } catch {
        return { key, invoices: [] };
      }
    }

    // 5개씩 배치 처리
    const results: Record<string, { invoices: any[] }> = {};
    for (let i = 0; i < sites.length; i += 5) {
      const batch = sites.slice(i, i + 5);
      const settled = await Promise.all(batch.map(fetchForSite));
      for (const r of settled) results[r.key] = { invoices: r.invoices };
    }

    const matched = Object.values(results).filter(v => v.invoices.length > 0).length;
    console.log(`[extras-find] 완료: ${matched}/${sites.length}개 사이트 매칭`);

    // Org shortCode 가져오기 (Contact URL 생성용) — Organisations API 사용
    let orgShortCode = "";
    try {
      const orgRes = await fetch("https://api.xero.com/api.xro/2.0/Organisations", {
        headers: {
          Authorization: `Bearer ${token.accessToken}`,
          "Xero-Tenant-Id": token.tenantId,
          Accept: "application/json",
        },
      });
      if (orgRes.ok) {
        const orgData = await orgRes.json();
        orgShortCode = orgData.Organisations?.[0]?.ShortCode || "";
        console.log(`[extras-find] orgShortCode="${orgShortCode}"`);
      }
    } catch (e) {
      console.warn("[extras-find] orgShortCode 가져오기 실패:", e);
    }

    res.json({ results, matchedSites: matched, totalSites: sites.length, orgShortCode });
  });

  // ============ PDF PARSING ROUTE ============

  // No "Accounts:" line in the quote (owner, 12 Nov 2026): use the email the strata company's other Xero contacts use
  // most ("c/- Jamesons Strata" → invoices@jamesons.com.au). Read only; when Xero isn't reachable the quote's email stays.
  async function fillAccountsEmail(req: Request, result: any) {
    if (!result || result.emailFromAccounts || !result.companyName) return;
    const term = companySearchTerm(String(result.companyName));
    if (term.length < 4) return;
    try {
      const mode = ((req.headers["x-app-mode"] as string) || AVAILABLE_MODES[0].id).toUpperCase();
      const token = await getValidTokenForMode(mode);
      if (!token) return;
      setXeroTokenSet(token);
      const xero = getXeroClient();
      const r = await xero.accountingApi.getContacts(
        token.tenantId, undefined, `Name.Contains("${escapeXeroQuery(term)}")`, "Name ASC",
        undefined, undefined, undefined, undefined, undefined, 1000,
      );
      const best = mostUsedEmail((r.body.contacts || []).map((c: any) => ({ emailAddress: c.emailAddress })));
      if (best) {
        result.emailFromQuote = result.email;
        result.email = best;
        result.emailSource = "xero";
      }
    } catch (e: any) {
      console.warn("[parse] accounts email from Xero failed:", e?.message || String(e));
    }
  }

  app.post("/api/parse-document", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }

      const result = await parseQuoteDocument(req.file.buffer, req.file.mimetype, req.file.originalname);
      await fillAccountsEmail(req, result);
      res.json(result);
    } catch (error: any) {
      console.error("PDF parsing error:", error);
      res.status(500).json({ error: "Failed to parse PDF: " + error.message });
    }
  });

  app.post("/api/parse-text", async (req, res) => {
    try {
      const { text } = req.body;
      if (!text || typeof text !== 'string') {
        return res.status(400).json({ error: "No text provided" });
      }
      const result = await parseQuoteText(text);
      await fillAccountsEmail(req, result);
      res.json(result);
    } catch (error: any) {
      console.error("Text parsing error:", error);
      res.status(500).json({ error: "Failed to parse text: " + error.message });
    }
  });

  // ============ XERO CONTACT CREATION ============

  app.post("/api/xero/contacts", requireXeroAuth, async (req, res) => {
    try {
      const {
        name,
        email,
        dueDate,
        address,
        spNumber,
        isStantonHillierParkerWorkOrder,
      } = req.body;
      const { checkDuplicates, force, approvalToken } = req.body;

      if (!name) {
        return res.status(400).json({ error: "Contact name is required" });
      }

      const token = (req as any).xeroToken;
      const xero = getXeroClient();
      const forceApproved = force === true
        && verifyContactApproval(approvalToken, token.tenantId, address || "");
      if (force === true && !forceApproved) {
        return res.status(403).json({ error: "Explicit new-contact approval is missing or expired. Search the address again." });
      }
      if (forceApproved) {
        const directory = await loadContactDirectory(xero, token.tenantId);
        if (directory.incomplete) {
          return res.status(422).json({
            error: "Contact lookup was incomplete, so a new contact was not created.",
            warning: directory.warning,
          });
        }
      }

      let existingContact: any = null;
      // Legacy callers may still reuse an exact name. Address-checked Sales and
      // Repeating flows intentionally do not query by Contact Name.
      if (!checkDuplicates) {
        try {
          const searchResponse = await xero.accountingApi.getContacts(
            token.tenantId,
            undefined,
            `Name=="${escapeXeroQuery(name)}"`,
          );
          existingContact = searchResponse.body.contacts?.find(
            (c: any) => c.name?.toLowerCase() === name.toLowerCase()
          ) || null;
        } catch (searchErr: any) {
          console.warn("[xero] Contact search failed, proceeding to create:", searchErr?.message || String(searchErr));
        }
      }

      // Both invoice paths re-check SP-number and street-address duplicates
      // immediately before creation. Search Xero itself is address-only, while
      // this final safety check also considers SP when one exists.
      if (!existingContact && checkDuplicates && !forceApproved) {
        try {
          const seen = new Map<string, ContactCandidate>();
          let lookupIncomplete = false;
          let lookupWarning: string | undefined;
          if (address) {
            const streetResult = await findContactsByStreetAddress(xero, token.tenantId, address);
            lookupIncomplete = streetResult.incomplete;
            lookupWarning = streetResult.warning;
            for (const candidate of streetResult.contacts) {
              seen.set(candidate.contactId, candidate);
            }
          }
          if (spNumber) {
            const targetSp = String(spNumber).replace(/^0+/, "");
            const directory = await loadContactDirectory(xero, token.tenantId);
            lookupIncomplete ||= directory.incomplete;
            lookupWarning ||= directory.warning;
            for (const c of directory.contacts) {
              if (c.contactID && extractSpNumber(c.name || "") === targetSp) {
                seen.set(c.contactID, toContactCandidate(c));
              }
            }
          }
          const duplicates = findDuplicateCandidates(
            name,
            Array.from(seen.values()),
            address,
            spNumber,
          );
          if (duplicates.length > 0) {
            return res.status(409).json({
              error: "Possible duplicate contacts found",
              duplicates,
              createApprovalToken: issueContactApproval(token.tenantId, address),
            });
          }
          if (lookupIncomplete) {
            return res.status(422).json({
              error: "Contact lookup was incomplete, so a new contact was not created.",
              warning: lookupWarning,
            });
          }
        } catch (dupErr: any) {
          return res.status(502).json({ error: "Contact lookup failed — try again before creating a new contact" });
        }
      }

      if (existingContact) {
        console.log(`[xero] Found existing contact: ${existingContact.name} (${existingContact.contactID})`);
        return res.json({
          contactId: existingContact.contactID,
          name: existingContact.name,
          email: existingContact.emailAddress,
          existing: true,
        });
      }

      const contact: any = buildXeroContactPayload({
        name,
        email,
        address,
        isStantonHillierParkerWorkOrder,
      });

      if (dueDate) {
        contact.paymentTerms = {
          sales: {
            day: parseInt(dueDate),
            type: "DAYSAFTERBILLDATE",
          },
        };
      }

      const response = await xero.accountingApi.createContacts(token.tenantId, {
        contacts: [contact],
      });

      const createdContact = response.body.contacts?.[0];
      if (!createdContact) {
        return res.status(500).json({ error: "Failed to create contact in Xero" });
      }

      res.json({
        contactId: createdContact.contactID,
        name: createdContact.name,
        email: createdContact.emailAddress,
        existing: false,
      });
    } catch (error: any) {
      console.error("Contact creation error:", JSON.stringify(error?.response?.body || error?.body || error?.message || String(error)));
      res.status(500).json({ error: extractXeroError(error) });
    }
  });

  // ============ XERO REPEATING INVOICE CREATION ============

  // Branding is always "Standard" (owner, 4 Nov 2026): without it Xero used the organisation's default (CARD, with card
  // payments on). Standard has no online payments. Looked up once per organisation.
  const standardTheme = new Map<string, string>();
  async function standardBrandingId(xero: any, tenantId: string): Promise<string | undefined> {
    if (standardTheme.has(tenantId)) return standardTheme.get(tenantId);
    try {
      const themes: any[] = (await xero.accountingApi.getBrandingThemes(tenantId)).body.brandingThemes ?? [];
      const std = themes.find((t) => /^standard$/i.test(String(t.name ?? "").trim()));
      if (std?.brandingThemeID) standardTheme.set(tenantId, std.brandingThemeID);
      return std?.brandingThemeID;
    } catch (e) {
      console.error("[setup] branding themes not read:", e instanceof Error ? e.message : e);
      return undefined;
    }
  }

  app.post("/api/xero/repeating-invoices", requireXeroAuth, async (req, res) => {
    try {
      const { contactId, teamCode, lineItems, dueDate } = req.body;

      if (!contactId || !lineItems?.length) {
        return res.status(400).json({ error: "contactId and lineItems are required" });
      }

      const token = (req as any).xeroToken;
      const xero = getXeroClient();

      // Calculate start date (30th of current month, or next month if past 30th)
      const today = new Date();
      let startMonth = today.getMonth();
      let startYear = today.getFullYear();

      if (today.getDate() > 30) {
        startMonth++;
        if (startMonth > 11) {
          startMonth = 0;
          startYear++;
        }
      }

      // Handle February
      let startDay = 30;
      if (startMonth === 1) {
        // February: use 28 or 29
        const isLeap = (startYear % 4 === 0 && startYear % 100 !== 0) || (startYear % 400 === 0);
        startDay = isLeap ? 29 : 28;
      }

      const startDate = `${startYear}-${String(startMonth + 1).padStart(2, "0")}-${String(startDay).padStart(2, "0")}`;

      const refTeam = teamReferenceCode(teamCode || "", lineItems);
      const reference = refTeam ? `${refTeam} [Month Year]` : "[Month Year]";

      const xeroLineItems = lineItems.map((item: any) => {
        const isSpecial = item.id === "date-code" || item.id === "separator";
        const isSeparator = item.id === "separator";
        const li: any = {};

        if (isSeparator) {
          li.itemCode = ".";
          return li;
        }

        if (item.description) {
          li.description = item.description;
        }

        if (!isSpecial) {
          li.quantity = item.quantity;
          li.unitAmount = item.unitAmount;
        }

        if (item.itemCode) {
          li.itemCode = item.itemCode;
        }

        if (item.accountCode) {
          li.accountCode = item.accountCode;
        }

        if (item.taxType) {
          li.taxType = item.taxType;
        }

        return li;
      });

      const repeatingInvoice: any = {
        type: "ACCREC",
        contact: { contactID: contactId },
        status: "AUTHORISED",
        reference,
        lineAmountTypes: "Exclusive",
        schedule: {
          period: 1,
          unit: "MONTHLY",
          startDate,
          // Due date lives on the schedule for repeating invoices — Xero has no paymentTerms on a template, so the
          // old paymentTerms block was dropped and Xero set "Due 1 day" (SP 95485, 6 Nov 2026).
          dueDate: parseInt(dueDate) || 15,
          dueDateType: "DAYSAFTERBILLDATE",
        },
        lineItems: xeroLineItems,
      };
      const stdRep = await standardBrandingId(xero, token.tenantId);
      if (stdRep) repeatingInvoice.brandingThemeID = stdRep;

      const response = await xero.accountingApi.createRepeatingInvoices(
        token.tenantId,
        { repeatingInvoices: [repeatingInvoice] }
      );

      const created = response.body.repeatingInvoices?.[0];
      if (!created) {
        return res.status(500).json({ error: "Failed to create repeating invoice" });
      }

      res.json({
        repeatingInvoiceId: created.repeatingInvoiceID,
        reference: created.reference,
        status: created.status,
        total: created.total,
        startDate,
      });
    } catch (error: any) {
      console.error("Repeating invoice error:", error);
      res.status(500).json({ error: extractXeroError(error) });
    }
  });

  // ============ XERO SALES INVOICE CREATION ============

  app.post("/api/xero/invoices", requireXeroAuth, async (req, res) => {
    try {
      const { contactId, teamCode, lineItems, dueDate } = req.body;

      if (!contactId || !lineItems?.length) {
        return res.status(400).json({ error: "contactId and lineItems are required" });
      }

      const token = (req as any).xeroToken;
      const xero = getXeroClient();

      const today = new Date();
      const invoiceDate = today.toISOString().split("T")[0];

      const dueDateObj = new Date(today);
      dueDateObj.setDate(dueDateObj.getDate() + (parseInt(dueDate) || 15));
      const dueDateStr = dueDateObj.toISOString().split("T")[0];

      const refTeam = teamReferenceCode(teamCode || "", lineItems);
      const reference = refTeam ? `${refTeam} ${String(today.getMonth() + 1).padStart(2, "0")}${today.getFullYear().toString().slice(-2)}` : "";

      const xeroLineItems = lineItems.map((item: any) => {
        const isSpecial = item.id === "date-code" || item.id === "separator";
        const isSeparator = item.id === "separator";
        const li: any = {};

        if (isSeparator) {
          li.itemCode = ".";
          return li;
        }

        if (item.description) {
          li.description = item.description;
        }

        if (!isSpecial) {
          li.quantity = item.quantity;
          li.unitAmount = item.unitAmount;
        }

        if (item.itemCode) li.itemCode = item.itemCode;
        if (item.accountCode) li.accountCode = item.accountCode;
        if (item.taxType) li.taxType = item.taxType;

        return li;
      });

      const invoice: any = {
        type: "ACCREC",
        contact: { contactID: contactId },
        date: invoiceDate,
        dueDate: dueDateStr,
        reference,
        lineAmountTypes: "Exclusive",
        status: "DRAFT",
        lineItems: xeroLineItems,
      };
      const stdInv = await standardBrandingId(xero, token.tenantId);
      if (stdInv) invoice.brandingThemeID = stdInv;

      const response = await xero.accountingApi.createInvoices(
        token.tenantId,
        { invoices: [invoice] }
      );

      const created = response.body.invoices?.[0];
      if (!created) {
        return res.status(500).json({ error: "Failed to create invoice" });
      }

      res.json({
        invoiceId: created.invoiceID,
        invoiceNumber: created.invoiceNumber,
        reference: created.reference,
        status: created.status,
        total: created.total,
        dueDate: dueDateStr,
      });
    } catch (error: any) {
      console.error("Sales invoice error:", error);
      res.status(500).json({ error: extractXeroError(error) });
    }
  });

  return httpServer;
}
