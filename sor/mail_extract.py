"""Extract one candidate from a mail thread and its documents without crossing source boundaries."""
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from quote_options import COMBINED, canonical_service


def key(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def unique(values):
    return list({key(v): v.strip() for v in values if v.strip()}.values())


def labels(text, names):
    return unique(re.findall(r"^(?:" + names + r")[ \t]*[:：][ \t]*([^\n]+)$", text, re.I | re.M))


# Do not search legal footers, supplier addresses or sign-offs for evidence of a request.
SIGNOFF = re.compile(
    r"^(?:(?:kind regards|best regards|warm regards|regards|cheers|thanks and regards|"
    r"yours sincerely|many thanks)\b|(?:thank you|thanks)[!., ]*$|--\s*$|"
    r"disclaimer\b|confidentiality notice\b|sent from my\b|ABN\s*[:#]?\s*\d|감사합니다)", re.I | re.M)
# Retain the sender field label, so a company name is never mistaken for work.
FORWARD = re.compile(r"^(?=(?:from|보낸 사람)\s*:)", re.I | re.M)
INTENT = re.compile(
    r"\b(?:quotes?|quotations?|rfq|pricing|estimates?)\b|견적|"
    r"\b(?:price|cost|rates?)\s+(?:for|of|to|on)\b|"
    r"\b(?:how much (?:would|will|do|does|for)|(?:what (?:would|will|is)|please|could you|can you|would you|need|request)"
    r"[^\n.!?]{0,65}\b(?:price|rates?|cost|charge|fees?|costing)\b)|\bQR\d{4,}\b", re.I)
REQUEST = re.compile(
    r"\b(?:rfq|(?:quote|quotation|pricing|price|estimate)\s+request|request(?:ing)? (?:for )?(?:a |an )?"
    r"(?:quote|quotation|estimate|pricing|price)|how much|"
    r"(?:can|could|would) you\b[^\n.!?]{0,90}\b(?:quot(?:e|ation)|estimat[e]|price|pricing|charge|cost|rates?|fees?)|"
    r"(?:please|need|seeking|like|looking for|what (?:would|will|is))\b[^\n.!?]{0,75}"
    r"\b(?:quot(?:e|ation)|estimate|price|pricing|charge|cost|rates?|fees?)|"
    r"(?:quote|quotation|estimate|price|pricing|cost|rates?) (?:for|to|on))\b|견적.{0,20}(?:요청|부탁|문의)", re.I)
FOLLOW_UP = re.compile(
    r"\b(?:approved|accepted|declined|rejected|cancell?(?:ed|ation)?|withdrawn|disregard|"
    r"do not (?:quote|proceed)|no (?:quote|quotation) (?:required|needed)|"
    r"resend|reminder|follow[- ]?up|following up|already sent|previous quote|attached (?:is )?(?:our|your) quote|"
    r"(?:revised|updated|amended) (?:quote|quotation)|"
    r"(?:no|without|exclude|excluding) (?:any )?(?:cleaning|gardening|mowing))\b"
    r"|승인|견적\s*취소|재전송", re.I)
PLAN = re.compile(r"\b(?:SP|strata\s+plan(?:\s+(?:no\.?|number))?|plan number)\s*[:#-]?\s*(\d{1,9})\b", re.I)
STREET = re.compile(
    r"(?<![\w/-])\d{1,5}[a-z]?(?:[-/]\d{1,5}[a-z]?)*\s+"
    r"(?:[a-z][a-z.'’-]*\s+){1,6}?(?:street|st|road|rd|avenue|ave|way|drive|dr|lane|ln|"
    r"court|ct|place|pl|parade|pde|crescent|cres|terrace|tce|boulevard|blvd|highway|hwy|circuit|cct|close|cl)\b", re.I)
NON_SITE = re.compile(
    r"\b(?:billing|invoice|supplier|office|postal|ABN|ACN|p\.?\s*o\.?\s*box|suite|fax|tel|phone|mobile)\b|@", re.I)
REFERENCE = re.compile(
    r"\b(?:external request number|request number|Q\.?\s*R\.?\s*No\.?|Quote No\.?|"
    r"Quote request\s*/\s*ID|Job ID|요청번호)[ \t]*[:#]?[ \t]*"
    r"(?=[A-Z0-9/-]*\d)([A-Z0-9][A-Z0-9/-]{0,79})\b|\b(QR\d{4,})\b", re.I)
FORM_SCOPE = re.compile(
    r"^(?:this is a request for a quotation only|(?:job|quote)\s+description\b[ \t:|]*)"
    r"(?:quote due by[^\n]*)?", re.I | re.M)
SCOPE_END = re.compile(
    r"^(?:job issued by|contact us|notes?\s*[:|~]|please note:\nquotations must|all invoices|"
    r"work health|operational protocols|Q\.?R\.? issued by|site contact\s*[-:]|"
    r"[-_]{4,}|(?:[A-Z .'-]+\s+)?direct:)", re.I | re.M)
DESCRIPTION = r"description|scope of work|scope|work description|작업\s*내용"


def pattern(parts):
    # Match JavaScript word boundaries, including English labels next to Hangul.
    return re.compile("|".join(parts), re.I | re.ASCII)


RULES = json.loads(Path(__file__).with_name("service-rules.json").read_text(encoding="utf8"))
SERVICES = {name: pattern(parts) for name, parts in RULES["services"].items()}
UNCERTAIN = pattern(RULES["uncertain"])
METADATA = pattern(RULES["metadata"])
SERVICE_ADDRESS = pattern(RULES["address"])
SERVICE_LABEL = re.compile(r"^(?:서비스|작업\s*종류|service)\s*:\s*", re.I)


def street_key(value):
    match = STREET.search(PLAN.sub("", key(value)))
    if not match:
        return ""
    words = match.group().split()
    words[-1] = {"street":"st", "road":"rd", "avenue":"ave", "drive":"dr", "lane":"ln",
                 "court":"ct", "place":"pl", "parade":"pde", "crescent":"cres", "terrace":"tce",
                 "boulevard":"blvd", "highway":"hwy", "circuit":"cct", "close":"cl"}.get(words[-1], words[-1])
    return " ".join(words)


def clean(text):
    return "\n".join(" ".join(line.split()) for line in unicodedata.normalize("NFKC", text).splitlines() if line.strip())


def message_parts(body):
    # Strip each signature separately. A sign-off before an attached PDF must never hide the PDF.
    return [SIGNOFF.split(part, maxsplit=1)[0].strip() for part in FORWARD.split(clean(body))]


def site_values(text, document=False):
    plans = PLAN.findall(text)
    addresses = []
    in_site = False
    for line in text.splitlines():
        if document and re.fullmatch(r"(?:(?:site|job|property|building) )?address\s*:?", line, re.I):
            in_site = True
            continue
        if in_site and re.match(r"^(?:agent|invoice|supplier|billing|access|job details|contact|postal)\b", line, re.I):
            in_site = False
        # Some portals place the plan and property in the subject without an SP prefix.
        prop = re.search(r"new quotation request\s*\|\s*(\d+)\s+([^|]+)", line, re.I)
        if prop:
            plans.append(prop[1])
            line = prop[2]
        label = re.match(r"^(?:(?:site|job|building|property|work)\s+)?(?:address|주소|현장 주소)\s*[:：]\s*(.+)", line, re.I)
        if label:
            line = re.split(r"\b(?:email|phone|invoice|mobile|ABN)\b|[|]", label[1], maxsplit=1, flags=re.I)[0]
        elif document and not in_site and not prop and not PLAN.search(line):
            continue
        if NON_SITE.search(line):
            continue
        matches = list(STREET.finditer(line))
        if label or prop:
            if len(matches) == 1 and matches[0].start() == 0:
                addresses.append(line.strip(" ,.)"))
                continue
        addresses.extend(match.group() for match in matches)
    return plans, addresses


def service_name(text):
    """Return an empty string for no evidence, None for a required human decision."""
    found = set()
    for line in text.splitlines():
        line = re.sub(r"[-‐‑–—\s]+", " ", SERVICE_ADDRESS.sub(" ", line)).strip()
        if not line or METADATA.search(line):
            continue
        value, labelled = SERVICE_LABEL.subn("", line)
        if labelled and value.casefold() == "both":
            found.update(("Cleaning", "Gardening"))
            continue
        hits = {name for name, regex in SERVICES.items() if regex.search(value)}
        if value.casefold() in ("garden", "garden & plants"):
            hits.add("Gardening")
        if not hits and not labelled:
            continue
        if not hits or UNCERTAIN.search(value) or ("?" in value and not INTENT.search(value)
                and not re.search(r"요청|could|would|please|can you", value, re.I)):
            return None
        found.update(hits)
    if found == {"Cleaning", "Gardening"}:
        return COMBINED
    return next(iter(found), "") if len(found) <= 1 else None


@dataclass
class Source:
    text: str
    document: bool = False
    layout: dict = None
    ocr: bool = False
    confidence: int = 0


def request_scope(text):
    section = FORM_SCOPE.search(text)
    if section:
        scope = text[section.end():].strip()
        scope = SCOPE_END.split(scope, maxsplit=1)[0]
        return SIGNOFF.split(scope, maxsplit=1)[0].strip()
    return ""


def plain_description(text):
    # Continue wrapped prose within one source, stopping before metadata or a new request.
    descriptions = []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if re.match(r"^(?:from|subject|to|cc|sent|보낸 사람|받는 사람|제목)\s*:", line, re.I):
            continue
        if REQUEST.search(line) and service_name(line):
            scope = [line]
            for rest in lines[i+1:]:
                if (SCOPE_END.match(rest) or SIGNOFF.match(rest) or REQUEST.search(rest)
                        or re.match(r"^[\w .-]{1,35}\s*:", rest) or NON_SITE.search(rest)
                        or PLAN.match(rest) or STREET.match(rest)):
                    break
                scope.append(rest)
            descriptions.append("\n".join(scope))
    return unique(descriptions)


def extract_request(subject, body, files, issues, team, domain):
    parts = message_parts(body)
    mail = "\n".join([clean(subject), *parts])
    sources = [Source(mail)]
    reasons = list(issues)
    filenames = []
    for file in files:
        if isinstance(file, str):
            sources.append(Source(clean(file), document=True))
            continue
        filenames.append(file["name"])
        for page in file["pages"]:
            sources.append(Source(clean(page["text"]), document=True, layout=page.get("layout"),
                                  ocr=bool(page.get("ocr")), confidence=page.get("confidence", 0)))

    text = "\n".join(s.text for s in sources)
    evidence = INTENT.search(text)
    known_file = any(INTENT.search(re.sub(r"[_-]", " ", name)) or re.search(r"\bQR\d{4,}", name, re.I)
                     for name in filenames + reasons)
    if not evidence and not known_file:
        # A generic forward can contain only the request document. A failed read must
        # not make it disappear when the inbox checkpoint advances.
        uncertain_file = issues and (
            PLAN.search(mail) or STREET.search(mail)
            or re.search(r"^(?:fw|fwd|전달)\s*:|\b(?:rfq|work request|job request)\b", mail, re.I)
            or any(re.search(r"\.pdf\b|메일 첨부|메일 본문", issue, re.I) for issue in issues))
        if not uncertain_file:
            return None
    if not REQUEST.search(text):
        reasons.append("견적 요청인지 확인해 주세요.")
    if FOLLOW_UP.search(mail) or re.match(r"^\s*(?:re|답장)\s*:", subject, re.I):
        reasons.append("회신, 승인 또는 기존 요청의 후속 메일인지 확인해 주세요.")
    if re.search(r"\bif [i|] (?:sent|send) (?:a )?request\b", text, re.I):
        reasons.append("실제 견적 요청인지 사전 문의인지 확인해 주세요.")
    if re.search(r"\b(?:separate|individual|multiple)\s+(?:quotes|quotations|prices|estimates)\b", text, re.I):
        reasons.append("항목별 별도 견적 요청입니다.")
    if domain and len(parts) > 1:
        recipients = re.findall(r"^(?:to|받는 사람):([^\n]+)", "\n".join(parts[1:]), re.I | re.M)
        routed = unique("S" + n for line in recipients for n in re.findall(
            r"\bstrata([1-5])@" + re.escape(domain) + r"(?![\w.-])", line, re.I))
        if any(other != team for other in routed):
            reasons.append(f"전달 원문 수신팀은 {', '.join(routed)}이며 이번 메일은 {team}에 도착했습니다.")

    plans, addresses, refs, services, scopes = [], [], [], [], []
    explicit = labels(mail, DESCRIPTION)
    uncertain_site = uncertain_service = False
    for source in sources:
        content = source.text
        form = request_scope(content)
        if source.document and FOLLOW_UP.search(form or content):
            reasons.append("첨부의 후속 요청 또는 작업 제외 조건을 확인해 주세요.")
        if source.layout is not None:
            layout = source.layout
            if layout.get("ambiguousSite") or layout.get("needsMailCrop"):
                uncertain_site = True
            if layout.get("serviceReview"):
                uncertain_service = True
            if layout.get("service"):
                services.append(canonical_service(layout["service"]))
            site = re.sub(r"^Plan ", "SP ", layout.get("site") or "")
            plans.extend(PLAN.findall(site))
            address = PLAN.sub("", site).strip(" ()")
            if address and street_key(address):
                addresses.append(address)
            # Check for conflicting plans even when OCR recognised only one address cell.
            plans.extend(PLAN.findall(content))
        else:
            structured = source.document and bool(form or re.search(
                r"invoice details|client address and contact|billing address|issued to|supplier\b", content, re.I))
            source_plans, source_addresses = site_values(content, structured)
            plans.extend(source_plans)
            addresses.extend(source_addresses)

        if source.ocr and (source.confidence < 85 or not source.layout or not source.layout.get("site")):
            reasons.append("이미지 판독 결과를 확인해 주세요.")
        found_refs = [a or b for a, b in REFERENCE.findall(content)]
        if source.ocr and not found_refs and re.search(r"Q\.?\s*R\.?\s*Issue Date|Quote No\.?|Job ID", content, re.I):
            reasons.append("이미지에서 외부 요청번호를 읽지 못했습니다.")
        refs.extend(found_refs)
        if source.document:
            explicit.extend(labels(content, DESCRIPTION))
        if form:
            scopes.append(form)
        # Check the title and labelled service against the description, even if
        # the form has a separate supplier / contact block before the job.
        scope = form or content
        if form:
            titles = labels(content, r"(?:job )?title|subject")
            stated = [line for line in content.splitlines() if SERVICE_LABEL.match(line)]
            scope = "\n".join([*titles, *stated, form])
        service = service_name(scope)
        if service is None:
            uncertain_service = True
        elif service:
            services.append(service)

    plans, refs = unique(plans), unique(refs)
    streets = {street_key(address) for address in addresses}
    if uncertain_site or len(plans) > 1 or len(streets) > 1:
        reasons.append("여러 현장 주소 또는 SP 번호가 있거나 판독이 불확실합니다.")
        site = ""
    else:
        address = max(addresses, key=len, default="")
        site = "SP " + plans[0] if plans else ""
        site = f"{site} ({address})" if site and address else site or address
    if len(refs) > 1:
        reasons.append("외부 요청번호가 여러 개입니다.")
    services = unique(services)
    if uncertain_service:
        reasons.append("여러 서비스나 작업 제외 조건이 있습니다. 서비스 항목을 직접 확인해 주세요.")
    if len(services) > 1:
        reasons.append("본문과 첨부 또는 여러 작업의 서비스가 다릅니다.")
    descriptions = unique([*explicit, *scopes]) or unique(
        description for source in sources for description in plain_description(source.text))
    if len(descriptions) > 1:
        reasons.append("여러 작업 설명을 비교해 주세요.")
    draft = dict(site=site, service=services[0] if len(services) == 1 and not uncertain_service else "",
                 description=descriptions[0] if len(descriptions) == 1 else "",
                 request_number=refs[0] if len(refs) == 1 else "")
    if not all(draft[k] for k in ("site", "service", "description")):
        reasons.append("현장, 서비스 또는 작업 설명을 확인해 주세요.")
    for name, limit in [("site", 300), ("service", 150), ("description", 4000), ("request_number", 80)]:
        if len(draft[name]) > limit:
            draft[name] = ""
            reasons.append("추출된 항목의 길이를 확인해 주세요.")
    return draft, unique(reasons)
