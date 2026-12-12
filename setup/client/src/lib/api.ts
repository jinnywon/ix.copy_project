// Safe JSON error extractor — prevents "not valid JSON" crash when server returns plain text
async function extractError(res: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const text = await res.text();
    try {
      const data = JSON.parse(text);
      message = data.error || data.message || text || fallback;
    } catch {
      // Server returned non-JSON (e.g. "Internal Server Error")
      if (text && text.length < 300) message = text;
    }
  } catch {
    // Body read failed
  }
  throw new Error(message);
}

// Mode helpers — stored in sessionStorage (탭/창별로 독립, 브라우저 간 공유 안 됨)
export function getSelectedMode(): string {
  return sessionStorage.getItem("selectedMode") || "SOR";
}
export function setSelectedMode(mode: string) {
  sessionStorage.setItem("selectedMode", mode);
}
function modeHeader(): Record<string, string> {
  return { "X-App-Mode": getSelectedMode() };
}

export async function getAppConfig(): Promise<{
  modes: Array<{ id: string; title: string; fullTitle?: string; color: string }>;
  defaultMode: string;
  mode: string;
  title: string;
}> {
  const res = await fetch("/api/app-config");
  return res.json();
}

export async function getXeroStatus(mode?: string): Promise<{
  connected: boolean;
  tenantName?: string;
  tenantId?: string;
  email?: string;
}> {
  const m = mode || getSelectedMode();
  const res = await fetch(`/api/xero/status?mode=${m}`);
  return res.json();
}

export async function getAllXeroStatuses(): Promise<
  Record<string, { connected: boolean; tenantName?: string }>
> {
  const res = await fetch("/api/xero/all-status");
  return res.json();
}

export async function getXeroConnectUrl(mode?: string): Promise<string> {
  const m = mode || getSelectedMode();
  const res = await fetch(`/api/xero/connect?mode=${m}`);
  const data = await res.json();
  return data.url;
}

export async function disconnectXero(mode?: string): Promise<void> {
  const m = mode || getSelectedMode();
  await fetch("/api/xero/disconnect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: m }),
  });
}

export async function searchXeroContacts(
  address: string
): Promise<{
  contacts: Array<{ contactId: string; name: string; email: string; addresses?: string[] }>;
  searchTerm: string;
  createApprovalToken?: string;
  incomplete?: boolean;
  warning?: string;
}> {
  const res = await fetch(`/api/xero/contacts/search?address=${encodeURIComponent(address)}`, {
    headers: modeHeader(),
  });
  if (!res.ok) throw new Error("Search failed");
  return res.json();
}

export async function parsePdfFile(file: File): Promise<any> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch("/api/parse-document", {
    method: "POST",
    body: formData,
  });
  if (!res.ok) await extractError(res, "Failed to parse PDF");
  return res.json();
}

export async function parseTextInput(text: string): Promise<any> {
  const res = await fetch("/api/parse-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) await extractError(res, "Failed to parse text");
  return res.json();
}

export class DuplicateContactsError extends Error {
  duplicates: Array<{ contactId: string; name: string; email?: string; addresses?: string[]; reasons: string[] }>;
  createApprovalToken?: string;
  constructor(duplicates: DuplicateContactsError["duplicates"], createApprovalToken?: string) {
    super("Possible duplicate contacts found");
    this.duplicates = duplicates;
    this.createApprovalToken = createApprovalToken;
  }
}

export async function createXeroContact(data: {
  name: string;
  email: string;
  dueDate: string;
  address?: string;
  spNumber?: string;
  isStantonHillierParkerWorkOrder?: boolean;
  checkDuplicates?: boolean;
  force?: boolean;
  approvalToken?: string;
}): Promise<{ contactId: string; name: string; email: string }> {
  const res = await fetch("/api/xero/contacts", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...modeHeader() },
    body: JSON.stringify(data),
  });
  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    throw new DuplicateContactsError(body.duplicates || [], body.createApprovalToken);
  }
  if (!res.ok) await extractError(res, "Failed to create contact");
  return res.json();
}

export async function createRepeatingInvoice(data: {
  contactId: string;
  teamCode: string;
  lineItems: any[];
  dueDate: string;
}): Promise<any> {
  const res = await fetch("/api/xero/repeating-invoices", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...modeHeader() },
    body: JSON.stringify(data),
  });
  if (!res.ok) await extractError(res, "Failed to create repeating invoice");
  return res.json();
}

export async function createSalesInvoice(data: {
  contactId: string;
  teamCode: string;
  lineItems: any[];
  dueDate: string;
}): Promise<any> {
  const res = await fetch("/api/xero/invoices", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...modeHeader() },
    body: JSON.stringify(data),
  });
  if (!res.ok) await extractError(res, "Failed to create sales invoice");
  return res.json();
}
