"""SOR local quote register. Requires Python 3.9+ (standard library only)."""

import argparse
import graph_mail
import mail_intake
import hashlib
import json
import re
import sqlite3
import unicodedata
from contextlib import closing
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import UUID


ROOT = Path(__file__).resolve().parent
APP_ID = "ix-sor-local"
REVISION = 7
TEAMS = ("S1", "S2", "S3", "S4", "S5")
OPTIONAL_QUOTE_FIELDS = {
    "strata_company": 250, "strata_manager": 120, "strata_email": 254,
    "request_number": 80, "description": 4000, "due_date": 10,
}
SP_NUMBER = re.compile(r"(?<![a-z0-9])sp[\s#-]*(demo[\s-]*)?([0-9]+)\b(?!-\d)", re.IGNORECASE)
DASHES = str.maketrans(dict.fromkeys("‐‑‒–—−", "-"))
TEXT_FIELDS = {
    "team": 2, "site": 300, "number": 80, "contact": 250,
    "manager": 100, "kind": 100, "service": 150,
    "received_date": 10, "sent_date": 10, "approved_date": 10,
    **OPTIONAL_QUOTE_FIELDS,
}
TERMINATION_FIELDS = {
    "team": 2, "site": 300, "service": 150, "requested_date": 10,
    "ended_date": 10, "note": 2000,
}
REFUND_FIELDS = {"team": 2, "site": 300, "refund_date": 10, "note": 2000}
FIELDS_BY_TABLE = {"quotes": TEXT_FIELDS, "terminations": TERMINATION_FIELDS, "refunds": REFUND_FIELDS}
COLLECTIONS = {"/api/" + table: table for table in FIELDS_BY_TABLE}
VIEWS = {"/", "/terminations", "/refunds", "/review", "/dashboard", "/calculator"}
ASSETS = {
    "/excel.js": ("excel.js", "text/javascript"),
    "/exceljs.min.js": ("node_modules/exceljs/dist/exceljs.min.js", "text/javascript"),
    "/reports.js": ("reports.js", "text/javascript"),
    "/calculator.js": ("calculator.js", "text/javascript"),
    "/pricing.js": ("pricing.js", "text/javascript"),
    "/metrics.js": ("metrics.js", "text/javascript"),
    "/mail-review.js": ("mail-review.js", "text/javascript"),
    "/refunds.js": ("refunds.js", "text/javascript"),
    "/common.js": ("common.js", "text/javascript"),
    "/kakao-draft.js": ("kakao-draft.js", "text/javascript"),
    "/file-draft.js": ("file-draft.js", "text/javascript"),
    "/outlook-capture.js": ("outlook-capture.js", "text/javascript"),
    "/capture-site.js": ("capture-site.js", "text/javascript"),
    "/terminations.js": ("terminations.js", "text/javascript"),
    "/app.js": ("app.js", "text/javascript"),
    "/app.css": ("app.css", "text/css"),
}

# Only the browser assets used for PDF extraction and OCR are served over ix.
ASSETS.update({
    "/reader/pdf.mjs": ("node_modules/pdfjs-dist/build/pdf.min.mjs", "text/javascript"),
    "/reader/pdf.worker.mjs": ("node_modules/pdfjs-dist/build/pdf.worker.min.mjs", "text/javascript"),
    "/reader/ocr.mjs": ("node_modules/tesseract.js/dist/tesseract.esm.min.js", "text/javascript"),
    "/reader/worker.min.js": ("node_modules/tesseract.js/dist/worker.min.js", "text/javascript"),
})
for language in ("eng", "kor"):
    filename = f"{language}.traineddata.gz"
    ASSETS["/reader/" + filename] = (
        f"node_modules/@tesseract.js-data/{language}/4.0.0_best_int/{filename}", "application/octet-stream")
for variant in ("", "-simd", "-relaxedsimd"):
    filename = f"tesseract-core{variant}-lstm.wasm.js"
    ASSETS["/reader/" + filename] = ("node_modules/tesseract.js-core/" + filename, "text/javascript")
for folder, suffixes in (("cmaps", {".bcmap"}), ("standard_fonts", {".pfb", ".ttf"}),
                         ("wasm", {".wasm", ".js"})):
    for asset in (ROOT / "node_modules/pdfjs-dist" / folder).glob("*"):
        if asset.suffix in suffixes:
            mime = {".js": "text/javascript", ".wasm": "application/wasm"}.get(asset.suffix, "application/octet-stream")
            ASSETS[f"/reader/{folder}/{asset.name}"] = (asset.relative_to(ROOT), mime)


def connect(path):
    db = sqlite3.connect(path, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS quotes (
            id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1,
            team TEXT NOT NULL, site TEXT NOT NULL, number TEXT NOT NULL,
            contact TEXT NOT NULL, manager TEXT NOT NULL, kind TEXT NOT NULL,
            service TEXT NOT NULL, received_date TEXT NOT NULL,
            sent_date TEXT NOT NULL, approved_date TEXT NOT NULL,
            approved INTEGER NOT NULL CHECK (approved IN (0, 1))
        )""")
        mail_intake.initialize(db)
        columns = {row["name"] for row in db.execute("PRAGMA table_info(quotes)")}
        for field in OPTIONAL_QUOTE_FIELDS:
            if field not in columns:
                db.execute(f"ALTER TABLE quotes ADD COLUMN {field} TEXT NOT NULL DEFAULT ''")
        db.execute("""CREATE TABLE IF NOT EXISTS terminations (
            id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1,
            quote_id TEXT REFERENCES quotes(id),
            team TEXT NOT NULL, site TEXT NOT NULL, service TEXT NOT NULL,
            requested_date TEXT NOT NULL, ended_date TEXT NOT NULL, note TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS refunds (
            id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1,
            team TEXT NOT NULL, site TEXT NOT NULL, refund_date TEXT NOT NULL,
            currency TEXT NOT NULL CHECK (currency = 'AUD'),
            amount_cents INTEGER CHECK (amount_cents IS NULL OR
                (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 0 AND 999999999999)),
            note TEXT NOT NULL
        )""")


class RequestError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def validate(body, table):
    values = {}
    for key, limit in FIELDS_BY_TABLE[table].items():
        # Preserve newer columns when an older client edits a quote.
        if table == "quotes" and key in OPTIONAL_QUOTE_FIELDS and key not in body:
            continue
        value = body.get(key)
        if not isinstance(value, str) or len(value) > limit:
            raise RequestError(400, f"Check the value for {key}.")
        values[key] = value.strip()
    if values["team"] not in TEAMS or not values["site"]:
        raise RequestError(400, "Select a team and enter a site.")
    if values.get("strata_email") and not re.fullmatch(r"[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+", values["strata_email"]):
        raise RequestError(400, "Enter one strata contact email address.")
    for key, value in values.items():
        if key.endswith("_date") and value:
            try:
                if date.fromisoformat(value).isoformat() != value:
                    raise ValueError
            except ValueError:
                raise RequestError(400, "Enter a valid date in YYYY-MM-DD format.")
    if table == "refunds":
        amount = body.get("amount_cents")
        if body.get("currency") != "AUD":
            raise RequestError(400, "Use AUD for the refund currency.")
        if "amount_cents" not in body or (amount is not None and
                (type(amount) is not int or not 0 <= amount <= 999999999999)):
            raise RequestError(400, "Check the refund amount in cents.")
        values.update(amount_cents=amount, currency="AUD")
        return values
    if table == "terminations":
        if not values["service"]:
            raise RequestError(400, "Enter the service that is ending.")
        quote_id = body.get("quote_id")
        if quote_id is not None and (not isinstance(quote_id, str) or str(UUID(quote_id)) != quote_id):
            raise RequestError(400, "The linked quote ID is invalid.")
        values["quote_id"] = quote_id
        return values
    if not values["received_date"]:
        raise RequestError(400, "Enter the first date the request was received.")
    approved = body.get("approved")
    if type(approved) is not bool or approved != bool(values["approved_date"]):
        raise RequestError(400, "Enter an approval date for an approved quote, or clear both fields.")
    values["approved"] = approved
    return values


def record(row):
    data = dict(row)
    if "approved" in data:
        data["approved"] = bool(data["approved"])
    return data


def quote_number_key(value):
    text = unicodedata.normalize("NFKC", value).translate(DASHES).casefold()
    key = re.sub(r"\s*([/-])\s*", r"\1", " ".join(text.split()))
    return "" if key in {"-", "n/a", "tbd", "tbc", "none", "미정", "없음"} else key


def sp_numbers(site):
    site = unicodedata.normalize("NFKC", site).translate(DASHES).strip()
    if re.fullmatch(r"[0-9]+", site):
        return {site}
    return {("demo-" if prefix else "") + digits for prefix, digits in SP_NUMBER.findall(site)}


def quote_review(db, number, site, request_number=""):
    key, codes = quote_number_key(number), sp_numbers(site)
    request_key = quote_number_key(request_number)
    matches = []
    if key or codes or request_key:
        rows = db.execute("""SELECT id, version, number, request_number, team, site, kind, service, received_date,
                                    sent_date, approved, approved_date FROM quotes ORDER BY rowid DESC""")
        for row in rows:
            reasons = []
            if request_key and request_key == quote_number_key(row["request_number"]):
                reasons.append("external request number")
            if key and key == quote_number_key(row["number"]):
                reasons.append("quote number")
            if codes and codes.intersection(sp_numbers(row["site"])):
                reasons.append("SP number")
            if reasons:
                matches.append(dict(record(row), reasons=reasons))
    matches.sort(key=lambda q: ("external request number" in q["reasons"], len(q["reasons"]),
                                "quote number" in q["reasons"]), reverse=True)
    token = None
    if matches:
        versions = sorted((q["id"], q["version"]) for q in matches)
        review_inputs = [key, sorted(codes), versions]
        if request_key:
            review_inputs.append(request_key)
        token = hashlib.sha256(json.dumps(review_inputs).encode()).hexdigest()
    return {"matches": matches, "review_token": token}


def check_termination_link(db, values, existing):
    quote_id = values["quote_id"]
    if existing is not None and quote_id != existing["quote_id"]:
        raise RequestError(400, "The linked quote cannot be changed after saving.")
    if quote_id is None:
        return
    if existing is not None:
        source = existing
    else:
        source = db.execute("SELECT team, site FROM quotes WHERE id = ?", (quote_id,)).fetchone()
        if source is None:
            raise RequestError(400, "The linked quote could not be found.")
    if (values["team"], values["site"]) != (source["team"], source["site"]):
        raise RequestError(409, "The team or site differs from the linked quote. Reopen the record.")


class Handler(BaseHTTPRequestHandler):
    def register_path(self):
        path = urlsplit(self.path).path
        return path.removeprefix("/sor") if path.startswith("/sor/") else ""

    def respond(self, status, data, content_type="application/json"):
        payload = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        path = self.register_path()
        if path in VIEWS:
            # Serve one document so switching sheets keeps the surrounding ix tab and open inputs.
            page = (ROOT / "index.html").read_bytes()
            for panel in ("terminations", "refunds", "reports", "calculator"):
                marker = f"<!-- {panel} -->".encode()
                page = page.replace(marker, (ROOT / f"{panel}.html").read_bytes())
            return self.respond(200, page, "text/html")
        if path == "/api/review":
            # Read a single snapshot, without sending site, contact or mail details to reports.
            try:
                with closing(connect(self.server.db_path)) as db, db:
                    db.execute("BEGIN")
                    result = {
                        "quotes": [record(r) for r in db.execute(
                            "SELECT team, number, manager, kind, received_date, sent_date, approved, approved_date FROM quotes")],
                        "terminations": [dict(r) for r in db.execute(
                            "SELECT team, requested_date, ended_date FROM terminations")],
                        "refunds": [dict(r) for r in db.execute(
                            "SELECT team, refund_date FROM refunds")],
                    }
                return self.respond(200, result)
            except sqlite3.Error:
                return self.respond(503, {"error": "Review could not be loaded. Try again."})
        if path in ASSETS:
            name, mime = ASSETS[path]
            if not (ROOT / name).is_file():
                return self.respond(503, {"error": "File reader is unavailable. Run npm ci in the sor folder."})
            return self.respond(200, (ROOT / name).read_bytes(), mime)
        if path == "/api/mail":
            with closing(connect(self.server.db_path)) as db:
                items = [dict(row) for row in db.execute("""SELECT id,team,subject,body,link,draft,reasons,candidate
                        FROM mail_items WHERE status='review' ORDER BY id DESC""")]
                sources = [dict(row) for row in db.execute("SELECT quote_id,subject,link FROM mail_items WHERE quote_id IS NOT NULL")]
            for item in items:
                for field in ("draft","reasons"):
                    item[field] = json.loads(item[field])
            return self.respond(200, {"status":self.server.mail_status,"items":items,"sources":sources})
        if path == "/api/health":
            return self.respond(200, {"app": APP_ID, "revision": REVISION})
        if path.startswith("/api/quotes/"):
            try:
                with closing(connect(self.server.db_path)) as db:
                    if path == "/api/quotes/matches":
                        query = parse_qs(urlsplit(self.path).query)
                        review = quote_review(db, query.get("number", [""])[0], query.get("site", [""])[0],
                                              query.get("request_number", [""])[0])
                        return self.respond(200, review)
                    row = db.execute("SELECT * FROM quotes WHERE id = ?", (path.rsplit("/", 1)[1],)).fetchone()
                    if row is not None:
                        return self.respond(200, record(row))
            except sqlite3.Error:
                return self.respond(503, {"error": "Quotes could not be loaded. Try again."})
            return self.respond(404, {"error": "Quote not found."})
        if path in COLLECTIONS:
            table = COLLECTIONS[path]
            try:
                with closing(connect(self.server.db_path)) as db:
                    result = [record(r) for r in db.execute(f"SELECT * FROM {table} ORDER BY rowid DESC")]
                return self.respond(200, result)
            except sqlite3.Error:
                return self.respond(503, {"error": "Records could not be loaded. Try again."})
        self.respond(404, {"error": "This record or page could not be found."})

    def save(self):
        create = self.command == "POST"
        path = self.register_path()
        collection, _, tail = path.rpartition("/")
        table = COLLECTIONS.get(path if create else collection)
        mail_action = create and path == "/api/mail/resolve"
        if not table and not mail_action:
            raise RequestError(404, "This record or page could not be found.")
        if self.headers.get_content_type() != "application/json":
            raise RequestError(415, "Send the request as JSON.")
        origin = self.headers.get("Origin")
        port = self.server.frontend_port
        if origin and origin not in (f"http://127.0.0.1:{port}", f"http://localhost:{port}"):
            raise RequestError(403, "Save the record from the local ix page.")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 32768:
            raise RequestError(400, "The request size is invalid.")
        body = json.loads(self.rfile.read(length))
        if not isinstance(body, dict):
            raise RequestError(400, "Check the record data.")
        if mail_action:
            with closing(connect(self.server.db_path)) as db, db:
                db.execute("BEGIN IMMEDIATE")
                item = self.pending_mail(db, body.get("mail_id"))
                action = body.get("action")
                if action not in ("link","dismiss") or (action=="link" and not item["candidate"]):
                    raise RequestError(400, "Choose an existing match or dismiss the email.")
                linked = item["candidate"] if action=="link" else None
                if linked:
                    received = json.loads(item["draft"])["received_date"]
                    db.execute("UPDATE quotes SET received_date=?,version=version+1 WHERE id=? AND (received_date='' OR received_date>?)",
                               (received,linked,received))
                db.execute("UPDATE mail_items SET status=?,quote_id=? WHERE id=?", (action,linked,item["id"]))
                return 200, {"saved": True}
        record_id = body.get("id") if create else tail
        if not isinstance(record_id, str) or str(UUID(record_id)) != record_id:
            raise RequestError(400, "The record ID is invalid.")
        values = validate(body, table)
        with closing(connect(self.server.db_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            query = f"SELECT * FROM {table} WHERE id = ?"
            existing = db.execute(query, (record_id,)).fetchone()
            if create and existing is not None:
                if all(existing[key] == value for key, value in values.items()):
                    return 200, record(existing)
                raise RequestError(409, "This record has already been saved. Open it from the list.")
            mail_id = body.get("mail_id") if create else None
            if mail_id is not None and table != "quotes":
                raise RequestError(400, "Only quotes can be linked to a mailbox request.")
            if mail_id is not None:
                self.pending_mail(db, mail_id)
            if create and table == "quotes" and mail_id is None:
                # Check under the same write lock as the insert, after handling same-ID retries.
                review = quote_review(db, values["number"], values["site"], values.get("request_number", ""))
                if review["matches"] and body.get("review_token") != review["review_token"]:
                    return 409, {"error": "Review the current matching quotes before saving.", "review": review}
            if not create and type(body.get("version")) is not int:
                raise RequestError(400, "The record version is missing. Reopen the record.")
            if not create and (existing is None or existing["version"] != body["version"]):
                raise RequestError(409, "This record has changed. Close the form and reopen the latest version.")
            if table == "terminations":
                check_termination_link(db, values, existing)
            if create:
                columns = ", ".join(values)
                params = ", ".join("?" for _ in values)
                db.execute(f"INSERT INTO {table} (id, {columns}) VALUES (?, {params})",
                           (record_id, *values.values()))
                status = 201
            else:
                assignments = ", ".join(f"{key} = ?" for key in values)
                db.execute(f"UPDATE {table} SET {assignments}, version = version + 1 WHERE id = ?",
                           (*values.values(), record_id))
                status = 200
            if mail_id is not None:
                db.execute("UPDATE mail_items SET status='registered',quote_id=? WHERE id=?",(record_id,mail_id))
            result = record(db.execute(query, (record_id,)).fetchone())
        return status, result

    def pending_mail(self, db, mail_id):
        if type(mail_id) is not int:
            raise RequestError(400, "Select a review item.")
        item = db.execute("SELECT * FROM mail_items WHERE id=? AND status='review'", (mail_id,)).fetchone()
        if item is None:
            raise RequestError(409, "Another reviewer already handled this email.")
        return item

    def handle_save(self):
        try:
            status, result = self.save()
        except RequestError as exc:
            status, result = exc.status, {"error": str(exc)}
        except (ValueError, UnicodeError):
            status, result = 400, {"error": "The request format is invalid."}
        except sqlite3.Error:
            status, result = 503, {"error": "The record could not be saved. Check the database and try again."}
        self.respond(status, result)

    do_POST = handle_save
    do_PUT = handle_save


def main():
    data_root = ROOT / "data"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=data_root / "quotes.sqlite3")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--frontend-port", type=int)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.frontend_port = args.frontend_port or server.server_port
        server.db_path = args.database.resolve()
        initialize(server.db_path)
        graph_mail.start(server, connect)
        print(f"Open http://127.0.0.1:{server.server_port}/sor/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
