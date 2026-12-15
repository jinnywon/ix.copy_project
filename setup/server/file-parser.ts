import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import MsgReaderModule from "@kenjiuno/msgreader";
const MsgReader = (MsgReaderModule as any).default || MsgReaderModule;

export interface ParsedLineItem {
  id: string;
  itemCode: string;
  description: string;
  quantity: number;
  unitAmount: number;
  accountCode: string;
  taxType: string;
  frequency: string;
  perServiceAmount: number;
}

export interface ParsedQuoteData {
  spNumber: string;
  address: string;
  strataManager: string;
  companyName: string;
  email: string;
  quoteNumber: string;
  teamCode: string;
  quoteDate: string;
  lineItems: ParsedLineItem[];
  isTeamForce?: boolean;
  isStantonHillierParkerWorkOrder?: boolean;
  /** true when the email came from an "Accounts:" / billing line of the quote (else routes.ts asks Xero) */
  emailFromAccounts?: boolean;
}

const EMAIL_RE = /[\w.+-]+@[\w.-]+\.\w{2,}/;
const OWN_EMAIL = /timelesscommercial|sorservices|teamforce|timelesscleaning/i;

/**
 * The invoice email of a quote (owner, 12 Nov 2026 — Jamesons quote: "Contact: Janella <janellaf@…>" then
 * "Accounts: invoices@jamesons.com.au"; Setup took the contact's): an email on an Accounts / Billing / Invoices line
 * wins; otherwise the first email that isn't ours.
 */
export function pickQuoteEmail(text: string): { email: string; fromAccounts: boolean } {
  for (const line of text.split(/\r?\n/)) {
    if (!/^\W*(?:accounts?(?:\s+(?:payable|email|dept|department))?|billing(?:\s+(?:email|details))?|invoices?(?:\s+to)?|invoice\s+email)\s*[:\-–]/i.test(line)) continue;
    const m = line.match(EMAIL_RE);
    if (m && !OWN_EMAIL.test(m[0])) return { email: m[0], fromAccounts: true };
  }
  const all = text.match(new RegExp(EMAIL_RE.source, "g")) || [];
  return { email: all.find((e) => !OWN_EMAIL.test(e)) || "", fromAccounts: false };
}

async function extractTextFromPdf(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  const textResult = await parser.getText();
  return textResult.pages.map((p: any) => p.text).join("\n");
}

async function extractTextFromWord(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}

async function extractTextFromMsg(buffer: Buffer): Promise<string> {
  const msgReader = new MsgReader(buffer);
  const fileData = msgReader.getFileData() as any;
  let text = fileData.body || "";

  if (fileData.attachments && fileData.attachments.length > 0) {
    for (let i = 0; i < fileData.attachments.length; i++) {
      const att = msgReader.getAttachment(i);
      if (att.fileName && att.fileName.toLowerCase().endsWith('.pdf') && att.content) {
        try {
          const pdfBuf = Buffer.from(att.content);
          const pdfText = await extractTextFromPdf(pdfBuf);
          text += "\n" + pdfText;
        } catch (e) {
        }
      }
    }
  }

  return text;
}

function extractTextFromEml(buffer: Buffer): string {
  const raw = buffer.toString("utf-8");
  const bodyStart = raw.indexOf("\r\n\r\n");
  if (bodyStart === -1) {
    const altStart = raw.indexOf("\n\n");
    return altStart !== -1 ? raw.substring(altStart + 2) : raw;
  }
  let body = raw.substring(bodyStart + 4);
  body = body.replace(/<[^>]+>/g, " ");
  body = body.replace(/=\r?\n/g, "");
  body = body.replace(/=([0-9A-Fa-f]{2})/g, (_m: string, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return body;
}

function extractTextFromTxt(buffer: Buffer): string {
  return buffer.toString("utf-8");
}

export function getTextExtractor(mimetype: string, filename: string): (buffer: Buffer) => Promise<string> | string {
  const lower = filename.toLowerCase();
  if (mimetype === "application/pdf") return extractTextFromPdf;
  if (mimetype === "application/vnd.ms-outlook" || lower.endsWith(".msg")) return extractTextFromMsg;
  if (mimetype === "message/rfc822" || lower.endsWith(".eml")) return extractTextFromEml;
  if (mimetype === "text/plain" || lower.endsWith(".txt")) return extractTextFromTxt;
  return extractTextFromWord;
}

function isTeamForceFormat(text: string): boolean {
  return /teamforce/i.test(text) || (/Quotation\s+(?:to|No\.?)/i.test(text) && /Visits\s+per\s+Annum/i.test(text));
}

function isSmataFormat(text: string): boolean {
  return /Plan\s+Number:\s*\d+/i.test(text) && /Building\s+Address:/i.test(text);
}

function isStantonHillierParkerWorkOrder(text: string): boolean {
  return /Stanton\s+Hillier\s+Parker/i.test(text)
    && /(?:Work\s+Order|WORKORDER\s*\d+)/i.test(text)
    && /Job\s+Address/i.test(text)
    && /Agency\s+Contact/i.test(text);
}

function extractWorkOrderSection(text: string, label: RegExp, nextLabels: string[]): string {
  const source = label.source;
  const next = nextLabels.join("|");
  const match = text.match(new RegExp(`${source}\\s*:?\\s*([\\s\\S]*?)(?=\\b(?:${next})\\b|$)`, "i"));
  return (match?.[1] || "").replace(/\s+/g, " ").trim();
}

export function normalizeStantonBillingAddress(jobAddress: string, agency: string): string {
  let normalized = jobAddress
    .replace(/\bAvenue\b/gi, "Ave")
    .replace(/,\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  normalized = normalized.replace(
    /^Suite\s+([A-Za-z0-9-]+)\s+(\d+[A-Za-z]?)\s+/i,
    "Suite $1/$2 ",
  );

  const cleanAgency = agency.replace(/\s+/g, " ").trim();
  return cleanAgency ? `${normalized} c/- ${cleanAgency}` : normalized;
}

function parseStantonHillierParkerWorkOrder(text: string): ParsedQuoteData {
  const parsed = parseFromText(text);
  const jobAddress = extractWorkOrderSection(text, /Job\s+Address/, [
    "Agency", "Agency\\s+Contact", "Site\\s+Contact", "Description",
    "Work\\s+Details", "Work\\s+Order",
  ]);
  const agency = extractWorkOrderSection(text, /Agency(?!\s+Contact)/, [
    "Agency\\s+Contact", "Site\\s+Contact", "Job\\s+Address", "Description",
    "Work\\s+Details", "Work\\s+Order",
  ]).replace(/^(?:Name\s*:?\s*)/i, "").trim();
  const agencyContact = extractWorkOrderSection(text, /Agency\s+Contact/, [
    "Site\\s+Contact", "Job\\s+Address", "Agency", "Description",
    "Work\\s+Details", "Work\\s+Order",
  ]);
  const agencyEmail = agencyContact.match(/[\w.+-]+@[\w.-]+\.\w{2,}/)?.[0] || "";
  const workOrderNumber = text.match(/\b(WORKORDER\s*\d+)\b/i)?.[1]?.replace(/\s+/g, "") || parsed.quoteNumber;

  return {
    ...parsed,
    spNumber: "",
    address: normalizeStantonBillingAddress(jobAddress, agency),
    strataManager: agency,
    companyName: agency,
    email: agencyEmail,
    quoteNumber: workOrderNumber,
    isStantonHillierParkerWorkOrder: true,
  };
}

function collectMultiLineValue(lines: string[], startIdx: number, knownLabels: RegExp): string {
  let value = lines[startIdx].trim();
  for (let j = startIdx + 1; j < lines.length; j++) {
    const nextLine = lines[j].trim();
    if (!nextLine) break;
    if (knownLabels.test(nextLine)) break;
    value += " " + nextLine;
  }
  return value;
}

const HEADER_LABELS = /^(Job\s+Address|Strata\s+Manager|Access\s+Contact|Invoice\s+Billing\s+Details|Billing\s+Details|Date\s+Issued|Description|Frequency|ABN|www\.|P:|E:|A:)/i;

function parseTeamForceQuote(text: string): ParsedQuoteData {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  const fullText = text;

  let spNumber = "";
  let address = "";
  let companyName = "";
  let strataManager = "";
  let smEmail = "";
  let billingEmail = "";
  let quoteDate = "";
  let quoteNumber = "";

  let teamCode = "TF";
  const quotationNoMatch = fullText.match(/Quotation\s+No\.?\s*([\w-]+)/i);
  if (quotationNoMatch) quoteNumber = quotationNoMatch[1];

  if (quoteNumber) {
    const tcMatch = quoteNumber.match(/-(TF|G2|G4|S\d|W\d|C\d)/i);
    if (tcMatch) teamCode = tcMatch[1].toUpperCase();
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^Job\s+Address/i.test(line)) {
      let addrValue = line.replace(/^Job\s+Address\s*/i, "").trim();
      if (!addrValue) {
        addrValue = collectMultiLineValue(lines, i + 1, HEADER_LABELS);
      }
      const spInAddr = addrValue.match(/^SP\s*(\d+)\s*\(([^)]+)\)\s*c\/?[a-]?\s*(.+)$/i);
      if (spInAddr) {
        spNumber = spInAddr[1];
        address = spInAddr[2].trim();
        companyName = spInAddr[3].trim();
      } else {
        const cOfMatch = addrValue.match(/^(.+?)\s+c\/?[a-]?\s*(.+)$/i);
        if (cOfMatch) {
          address = cOfMatch[1].trim();
          companyName = cOfMatch[2].trim();
        } else {
          address = addrValue;
        }
        const spSimple = addrValue.match(/SP\s*(\d+)/i);
        if (spSimple) spNumber = spSimple[1];
      }
    }

    if (/^Strata\s+Manager/i.test(line)) {
      let smValue = line.replace(/^Strata\s+Manager\s*/i, "").trim();
      if (!smValue) {
        smValue = collectMultiLineValue(lines, i + 1, HEADER_LABELS);
      }
      const emailInAngle = smValue.match(/<([^>]+@[^>]+)>/);
      if (emailInAngle) {
        smEmail = emailInAngle[1];
        strataManager = smValue.replace(/<[^>]+>/, "").trim();
      } else {
        const inlineEmail = smValue.match(/([\w.+-]+@[\w.-]+\.\w{2,})/);
        if (inlineEmail) {
          smEmail = inlineEmail[1];
          strataManager = smValue.replace(inlineEmail[1], "").replace(/[-–—]/, "").trim();
        } else {
          strataManager = smValue;
        }
      }
    }

    if (/(?:Invoice\s+)?Billing\s+Details/i.test(line)) {
      const emailOnLine = line.match(/([\w.+-]+@[\w.-]+\.\w{2,})/);
      if (emailOnLine) {
        billingEmail = emailOnLine[1];
      } else {
        const collected = collectMultiLineValue(lines, i + 1, HEADER_LABELS);
        const emailInCollected = collected.match(/([\w.+-]+@[\w.-]+\.\w{2,})/);
        if (emailInCollected) billingEmail = emailInCollected[1];
      }
    }

    if (/^Date\s+Issued/i.test(line)) {
      quoteDate = line.replace(/^Date\s+Issued:?\s*/i, "").trim();
      if (!quoteDate && i + 1 < lines.length) {
        quoteDate = lines[i + 1].trim();
      }
    }
  }

  if (!address) {
    const cOfSearch = fullText.match(/c\/?[a-]?\s*([\w\s]+)/i);
    if (cOfSearch) {
      companyName = cOfSearch[1].trim();
    }
  }

  const email = billingEmail || smEmail;

  const lineItems: ParsedLineItem[] = [];
  let idCounter = 1;

  const recurringRowRegex = /(.+?)\s+(?:(\d+)\s+)?(Monthly|Weekly|Fortnightly|Quarterly)\s+([\d.]+)\s+\$([\d,.]+)\s+\$([\d,.]+)/gi;
  let rowMatch;
  while ((rowMatch = recurringRowRegex.exec(fullText)) !== null) {
    const description = rowMatch[1].trim();
    if (/^description$/i.test(description) || /frequency/i.test(description)) continue;
    const freqMultiplier = rowMatch[2] ? parseInt(rowMatch[2]) : 0;
    const freqWord = rowMatch[3];
    const visits = parseFloat(rowMatch[4]);
    const perService = parseFloat(rowMatch[5].replace(/,/g, ''));
    const annualCost = parseFloat(rowMatch[6].replace(/,/g, ''));
    const monthly = parseFloat((annualCost / 12).toFixed(2));

    const freqLabel = freqMultiplier ? `${freqMultiplier} ${freqWord}` : freqWord;

    let itemCode = "Cleaning";
    let accountCode = "200";
    const isBin = /bin/i.test(description);
    if (/garden|weeding|lawn|mow|prun|plant|tree|turf|landscap|gravel|weed|palm|trim/i.test(description)) {
      itemCode = "Gardening";
      accountCode = "212";
    } else if (isBin) {
      itemCode = "BM";
    }

    let descLines: string[] = [description];

    if (isBin) {
      const outInMatch = fullText.match(/\*?\s*Bins?\s*Out\s*[|/\\]?\s*In[:\s|]*([^\n*]+)/i);
      if (outInMatch) {
        descLines.push(`\nOut/In: ${outInMatch[1].replace(/\|/g, '&').trim()}`);
      }

      const washMatch = fullText.match(/\*?\s*Bins?\s*wash\s*&?\s*disinfect\s*(?:clean\s*)?(Weekly|Fortnightly|Monthly)?/i);
      if (washMatch) {
        descLines.push(`Bins Wash ${washMatch[1] || 'Fortnightly'}`);
      }

      const binsTypeMatch = fullText.match(/\*?\s*Bins?\s*\((\d+)L?\)[:\s]*([^\n]+)/i);
      if (binsTypeMatch) {
        const colorsStr = binsTypeMatch[2].trim();
        const colorParts = colorsStr.split(/[|,&]/).map(c => c.trim()).filter(c => c);
        const binParts: string[] = [];
        for (const part of colorParts) {
          const cm = part.match(/(\d+)\s*(Red|Yellow|Green|Blue|Purple|Black|White)/i);
          if (cm) {
            const colorLetter = cm[2][0].toUpperCase();
            const count = cm[1];
            const sz = parseInt(binsTypeMatch[1]);
            const sizeStr = sz !== 240 ? `(${sz})` : '';
            binParts.push(`${colorLetter}${count}${sizeStr}`);
          }
        }
        const unitsMatch = fullText.match(/(\d+)\s*Units/i);
        const unitCount = unitsMatch ? unitsMatch[1] : "";
        if (binParts.length > 0) {
          descLines.push(`${binParts.join(', ')}${unitCount ? `, ${unitCount} Units` : ''}`);
        }
      }

      const freqLower = freqWord.toLowerCase();
      const perLabel = freqLower === 'weekly' ? 'per week' : freqLower === 'fortnightly' ? 'per fortnight' : 'per service';
      descLines.push(`\n${perService.toFixed(2)} ${perLabel}`);
      descLines.push(`${monthly.toFixed(2)} per month`);
    } else {
      descLines.push(`${freqLabel} (${visits} visits p.a.)`);
      descLines.push(`${perService.toFixed(2)} per service`);
      descLines.push(`${monthly.toFixed(2)} per month`);
    }

    lineItems.push({
      id: String(idCounter++),
      itemCode,
      description: descLines.join('\n'),
      quantity: 1,
      unitAmount: monthly,
      accountCode,
      taxType: "OUTPUT",
      frequency: freqWord,
      perServiceAmount: perService,
    });
  }

  const oneOffRowRegex = /(.+?)\s+One[- ]?off\s+(\d+)\s+\$([\d,.]+)/gi;
  let oneOffMatch;
  while ((oneOffMatch = oneOffRowRegex.exec(fullText)) !== null) {
    const description = oneOffMatch[1].trim();
    if (/^description$/i.test(description) || /frequency/i.test(description)) continue;
    const qty = parseInt(oneOffMatch[2]);
    const unitPrice = parseFloat(oneOffMatch[3].replace(/,/g, ''));

    let itemCode = "Cleaning";
    let accountCode = "200";
    if (/garden|weeding|lawn|mow|prun|plant|tree|turf|landscap|gravel|weed|palm|trim/i.test(description)) {
      itemCode = "Gardening";
      accountCode = "212";
    } else if (/bin/i.test(description)) {
      itemCode = "BM";
    }

    lineItems.push({
      id: String(idCounter++),
      itemCode,
      description: `${description}\nOne-off`,
      quantity: qty,
      unitAmount: unitPrice,
      accountCode,
      taxType: "OUTPUT",
      frequency: "Custom",
      perServiceAmount: unitPrice,
    });
  }

  if (lineItems.length === 0) {
    const serviceBlocks: Array<{name: string, freq: string, visits: number, perService: number, annual: number}> = [];
    
    const freqTokens: Array<{freq: string, visits: number, index: number}> = [];
    const freqRegex = /(Monthly|Weekly|Fortnightly|Quarterly)/gi;
    let fm;
    while ((fm = freqRegex.exec(fullText)) !== null) {
      freqTokens.push({ freq: fm[1], visits: 0, index: fm.index });
    }

    const visitTokens: Array<{visits: number, index: number}> = [];
    const visitRegex = /\b(\d{1,3})\b/g;
    let vm;
    while ((vm = visitRegex.exec(fullText)) !== null) {
      visitTokens.push({ visits: parseInt(vm[1]), index: vm.index });
    }

    const priceTokens: Array<{amount: number, index: number}> = [];
    const priceRegex = /\$([\d,]+\.?\d*)/g;
    let pm;
    while ((pm = priceRegex.exec(fullText)) !== null) {
      priceTokens.push({ amount: parseFloat(pm[1].replace(/,/g, '')), index: pm.index });
    }

    const serviceNames = [
      { regex: /(?:Regular\s+)?(?:External\s+)?Cleaning\s*(?:&|and)\s*Weeding\s+Service/gi, name: "Cleaning & Weeding Service", code: "Cleaning", account: "200" },
      { regex: /(?:Garden|Gardening)\s*(?:Maintenance|Service)/gi, name: "Garden Maintenance", code: "Gardening", account: "212" },
      { regex: /Bin\s*(?:Management|Service)/gi, name: "Bin Management", code: "BM", account: "200" },
    ];

    for (const svc of serviceNames) {
      let svcMatch;
      while ((svcMatch = svc.regex.exec(fullText)) !== null) {
        const svcIdx = svcMatch.index;
        const searchEnd = svcIdx + 300;

        const nearbyFreq = freqTokens.find(f => f.index > svcIdx && f.index < searchEnd);
        const nearbyPrices = priceTokens.filter(p => p.index > svcIdx && p.index < searchEnd);

        if (nearbyPrices.length >= 2 && nearbyFreq) {
          const perService = nearbyPrices[0].amount;
          const annual = nearbyPrices[1].amount;
          const nearbyVisit = visitTokens.find(v => v.index > svcIdx && v.index < searchEnd && v.visits > 0 && v.visits <= 365);
          const visits = nearbyVisit ? nearbyVisit.visits : Math.round(annual / perService);
          const monthly = parseFloat((annual / 12).toFixed(2));

          lineItems.push({
            id: String(idCounter++),
            itemCode: svc.code,
            description: `${svc.name}\n${nearbyFreq.freq} (${visits} visits p.a.)\n${perService.toFixed(2)} per service\n${monthly.toFixed(2)} per month`,
            quantity: 1,
            unitAmount: monthly,
            accountCode: svc.account,
            taxType: "OUTPUT",
            frequency: nearbyFreq.freq,
            perServiceAmount: perService,
          });
        } else if (nearbyPrices.length === 1 && nearbyFreq) {
          const amount = nearbyPrices[0].amount;
          let monthly: number;
          const freq = nearbyFreq.freq.toLowerCase();
          if (freq === 'weekly') monthly = parseFloat(((amount * 52) / 12).toFixed(2));
          else if (freq === 'fortnightly') monthly = parseFloat(((amount * 26) / 12).toFixed(2));
          else monthly = amount;

          lineItems.push({
            id: String(idCounter++),
            itemCode: svc.code,
            description: `${svc.name}\n${nearbyFreq.freq}\n${amount.toFixed(2)} per service\n${monthly.toFixed(2)} per month`,
            quantity: 1,
            unitAmount: monthly,
            accountCode: svc.account,
            taxType: "OUTPUT",
            frequency: nearbyFreq.freq,
            perServiceAmount: amount,
          });
        }
      }
    }

    if (lineItems.length === 0) {
      const annualMatch = fullText.match(/(?:Total\s+)?(?:annual|yearly)\s+(?:price|cost).*?\$([\d,]+\.?\d*)/i);
      if (annualMatch) {
        const annualCost = parseFloat(annualMatch[1].replace(/,/g, ''));
        const monthly = parseFloat((annualCost / 12).toFixed(2));

        const nearFreq = fullText.match(/(Monthly|Weekly|Fortnightly)/i);
        const freq = nearFreq ? nearFreq[1] : "Monthly";

        lineItems.push({
          id: String(idCounter++),
          itemCode: "Cleaning",
          description: `Regular Service\n$${annualCost.toFixed(2)} p.a.\n${monthly.toFixed(2)}/month`,
          quantity: 1,
          unitAmount: monthly,
          accountCode: "200",
          taxType: "OUTPUT",
          frequency: freq,
          perServiceAmount: monthly,
        });
      }
    }
  }

  appendDateCodeAndSeparator(lineItems);

  return {
    spNumber,
    address,
    strataManager,
    companyName,
    email,
    quoteNumber,
    teamCode,
    quoteDate,
    lineItems,
    isTeamForce: true,
  };
}

function parseSmataQuote(text: string): ParsedQuoteData {
  const lines = text.split(/\r?\n/).map(l => l.trim());

  let spNumber = "";
  let address = "";
  let suburb = "";
  let companyName = "";
  let email = "";
  let strataManager = "";

  const planMatch = text.match(/Plan\s+Number:\s*(\d+)/i);
  if (planMatch) spNumber = planMatch[1];

  const addrMatch = text.match(/Building\s+Address:\s*(.+)/i);
  if (addrMatch) address = addrMatch[1].trim();

  const suburbMatch = text.match(/Suburb:\s*(.+)/i);
  if (suburbMatch) suburb = suburbMatch[1].trim();

  if (suburb && address) {
    address = address + " " + suburb.charAt(0).toUpperCase() + suburb.slice(1).toLowerCase();
  }

  for (let i = 0; i < lines.length; i++) {
    if (/Strata\s+Management\s+Company/i.test(lines[i])) {
      for (let j = i + 1; j < lines.length; j++) {
        const nextLine = lines[j];
        if (!nextLine) continue;
        if (/^(Plan\s+Number|Building\s+Address|Suburb|Postcode|Job\s+Manager|Created\s+By|Creator)/i.test(nextLine)) break;
        companyName = nextLine;
        break;
      }
      break;
    }
  }

  if (!companyName) {
    const coMatch = text.match(/c\/o\s+(.+)/i);
    if (coMatch) companyName = coMatch[1].trim();
  }

  let inJobManager = false;
  for (let i = 0; i < lines.length; i++) {
    if (/Job\s+Manager\(s\)/i.test(lines[i])) {
      inJobManager = true;
      continue;
    }
    if (inJobManager) {
      const emailLineMatch = lines[i].match(/Email:\s*([\w.+-]+@[\w.-]+\.\w{2,})/i);
      if (emailLineMatch) {
        email = emailLineMatch[1];
        inJobManager = false;
      }
      if (/^(Created\s+By|Creator|Strata\s+Management)/i.test(lines[i])) {
        inJobManager = false;
      }
    }
  }

  if (!email) {
    const creatorsEmailMatch = text.match(/Creator'?s?\s+Email:\s*([\w.+-]+@[\w.-]+\.\w{2,})/i);
    if (creatorsEmailMatch) email = creatorsEmailMatch[1];
  }

  if (!email) {
    const anyEmailMatch = text.match(/([\w.+-]+@[\w.-]+\.\w{2,})/);
    if (anyEmailMatch) email = anyEmailMatch[1];
  }

  const createdByMatch = text.match(/Created\s+By:\s*(.+?)(?:\(|$)/im);
  if (createdByMatch) strataManager = createdByMatch[1].trim();

  const lineItems: ParsedLineItem[] = [];
  appendDateCodeAndSeparator(lineItems);

  return {
    spNumber,
    address,
    strataManager,
    companyName,
    email,
    quoteNumber: "",
    teamCode: "",
    quoteDate: "",
    lineItems,
  };
}

function formatBinColors(colorsRaw: string, unitCount: string): string {
  const COLOR_MAP: Record<string, string> = { R: 'R', Y: 'Y', G: 'G', B: 'B', P: 'P', W: 'W' };
  const parts: string[] = [];
  const colorRegex = /([RYGBPW])[-\s]*(\d+)\s*\((\d+)L?\)/gi;
  let m;
  while ((m = colorRegex.exec(colorsRaw)) !== null) {
    const color = m[1].toUpperCase();
    const count = m[2];
    const size = parseInt(m[3]);
    const sizeStr = size !== 240 ? `(${size})` : '';
    parts.push(`${COLOR_MAP[color] || color}${count}${sizeStr}`);
  }
  if (parts.length > 0) {
    return `${parts.join(', ')}, ${unitCount} Units`;
  }
  return "";
}

function appendDateCodeAndSeparator(lineItems: ParsedLineItem[]) {
  const today = new Date();
  let startMonth = today.getMonth() + 1;
  let startYear = today.getFullYear();

  if (today.getDate() > 30) {
    startMonth++;
    if (startMonth > 12) {
      startMonth = 1;
      startYear++;
    }
  }

  const mmyy = `${startMonth.toString().padStart(2, "0")}${startYear.toString().slice(-2)}`;

  lineItems.push({
    id: "date-code",
    itemCode: "",
    description: mmyy,
    quantity: 0,
    unitAmount: 0,
    accountCode: "",
    taxType: "",
    frequency: "Custom",
    perServiceAmount: 0,
  });

  lineItems.push({
    id: "separator",
    itemCode: ".",
    description: "",
    quantity: 0,
    unitAmount: 0,
    accountCode: "",
    taxType: "",
    frequency: "Custom",
    perServiceAmount: 0,
  });
}

function parseFromText(text: string): ParsedQuoteData {
  const spNumMatch = text.match(/SP\s+(\d+)/i);
  const spNumber = spNumMatch ? spNumMatch[1] : "";

  let address = "";
  let companyName = "";
  let strataManager = "";

  const spHeaderWithNum = text.match(/SP\s+\d+\s*\(([^)]+)\)\s*([^\n\r]*)/i);
  const spHeaderNoNum = text.match(/SP\s*\(([^)]+)\)\s*([^\n\r]*)/i);
  const spHeaderMatch = spHeaderWithNum || spHeaderNoNum;
  if (spHeaderMatch) {
    address = spHeaderMatch[1].trim();
    const afterParen = (spHeaderMatch[2] || "").trim();
    if (afterParen && !/quote|date|abn|www\.|http|@/i.test(afterParen)) {
      companyName = afterParen
        .replace(/^SP\s+\d+\s*/i, '')
        .replace(/^c\s*[/\\-]\s*[-]?\s*/i, '')
        .trim();
    }
  } else if (spNumMatch) {
    const spLineMatch = text.match(/SP\s+\d+\s+([^\n\r]+)/i);
    if (spLineMatch) {
      const afterSP = spLineMatch[1].trim();
      if (/\d+\s+\w+/.test(afterSP) && !/quote|date|abn/i.test(afterSP)) {
        address = afterSP;
      }
    }
  }

  let fullAddress = address;
  address = address.replace(/^(?:U(?:nit)?\s*\d+[A-Za-z]?\s*[,/]?\s*)/i, '');
  const unitMatch = fullAddress.match(/^(U(?:nit)?\s*\d+[A-Za-z]?)/i);
  const unitNumber = unitMatch ? unitMatch[1].trim() : "";

  const clientMatch = text.match(/Client:\s*([^\n\r]+)/i);
  if (clientMatch) {
    companyName = clientMatch[1].trim();
  }

  if (!companyName) {
    const cOfLine = text.match(/c\s*[/\\-]\s*[-o]?\s+([^\n\r]+)/i);
    if (cOfLine) {
      const candidate = cOfLine[1].trim();
      if (candidate && !/\d{2,}/.test(candidate) && !/quote|date|abn|www\.|http|@/i.test(candidate)) {
        companyName = candidate;
      }
    }
  }

  const quoteMatchDash = text.match(/Quote\s*(?:No|#):?\s*(\d{2})-([A-Z]\d)(\d+)/i);
  const quoteMatchSimple = text.match(/Quote\s*(?:No|#):?\s*([A-Z])(\d+)/i);
  let quoteNumber = "";
  let teamCode = "";
  if (quoteMatchDash) {
    quoteNumber = `${quoteMatchDash[1]}-${quoteMatchDash[2]}${quoteMatchDash[3]}`;
    teamCode = quoteMatchDash[2];
  } else if (quoteMatchSimple) {
    quoteNumber = `${quoteMatchSimple[1]}${quoteMatchSimple[2]}`;
    teamCode = `${quoteMatchSimple[1]}2`;
  }

  const dateMatch = text.match(/(?:Quoted|Revised)\s+on\s*(\d{2}\/\d{2}\/\d{4})/);
  const quoteDate = dateMatch ? dateMatch[1] : "";

  const { email, fromAccounts: emailFromAccounts } = pickQuoteEmail(text);

  const lineItems: ParsedLineItem[] = [];
  let idCounter = 1;

  const weeklyCleaning = text.match(/Cost of Weekly Cleaning Service:\s*\$([\d.]+)/);
  if (weeklyCleaning) {
    const amount = parseFloat(weeklyCleaning[1]);
    const monthly = parseFloat(((amount * 52) / 12).toFixed(2));
    lineItems.push({
      id: String(idCounter++),
      itemCode: "Cleaning",
      description: `Weekly Cleaning\n${amount.toFixed(2)} per service\n${monthly.toFixed(2)} per month`,
      quantity: 1,
      unitAmount: monthly,
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: "Weekly",
      perServiceAmount: amount,
    });
  }

  // "Cost of Regular Cleaning Service: 3 Visits per Week $234.35+gst per week / …" (owner, 4 Nov 2026: the cleaning line
  // was left out and only the bins went in). Several visits a week = one weekly price; the days come from the
  // "Tuesday – 9:30 am | Wednesday – …" line when it is there.
  const regular = !weeklyCleaning && text.match(/Cost of Regular Cleaning Service:\s*(?:(\d+)\s*Visits?\s*per\s*(Week|Fortnight)\b)?[^$]{0,80}?\$([\d,.]+)\s*\+?\s*gst\s*per\s*(week|fortnight)/i);
  if (regular) {
    const visits = regular[1] ? parseInt(regular[1], 10) : 0;
    const per = regular[4].toLowerCase();
    const amount = parseFloat(regular[3].replace(/,/g, ""));
    const monthly = parseFloat(((amount * (per === "fortnight" ? 26 : 52)) / 12).toFixed(2));
    const DAYS: [RegExp, string][] = [[/\bmon(day)?\b/i, "Mon"], [/\btue(s(day)?)?\b/i, "Tue"], [/\bwed(nesday)?\b/i, "Wed"], [/\bthu(r(s(day)?)?)?\b/i, "Thu"], [/\bfri(day)?\b/i, "Fri"], [/\bsat(urday)?\b/i, "Sat"], [/\bsun(day)?\b/i, "Sun"]];
    const after = text.slice(regular.index ?? 0, (regular.index ?? 0) + 600);
    const dayLine = after.split(/\n/).find((l) => /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b\s*[–—-]\s*\d/i.test(l)) ?? "";
    const days = DAYS.filter(([re]) => re.test(dayLine)).map(([, d]) => d);
    const head = visits ? `Cleaning Services | ${visits} Visits per ${per === "fortnight" ? "fortnight" : "week"}` : `${per === "fortnight" ? "Fortnightly" : "Weekly"} Cleaning`;
    lineItems.push({
      id: String(idCounter++),
      itemCode: "Cleaning",
      description: [head, days.join(", "), `${amount.toFixed(2)} per ${per}`, `${monthly.toFixed(2)} per month`].filter(Boolean).join("\n"),
      quantity: 1,
      unitAmount: monthly,
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: per === "fortnight" ? "Fortnightly" : "Weekly",
      perServiceAmount: amount,
    });
  }

  const fortnightlyCleaning = text.match(/Cost of Fortnightly Cleaning Service:\s*\$([\d.]+)/);
  if (fortnightlyCleaning) {
    const amount = parseFloat(fortnightlyCleaning[1]);
    const monthly = parseFloat(((amount * 26) / 12).toFixed(2));
    lineItems.push({
      id: String(idCounter++),
      itemCode: "Cleaning",
      description: `Fortnightly Cleaning\nW1, W2\n${amount.toFixed(2)} per service\n${monthly.toFixed(2)} per month`,
      quantity: 1,
      unitAmount: monthly,
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: "Fortnightly",
      perServiceAmount: amount,
    });
  }

  const binsWeekly = text.match(/Cost of Weekly Bin[s]? Service:\s*\$([\d,.]+)/i);
  const binsFortnightly = text.match(/Cost of Fortnightly Bin[s]? Service:\s*\$([\d,.]+)/i);
  const binsGeneric = text.match(/Cost of (?:Weekly|Fortnightly) Bin[s]? Servic[^\n]*?\$([\d,.]+)\+?gst\s*per\s*(week|fortnight)/i);
  
  const binMatch = binsWeekly || binsFortnightly || binsGeneric;
  if (binMatch) {
    const amount = parseFloat(binMatch[1].replace(/,/g, ''));
    const isFortnightly = binsFortnightly !== null || (binsGeneric && binsGeneric[2] === 'fortnight');
    const multiplier = isFortnightly ? 26 : 52;
    const monthly = parseFloat(((amount * multiplier) / 12).toFixed(2));
    const freqLabel = isFortnightly ? "Fortnightly" : "Weekly";

    const binScheduleMatch = text.match(/[*]?Bins?\s*out[\/\\]in[-–—:.\s]*([^\n*]+)/i);
    const binSchedule = binScheduleMatch ? `Bins out/in- ${binScheduleMatch[1].trim()}` : "Bins out/in";

    const binWashMatch = text.match(/[*]?((?:Fortnightly|Weekly|Monthly)?\s*(?:Bins?\s*)?wash\s*&?\s*disinfect\s*clean)/i);
    const binWash = binWashMatch ? binWashMatch[1].trim() : "Weekly bins wash & disinfect clean";

    let binDetailStr = "";
    const binDetailMatch = text.match(/(\d+)\s*Units?\s*[|,]?\s*((?:[RYGBPW][-\s]*\d+\s*\(\d+L?\)\s*[|,&\s]*)+)/i);
    const binDetailAlt = text.match(/((?:[RYGBPW][-\s]*\d+\s*\(\d+L?\)\s*[|,&\s]*)+)\s*[|,]?\s*(\d+)\s*Units?/i);
    if (binDetailMatch) {
      const unitCount = binDetailMatch[1];
      const colorsRaw = binDetailMatch[2];
      binDetailStr = formatBinColors(colorsRaw, unitCount);
    } else if (binDetailAlt) {
      const colorsRaw = binDetailAlt[1];
      const unitCount = binDetailAlt[2];
      binDetailStr = formatBinColors(colorsRaw, unitCount);
    }

    const descParts = ["Bin management", binSchedule, binWash];
    if (binDetailStr) descParts.push(binDetailStr);
    const perLabel = isFortnightly ? "per fortnight" : "per week";
    descParts.push(`${amount.toFixed(2)} ${perLabel}`);
    descParts.push(`${monthly.toFixed(2)} per month`);

    lineItems.push({
      id: String(idCounter++),
      itemCode: "BM",
      description: descParts.join('\n'),
      quantity: 1,
      unitAmount: monthly,
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: freqLabel,
      perServiceAmount: amount,
    });
  }

  // "Cost of 6-Monthly Bins Wash Service: $78.00+gst per service / $156.00= …" (owner, 14 Dec 2026: it was left out).
  // Also Quarterly / Monthly / Annual / N-Monthly. Charged per month = per service x visits a year / 12.
  const binWashSvc = text.match(/Cost of ((\d+)\s*[- ]?\s*Monthly|Quarterly|Monthly|Annual|Yearly|Bi-?annual|Half[- ]?yearly)\s*Bins?\s*Wash(?:\s*(?:&|and)\s*Disinfect)?\s*(?:Clean(?:ing)?\s*)?Service[^$]{0,40}?\$([\d,.]+)\s*\+?\s*gst\s*per\s*(?:service|clean|visit)/i);
  if (binWashSvc) {
    const per = parseFloat(binWashSvc[3].replace(/,/g, ""));
    const word = binWashSvc[1].toLowerCase();
    const n = binWashSvc[2] ? parseInt(binWashSvc[2], 10) : 0;
    const visits = n ? Math.max(1, Math.round(12 / n)) : /quarter/.test(word) ? 4 : /^monthly/.test(word) ? 12 : /annual|yearly/.test(word) && !/bi|half/.test(word) ? 1 : 2;
    const label = n ? `${n}-Monthly` : binWashSvc[1].replace(/\s+/g, " ").replace(/^./, (c) => c.toUpperCase());
    const monthly = parseFloat(((per * visits) / 12).toFixed(2));
    let detail = "";
    const dm = text.match(/(\d+)\s*Units?\s*[|,]?\s*(?:Bins?:?\s*)?((?:[RYGBPW][-\s]*\d+\s*\(\d+L?\)\s*[|,&\s]*)+)/i);
    if (dm) detail = formatBinColors(dm[2], dm[1]);
    lineItems.push({
      id: String(idCounter++),
      itemCode: "BM",
      description: [`${label} Bins wash & disinfect clean`, detail, `${per.toFixed(2)} per service`, `${monthly.toFixed(2)} per month`].filter(Boolean).join("\n"),
      quantity: 1,
      unitAmount: monthly,
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: "Custom",
      perServiceAmount: per,
    });
  }

  const gardenVisits = text.match(/Cost of (\d+)\s*visits?\s*per\s*annum\s*Garden\s*(?:Maintenance)?[:\s(]*[^$]*?\$([\d,.]+)/i);
  const gardenFreq = text.match(/Cost of (Weekly|Fortnightly|Monthly|Quarterly)\s*Garden\s*(?:Maintenance)?[:\s(]*[^$]*?\$([\d,.]+)/i);
  const gardenNMonthly = text.match(/Cost of (\d+)\s*monthly\s*Garden\s*(?:Maintenance)?[:\s(]*[^$]*?\$([\d,.]+)/i);
  const gardenGeneric = text.match(/Garden\s*(?:Maintenance|maintenance)[^\n]*?\$([\d,.]+)\+?gst\s*per\s*(service|visit|week|fortnight|month)/i);

  if (gardenVisits || gardenFreq || gardenNMonthly || gardenGeneric) {
    let perServiceAmount: number;
    let monthly: number;
    let freqDesc: string;

    if (gardenVisits) {
      const visits = parseInt(gardenVisits[1]);
      perServiceAmount = parseFloat(gardenVisits[2].replace(/,/g, ''));
      monthly = parseFloat(((perServiceAmount * visits) / 12).toFixed(2));
      freqDesc = `${visits} visits per annum`;
    } else if (gardenNMonthly) {
      const nMonths = parseInt(gardenNMonthly[1]);
      perServiceAmount = parseFloat(gardenNMonthly[2].replace(/,/g, ''));
      const visitsPerYear = Math.floor(12 / nMonths);
      monthly = parseFloat(((perServiceAmount * visitsPerYear) / 12).toFixed(2));
      freqDesc = `${nMonths} monthly`;
    } else if (gardenFreq) {
      const freq = gardenFreq[1].toLowerCase();
      perServiceAmount = parseFloat(gardenFreq[2].replace(/,/g, ''));
      if (freq === 'weekly') {
        monthly = parseFloat(((perServiceAmount * 52) / 12).toFixed(2));
        freqDesc = "Weekly";
      } else if (freq === 'fortnightly') {
        monthly = parseFloat(((perServiceAmount * 26) / 12).toFixed(2));
        freqDesc = "Fortnightly";
      } else if (freq === 'quarterly') {
        monthly = parseFloat(((perServiceAmount * 4) / 12).toFixed(2));
        freqDesc = "Quarterly";
      } else {
        monthly = perServiceAmount;
        freqDesc = "Monthly";
      }
    } else {
      perServiceAmount = parseFloat(gardenGeneric![1].replace(/,/g, ''));
      const unit = gardenGeneric![2].toLowerCase();
      if (unit === 'week') {
        monthly = parseFloat(((perServiceAmount * 52) / 12).toFixed(2));
      } else if (unit === 'fortnight') {
        monthly = parseFloat(((perServiceAmount * 26) / 12).toFixed(2));
      } else if (unit === 'month') {
        monthly = perServiceAmount;
      } else {
        monthly = perServiceAmount;
      }
      freqDesc = unit.charAt(0).toUpperCase() + unit.slice(1);
    }

    const gardenSchedules: string[] = [];
    const scheduleRegex = /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[^\n]*(?:visits?\)?))/gi;
    let scheduleMatch;
    while ((scheduleMatch = scheduleRegex.exec(text)) !== null) {
      gardenSchedules.push(scheduleMatch[1].trim());
    }
    const scheduleStr = gardenSchedules.length > 0
      ? gardenSchedules.join("\n")
      : "";

    let desc = `Garden Maintenance\n${freqDesc}`;
    if (scheduleStr) desc += `\n${scheduleStr}`;
    desc += `\n${perServiceAmount.toFixed(2)} per service\n${monthly.toFixed(2)} per month`;

    lineItems.push({
      id: String(idCounter++),
      itemCode: "Gardening",
      description: desc,
      quantity: 1,
      unitAmount: monthly,
      accountCode: "212",
      taxType: "OUTPUT",
      frequency: "Custom",
      perServiceAmount: perServiceAmount,
    });
  }

  const additionalCostRegex = /\*?\s*(?:Additional)\s+cost\s+(?:of|for)\s+([\s\S]+?)(?:Total\s+)?\$([\d,]+(?:\.\d{2})?)\s*\+?\s*(?:gst|GST)/gi;
  let addMatch;
  while ((addMatch = additionalCostRegex.exec(text)) !== null) {
    const addDesc = addMatch[1].replace(/[\n\r]+/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/[,;:\s]+$/, '').replace(/\(Photo.*$/i, '').replace(/\(.*$/, '').trim();
    const addAmount = parseFloat(addMatch[2].replace(/,/g, ''));
    if (addAmount > 0) {
      let addItemCode = "Cleaning";
      let addAccountCode = "200";
      if (/garden|turf|lawn|mow|prun|landscap|gravel|plant|weed|mat/i.test(addDesc)) {
        addItemCode = "Gardening";
        addAccountCode = "212";
      }
      lineItems.push({
        id: String(idCounter++),
        itemCode: addItemCode,
        description: addDesc,
        quantity: 1,
        unitAmount: parseFloat(addAmount.toFixed(2)),
        accountCode: addAccountCode,
        taxType: "OUTPUT",
        frequency: "One-off",
        perServiceAmount: parseFloat(addAmount.toFixed(2)),
      });
    }
  }

  const extraInitialRegex = /\*\s*An\s+extra\s+initial\s+([\s\S]+?)charge\s+of\s+\$([\d,]+(?:\.\d{2})?)\s*\+?\s*(?:gst|GST)/gi;
  let extraMatch;
  while ((extraMatch = extraInitialRegex.exec(text)) !== null) {
    const extraDesc = extraMatch[1].replace(/[\n\r]+/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/is\s+required\s+upon\s+commencement.*$/i, '').replace(/,\s*which\s+will\s+incur\s+a\s*$/i, '').trim();
    const extraAmount = parseFloat(extraMatch[2].replace(/,/g, ''));
    if (extraAmount > 0) {
      const isDuplicate = lineItems.some(li => Math.abs(li.unitAmount - extraAmount) < 0.01);
      if (!isDuplicate) {
        let extraItemCode = "Cleaning";
        let extraAccountCode = "200";
        if (/garden|turf|lawn|mow|prun|landscap|palm|tree|trim|cleanup|clean.?up|weed/i.test(extraDesc)) {
          extraItemCode = "Gardening";
          extraAccountCode = "212";
        }
        lineItems.push({
          id: String(idCounter++),
          itemCode: extraItemCode,
          description: extraDesc,
          quantity: 1,
          unitAmount: parseFloat(extraAmount.toFixed(2)),
          accountCode: extraAccountCode,
          taxType: "OUTPUT",
          frequency: "One-off",
          perServiceAmount: parseFloat(extraAmount.toFixed(2)),
        });
      }
    }
  }

  if (lineItems.length === 0) {
    const jobDescMatch = text.match(/Job\s+Description\s+and\s+Cost:\s*(.+?)(?:\n|$)/i);
    if (jobDescMatch) {
      const jobDesc = jobDescMatch[1].trim();
      const totalExGst = text.match(/=\s*\$([\d,]+(?:\.\d{2})?)\s*\+?\s*GST/i);
      const totalIncGst = text.match(/\(\+?\$?([\d,]+(?:\.\d{2})?)\s*inc\s*GST\)/i);
      const amount = totalExGst
        ? parseFloat(totalExGst[1].replace(/,/g, ''))
        : totalIncGst
          ? parseFloat(totalIncGst[1].replace(/,/g, '')) / 1.1
          : 0;

      if (amount > 0) {
        let itemCode = "Cleaning";
        let accountCode = "200";
        if (/garden|turf|lawn|mow|prun|landscap/i.test(jobDesc)) {
          itemCode = "Gardening";
          accountCode = "212";
        }

        lineItems.push({
          id: String(idCounter++),
          itemCode,
          description: unitNumber ? `${unitNumber} - ${jobDesc}` : jobDesc,
          quantity: 1,
          unitAmount: parseFloat(amount.toFixed(2)),
          accountCode,
          taxType: "OUTPUT",
          frequency: "One-off",
          perServiceAmount: parseFloat(amount.toFixed(2)),
        });
      }
    }

    if (lineItems.length === 0) {
      const costOfMatch = text.match(/(?:Total\s+)?Cost\s+of\s+(.+?):\s*\$([\d,]+(?:\.\d{2})?)\s*\+?\s*gst/i);
      if (costOfMatch) {
        const desc = costOfMatch[1].trim();
        const amount = parseFloat(costOfMatch[2].replace(/,/g, ''));
        if (amount > 0) {
          let itemCode = "Cleaning";
          let accountCode = "200";
          if (/garden|turf|lawn|mow|prun|landscap/i.test(desc)) {
            itemCode = "Gardening";
            accountCode = "212";
          }

          let fullDesc = unitNumber ? `${unitNumber} - ${desc}` : desc;

          const detailMatch = text.match(/\*?The\s+quote\s+includes\s+([\s\S]+?)(?:\.\s*$|\.\s*\n)/im);
          if (detailMatch) {
            fullDesc += `\n${detailMatch[1].trim()}`;
          }

          if (!detailMatch) {
            const lines = text.split(/\r?\n/);
            const costLineIdx = lines.findIndex(l => /(?:Total\s+)?Cost\s+of/i.test(l));
            if (costLineIdx > 0) {
              const detailLines: string[] = [];
              let emptyCount = 0;
              for (let i = costLineIdx - 1; i >= 0; i--) {
                const line = lines[i].trim();
                if (!line) { emptyCount++; if (emptyCount >= 3) break; continue; }
                emptyCount = 0;
                if (/^SP\s*\d+/i.test(line)) break;
                if (/^c\s*\/\s*[-o]/i.test(line)) break;
                if (/^Contact:|^Client:|^ABN\s*:|^www\./i.test(line)) break;
                if (/^Timeless\s+Commercial|^SOR\s+Services/i.test(line)) break;
                if (/^Dear\s|^To\s|^From\s|^Date:/i.test(line)) break;
                if (/^Quote\s*(?:No|#)/i.test(line)) break;
                if (/^\*?quotation|^\*?this\s+quote|^Passion\s+for/i.test(line)) continue;
                detailLines.unshift(line.replace(/^\*\s*/, '').replace(/^[•-]\s*/, ''));
              }
              for (let i = costLineIdx + 1; i < lines.length; i++) {
                const line = lines[i].trim();
                if (!line) continue;
                if (/^\*?quotation|^\*?this\s+quote\s+is\s+valid|^\*?acceptance/i.test(line)) break;
                if (/^Regards|^Kind\s+Regards|^Thank\s+you/i.test(line)) break;
                detailLines.push(line.replace(/^\*\s*/, '').replace(/^[•-]\s*/, ''));
              }
              if (detailLines.length > 0) {
                fullDesc += '\n' + detailLines.join('\n');
              }
            }
          }

          lineItems.push({
            id: String(idCounter++),
            itemCode,
            description: fullDesc,
            quantity: 1,
            unitAmount: parseFloat(amount.toFixed(2)),
            accountCode,
            taxType: "OUTPUT",
            frequency: "One-off",
            perServiceAmount: parseFloat(amount.toFixed(2)),
          });
        }
      }
    }

    if (lineItems.length === 0) {
      const genericAmounts = Array.from(text.matchAll(/\$([\d,]+(?:\.\d{2})?)\s*\+?\s*(?:gst|GST)/gi));
      if (genericAmounts.length > 0) {
        const lastAmount = genericAmounts[genericAmounts.length - 1];
        const amount = parseFloat(lastAmount[1].replace(/,/g, ''));
        if (amount > 0) {
          // 붙여 넣은 글 자체가 작업 내용이다 ("Three letterbox broken repaired / $250+GST").
          // 금액 줄·인사말·서명을 뺀 나머지 줄을 설명으로 쓰고, 남는 게 없을 때만 "Service as quoted".
          const detail = genericDetailLines(text).join('\n');
          const base = detail || "Service as quoted";
          lineItems.push({
            id: String(idCounter++),
            itemCode: "Cleaning",
            description: unitNumber && !detail ? `${unitNumber} - ${base}` : base,
            quantity: 1,
            unitAmount: parseFloat(amount.toFixed(2)),
            accountCode: "200",
            taxType: "OUTPUT",
            frequency: "One-off",
            perServiceAmount: parseFloat(amount.toFixed(2)),
          });
        }
      }
    }
  }

  appendDateCodeAndSeparator(lineItems);

  return {
    spNumber,
    address,
    strataManager,
    companyName,
    email,
    emailFromAccounts,
    quoteNumber,
    teamCode,
    quoteDate,
    lineItems,
  };
}

/** "65.62 per service" → "65.62 / service" in the line descriptions (owner, 12 Nov 2026); "3 Visits per week" stays. */
export function slashRates(d: ParsedQuoteData): ParsedQuoteData {
  for (const li of d.lineItems) li.description = li.description.replace(/(\d)\s+per\s+(service|week|fortnight|month|clean|visit|day)\b/gi, "$1 / $2");
  return d;
}

export async function parseQuoteDocument(buffer: Buffer, mimetype: string, filename: string = ""): Promise<ParsedQuoteData> {
  return slashRates(await parseQuoteDocumentRaw(buffer, mimetype, filename));
}

async function parseQuoteDocumentRaw(buffer: Buffer, mimetype: string, filename: string): Promise<ParsedQuoteData> {
  const extractor = getTextExtractor(mimetype, filename);
  const text = await extractor(buffer);

  if (isStantonHillierParkerWorkOrder(text)) {
    return parseStantonHillierParkerWorkOrder(text);
  }
  if (isSmataFormat(text)) {
    return parseSmataQuote(text);
  }
  if (isTeamForceFormat(text)) {
    return parseTeamForceQuote(text);
  }

  return parseFromText(text);
}

/** 짧은 견적 글에서 작업 설명 줄만 고른다: 금액만 있는 줄, 인사말, 서명, 주소/SP 줄은 뺀다. 최대 12줄. */
export function genericDetailLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim().replace(/^[\*•\-]\s*/, '');
    if (!line) continue;
    if (/^\$?[\d,]+(?:\.\d{2})?\s*\+?\s*(?:gst|GST)?\s*$/.test(line)) continue;          // "$250+GST", "250"
    if (/^(?:total|price|cost|amount|quote)\s*[:=-]?\s*\$?[\d,]+/i.test(line)) continue;      // "Total: $250 + GST"
    if (/^(?:hi|hello|dear)\b/i.test(line)) continue;
    if (/^(?:regards|kind regards|thanks?|thank you|cheers)\b/i.test(line)) break;
    if (/^SP\s*\d+/i.test(line) || /^(?:contact|client|email|phone|mobile|abn|date|quote\s*(?:no|#))\s*[:#]/i.test(line)) continue;
    // 금액이 줄 끝에 붙어 있으면 금액만 떼고 설명은 남긴다: "three letterbox repaired $250+GST"
    line = line.replace(/\s*[-:–]?\s*\$[\d,]+(?:\.\d{2})?\s*\+?\s*(?:gst|GST)?\s*$/i, '').trim();
    if (!line) continue;
    out.push(line);
    if (out.length >= 12) break;
  }
  return out;
}


export async function parseQuoteText(text: string): Promise<ParsedQuoteData> {
  return slashRates(parseQuoteTextRaw(text));
}

function parseQuoteTextRaw(text: string): ParsedQuoteData {
  if (isStantonHillierParkerWorkOrder(text)) {
    return parseStantonHillierParkerWorkOrder(text);
  }
  if (isSmataFormat(text)) {
    return parseSmataQuote(text);
  }
  if (isTeamForceFormat(text)) {
    return parseTeamForceQuote(text);
  }
  return parseFromText(text);
}
