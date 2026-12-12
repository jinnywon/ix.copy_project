export interface XeroSetupContactSource {
  spNumber?: string;
  address?: string;
  strataManager?: string;
  companyName?: string;
  teamCode?: string;
  isTeamForce?: boolean;
  isStantonHillierParkerWorkOrder?: boolean;
}

export function buildGeneratedContactName(data: XeroSetupContactSource): string {
  const spNumber = (data.spNumber || "").trim();
  const address = (data.address || "").trim();
  const companyName = (data.companyName || "").trim();
  const strataManager = (data.strataManager || "").trim();

  if (!spNumber && data.isStantonHillierParkerWorkOrder) {
    return companyName || strataManager || address;
  }

  const isTeamForce = data.teamCode === "TF" || data.isTeamForce === true;

  if (!spNumber) {
    if (companyName) {
      const separator = isTeamForce ? " c/- " : " ";
      return `sp (${address})${separator}${companyName}`;
    }
    return `sp (${address}) ${strataManager}`.trim();
  }

  const manager = companyName || strataManager;
  const addressPart = address ? ` (${address})` : "";
  const separator = manager ? (isTeamForce && companyName ? " c/- " : " ") : "";

  return `SP ${spNumber}${addressPart}${separator}${manager}`.trim();
}

export function resolveBillingEmailAfterXeroSelection(
  documentEmail: string,
  xeroContactEmail: string,
  preserveDocumentBillingEmail: boolean,
): string {
  if (preserveDocumentBillingEmail && documentEmail.trim()) {
    return documentEmail.trim();
  }
  return xeroContactEmail.trim() || documentEmail.trim();
}

/**
 * The team part of the invoice Reference (owner, 12 Nov 2026 — team 2's cleaning is S2 and its gardening G2):
 * a cleaning team S2 / S4 whose lines include gardening (account 212 or item "Gardening") gets "S2,G2" / "S4,G4".
 */
export function teamReferenceCode(teamCode: string, items: { itemCode?: string; accountCode?: string }[]): string {
  const m = /^S(\d)$/i.exec((teamCode || "").trim());
  const garden = items.some((i) => i.accountCode === "212" || /garden/i.test(i.itemCode || ""));
  if (m && garden && ["2", "4"].includes(m[1])) return `${teamCode.toUpperCase()},G${m[1]}`;
  return teamCode;
}
