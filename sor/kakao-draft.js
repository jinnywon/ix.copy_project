"use strict";

const contactLabels = {
  internal: /(?:internal|sub)[ -]?(?:manager|contact|team|company|email)(?:\s+(?:name|email))?|(?:내부|서브)\s*(?:팀|담당자?|매니저)(?:\s*(?:이메일|메일|이름))?/i,
  strata_email: /(?:(?:strata(?:\s+manager)?|manager|contact)\s+)?e-?mail(?:\s+address)?|(?:(?:스트라타\s*)?(?:매니저|담당자)\s*)?(?:이메일|메일)(?:\s*주소)?/i,
  strata_company: /(?:strata\s+)?company(?:\s+name)?|strata\s+agency|(?:스트라타\s*)?(?:관리\s*)?(?:회사명?|업체명)|관리사무소/i,
  strata_manager: /strata\s+manager(?:\s+name)?|(?:담당\s*)?(?:스트라타|스트래타)\s*(?:매니저|담당자)(?:\s*(?:이름|성명))?/i,
};
const contactNames = Object.values(contactLabels).map(label => label.source).join("|");
const requestLabels = /현장(?:명|\s*주소)?|주소|site|address|서비스|작업\s*종류|service|(?:(?:견적|작업|방문|점검|발송|승인|환불|해지)\s*)?(?:접수일|요청일)|received(?:\s+date)?|date\s+received|request\s+date/i;
const quoteNumberLabel = /견적\s*번호|(?:quote|quotation)\s*(?:number|no\.?|#)/i;
const referenceLabel = "(?:previous|prior|old|original|reference|이전|기존|참고)\\s*(?:" + quoteNumberLabel.source + ")";
const referenceNumber = new RegExp("^" + referenceLabel + "(?=\\s|:|$)", "i");
const statedQuoteNumber = new RegExp("^(?:" + quoteNumberLabel.source + ")(?:\\s*:\\s*|\\s+)(.+)$", "i");
const labelledColumn = new RegExp("(?:^|[\\s,;|]+)((?:" + contactNames + "|" + referenceLabel + "|" + quoteNumberLabel.source + "|" + requestLabels.source + ")\\s*:)", "gi");
const contactPatterns = Object.entries(contactLabels).map(([field, label]) =>
  [field, new RegExp("^(?:" + label.source + ")\\s*:\\s*(.*)$", "i")]);
const emailAddress = /^[\w.!#$%&'*+/=?^_\x60{|}~-]+@[\w-]+(?:\.[\w-]+)+$/i;

function readChatContact(line, contacts, uncertain, allowBareEmail) {
  for (const [field, pattern] of contactPatterns) {
    const match = line.match(pattern);
    if (!match) continue;
    if (field === "internal") return true;
    if (field === "strata_email" && !allowBareEmail && !/^(?:strata|스트라타)/i.test(line)) return true;
    let value = match[1].trim();
    if (field === "strata_manager") {
      const mailbox = value.match(/^([^<>@()]+?)\s*(?:<([^<>]+)>|\(([^()]+)\))$/);
      if (mailbox) {
        const address = (mailbox[2] || mailbox[3]).trim();
        contacts.strata_email.add(emailAddress.test(address) ? address : "");
        value = mailbox[1].trim();
      }
    }
    const multiple = /[/;]|(?:\s+or\s+)|또는|혹은/i.test(value) ||
      (field === "strata_manager" && /\s(?:and|&|및)\s/i.test(value));
    if (multiple || uncertain.test(value) || (field === "strata_email" ? !emailAddress.test(value) : value.includes("@"))) {
      value = "";
    }
    contacts[field].add(value);
    return true;
  }
  if (allowBareEmail && emailAddress.test(line)) {
    contacts.strata_email.add(line);
    return true;
  }
  return false;
}

// One pasted request produces one editable draft. Only explicit request dates
// can become a received date; chat timestamps and work schedules are separate.
function parseChatQuote(text) {
  const codes = new Map();
  const numbers = new Set();
  const addresses = new Set();
  const services = new Set();
  const dates = new Set();
  const contacts = { strata_company: new Set(), strata_manager: new Set(), strata_email: new Set() };
  const sp = /\bSP[\s#-]*(?:DEMO[- ])?\d+\b/i;
  const uncertain = /미정|미확정|모름|확인\s*(?:중|필요|후)|알\s*수\s*없|미입력|추후|보류|^(?:없음|모름|무|[-?]+)$|\b(?:unknown|tbc|tbd|pending|n\/a)\b/i;
  const street = /^(?:unit\s+)?\d[\w/-]*(?:\s*[-/]\s*\d+)?\s+[\w '’-]+\s(?:st(?:reet)?|rd|road|ave(?:nue)?|ln|lane|dr(?:ive)?|p(?:l|lace)|parade|pde|cres(?:cent)?|way|ct|court)\b[.,\s\w'-]*$/i;
  const normalised = text.normalize("NFKC");
  const allowBareEmail = !contactLabels.internal.test(normalised);
  for (const raw of requestBodyLines(normalised).split(/\r?\n/)) {
    const body = raw.trim()
      .replace(/^\[[^\]\n]+\]\s*\[(?:오[전후]\s*|[AP]M\s*)?\d{1,2}:\d{2}(?:\s*[AP]M)?\]\s*/i, "")
      .replace(/^\d{4}[년./-].*?(?:오[전후]\s*)?\d{1,2}:\d{2},\s*[^:]+:\s*/, "");
    const segments = body.replace(labelledColumn, "\n$1")
      .replace(/[\s,;|]+(견적\s*(?:요청일|접수일)(?:은|는)?\s*(?=\d))/g, "\n$1");
    for (const part of segments.split("\n")) {
      const line = part.trim();
      if (!line) continue;
      if (readChatContact(line, contacts, uncertain, allowBareEmail)) continue;
      if (referenceNumber.test(line)) continue;
      const numbered = line.match(statedQuoteNumber) || line.match(/^(?:quote|quotation)\s*#\s*([\w./-]+)$/i);
      if (numbered) {
        const value = numbered[1].trim();
        numbers.add(!uncertain.test(value) && /^[\w./-]+$/.test(value) ? value : "");
        continue;
      }
      const statedSite = line.match(/^(?:현장(?:명|\s*주소)?|주소|site|address)\s*:\s*(.+)$/i);
      const location = statedSite ? statedSite[1].trim() : line;
      const siteIds = [...location.matchAll(new RegExp(sp, "gi"))];
      for (const match of siteIds) {
        const key = match[0].toUpperCase().replace(/[\s#-]/g, "");
        if (!codes.has(key)) codes.set(key, match[0]);
      }
      if (codes.size > 1) return { ambiguousSite: true };
      if (siteIds.length) {
        const start = siteIds[0].index;
        const tail = location.slice(start + siteIds[0][0].length);
        const address = tail.match(/^\s*\(([^()]+)\)/);
        const rest = tail.trim().replace(/^[-·,]\s*/, "");
        const name = address ? address[1].trim() : street.test(rest) ? rest : "";
        if (name && !uncertain.test(name)) addresses.add(name);
      } else if ((statedSite || street.test(location)) && !uncertain.test(location)) {
        addresses.add(location);
      }

      // Ignore service-like words in a site name or chat sender's name.
      if (!statedSite) {
        const request = line.replace(/^\s*SP[\s#-]*(?:DEMO[- ])?\d+\s*(?:\([^)]*\))?\s*/i, "");
        const service = chatService(request);
        if (service !== null) services.add(service);
      }
      const received = chatRequestDate(line);
      if (received !== null) dates.add(received);
    }
  }
  if (addresses.size > 1) return { ambiguousSite: true };
  const only = (values, limit = Infinity) => {
    if (values.size !== 1) return "";
    const [value] = values;
    return value.length <= limit ? value : "";
  };
  const code = [...codes.values()][0] || "";
  const address = only(addresses);
  const site = code && address ? code + " (" + address + ")" : code || address;
  return { site: site.length <= 300 ? site : "", number: only(numbers, 80), service: only(services), received_date: only(dates),
    strata_company: only(contacts.strata_company, 250), strata_manager: only(contacts.strata_manager, 120),
    strata_email: only(contacts.strata_email, 254) };
}

function chatService(line) {
  const label = /^(?:서비스|작업\s*종류|service)\s*:\s*/i;
  const subject = line.replace(label, "");
  if (label.test(line) && /^both$/i.test(subject)) return "Cleaning + Gardening";
  const cleaning = /청소|클리닝|\bcleaning\b/i;
  const gardening = /정원(?:\s*관리)?|가드닝|조경|\bgardening\b/i;
  const clean = cleaning.test(subject);
  const garden = gardening.test(subject);
  if (!clean && !garden) return label.test(line) ? "" : null;
  if (/제외|취소|아니|아닌|말고|미정|또는|혹은|불필요|기존|\b(?:not|no|except|cancel\w*|or|maybe|excluding|previous)\b/i.test(subject)) return "";
  if (subject.includes("?") && !/견적|quote|quotation/i.test(subject)) return "";
  if (!label.test(line) && !/견적|quote|quotation/i.test(subject) &&
      !/^(?:청소|클리닝|정원(?:\s*관리)?|조경|가드닝|cleaning|gardening)$/i.test(subject)) return null;
  if (clean && garden) return "Cleaning + Gardening";
  return clean ? "Cleaning" : "Gardening";
}

function chatRequestDate(line) {
  const role = /^(?:(?:견적|메일|이메일)?\s*(?:접수일|수신일)(?:자)?|(?:email\s+)?(?:received(?:\s+date)?|date\s+received))(?:은|는)?\s*[:=]?\s*/i;
  if (!role.test(line)) return null;
  let value = line.replace(role, "");
  value = value.replace(/(?:입니다|이에요|예요)?[.!]?\s*$/, "").trim();
  return parseQuoteDate(value);
}

function parseQuoteDate(value) {
  const iso = value.match(/^(\d{4})\s*([-./])\s*(\d{1,2})\s*\2\s*(\d{1,2})$/);
  const ko = value.match(/^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일$/);
  const au = value.match(/^(\d{1,2})([-/])(\d{1,2})\2(\d{4})$/);
  let parts;
  if (iso) parts = [iso[1], iso[3], iso[4]];
  else if (ko) parts = ko.slice(1);
  else if (au) parts = [au[4], au[3], au[1]];
  else return "";
  const [year, month, day] = parts.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return "";
  return [parts[0], String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}

// In a client request the issuer, recipient and site contact occupy different
// columns. Read the labelled site and request fields, keeping the other roles separate.
function parseClientQuotationRequest(text) {
  if (!text || !/client quotation request|this is a request for a quotation only/i.test(text)) return null;
  if (!/Q\.?\s*R\.?\s*(?:No\b|Issue Date)|Client Address and Contact Details/i.test(text)) return null;
  const body = text.normalize("NFKC").replace(/[^\S\n]+/g, " ");
  const values = pattern => new Set(Array.from(body.matchAll(pattern), match => match[1].trim()));
  const single = set => set.size === 1 ? [...set][0] : "";
  const numbers = values(/^[ \t]*Q\.?\s*R\.?\s*No\b\.?[ :]*(?=[A-Z0-9/-]*\d)([A-Z0-9][A-Z0-9/-]{0,79})(?=\s|$)/gim);
  const plans = values(/\bStrata Plan (?:No\.?|Number)\s*:?\s*(\d+)\b/gi);
  if (numbers.size > 1 || plans.size > 1) return { ambiguousRequest: true };
  const addresses = new Set();
  for (const section of body.matchAll(/Client Address and Contact Details([\s\S]*?)(?=Special Instructions|This is a Request for a Quotation|$)/gi)) {
    for (const match of section[1].matchAll(/^[ \t]*Address[ \t]*:[ \t]*([^\n]+)/gim)) {
      // OCR can put the right-hand contact column on the same line.
      const address = match[1].split(/\b(?:Email|Phone|Site Contact Person)\s*:/i)[0].trim().replace(/[,\s]+$/, "");
      if (address) addresses.add(address);
    }
  }
  if (addresses.size > 1) return { ambiguousSite: true };
  const plan = single(plans), address = single(addresses);
  const site = plan ? "SP " + plan + (address ? " (" + address + ")" : "") : address;
  const headings = values(/This is a Request for a Quotation only\s*\n[ \t]*([^\n]+)/gi);
  const heading = single(headings);
  let service = "";
  if (/^(?:garden maintenance|garden(?:ing)?(?:\s*(?:&|and)\s*plants)?)$/i.test(heading)) service = "Gardening";
  if (/^(?:(?:carpet|common (?:area|property)) )?cleaning$/i.test(heading)) service = "Cleaning";
  return {
    site: site.length <= 300 ? site : "", service, request_number: single(numbers),
  };
}

function requestBodyLines(text) {
  return text.split(/^(?:kind regards|best regards|regards|cheers|warm regards|thanks and regards|--|ABN\s*[:#]?\s*\d)[^\n]*$/im, 1)[0];
}
