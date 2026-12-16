"""Synthetic ix identities and temporary databases only."""
import json
import secrets
import tempfile
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

import access
import app
from mail_intake import ingest


class Quiet(app.Handler):
    def log_message(self, *args):
        pass


class AccessTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "register.db"
        app.initialize(path)
        self.db = app.connect(path)
        self.addCleanup(self.db.close)
        self.env = dict(IX_SOR_ENABLED="1", SOR_USER_DOMAIN="example.invalid",
                        SOR_IX_SECRET=secrets.token_hex(32), SOR_IX_ORIGIN="https://ix.example.invalid",
                        SOR_TEAM_MEMBERS=json.dumps({
                            "S5": ["Jo@Example.invalid", "both@example.invalid"],
                            "S2": ["kim@example.invalid", "both@example.invalid"],
                            "admin": ["admin@example.invalid"]
                        }))
        server = self.server = ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
        server.access = access.Policy.from_environment(self.env, None)
        server.db_path = path
        server.mail_status = "mock"
        server.frontend_port = server.server_port
        Thread(target=server.serve_forever, kwargs={"poll_interval": .02}, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

    def send(self, actor, path, body=None, status=200, method=None, headers=None):
        fields = {"Content-Type": "application/json", "Origin": self.env["SOR_IX_ORIGIN"]}
        if actor:
            fields.update({"X-Ix-Sor-User": actor + "@example.invalid",
                           "X-Ix-Sor-Key": self.env["SOR_IX_SECRET"]})
        fields.update(headers or {})
        req = Request(f"http://127.0.0.1:{self.server.server_port}/sor/api/" + path,
                      data=None if body is None else json.dumps(body).encode(), headers=fields, method=method)
        try:
            res = urlopen(req, timeout=4)
        except HTTPError as error:
            res = error
        with res:
            data = json.load(res)
            self.assertEqual(res.status, status, (actor, path, data))
            return data

    def record(self, table, team):
        row = dict.fromkeys(app.FIELDS_BY_TABLE[table], "")
        row.update(id=str(uuid4()), site="SP 245", team=team)
        if table == "quotes":
            row.update(received_date="2026-12-07", service="Cleaning", approved=False)
        if table == "terminations":
            row.update(service="Cleaning", requested_date="2026-12-10")
        if table == "refunds":
            row.update(amount_cents=2000, currency="AUD")
        return row

    def test_identity_is_server_controlled_and_directory_is_private(self):
        self.send(None, "access", status=401)
        self.send(None, "quotes", headers={"X-MS-CLIENT-PRINCIPAL-NAME": "jo@example.invalid"}, status=401)
        self.send("jo", "quotes", headers={"X-Ix-Sor-Key": "wrong"}, status=401)
        self.send("jo", "access", headers={"X-Ix-Sor-User": "jo@external.invalid"}, status=401)
        self.assertEqual(self.send("JO", "access"), {
            "email": "jo@example.invalid", "admin": False, "writable": ["S5"], "preview": False})
        self.assertEqual(self.send("both", "access")["writable"], ["S2", "S5"])
        self.assertEqual(self.send("admin", "access")["writable"], list(access.TEAMS))
        for user in ("guest", "strata5"):
            self.assertFalse(self.send(user, "access")["writable"])
            self.send(user, "quotes", dict(self.record("quotes", "S5"), admin=True), 403)

    def test_local_identity_is_fixed_and_separate_from_hosted(self):
        for team in access.TEAMS:
            self.server.access = access.Policy.local(team)
            user = self.send("admin", "access")
            self.assertTrue(user["preview"])
            self.assertEqual(user["writable"], [team])
        for changes in ({"SOR_IX_SECRET": ""}, {"IX_SOR_PREVIEW": "1"},
                        {"SOR_IX_ORIGIN": "http://ix.example.invalid"},
                        {"SOR_TEAM_MEMBERS": '{"S7": []}'},
                        {"SOR_TEAM_MEMBERS": '{"admin": ["x@external.invalid"]}'}):
            with self.assertRaises(ValueError):
                access.Policy.from_environment({**self.env, **changes}, None)
        with self.assertRaises(ValueError):
            access.Policy.from_environment(self.env, "admin")

    def test_write_permissions_all_registers_and_reassignment(self):
        for table in ("quotes", "terminations", "refunds"):
            with self.subTest(table=table):
                self.send("jo", table, self.record(table, "S2"), 403)
                original = self.send("kim", table, self.record(table, "S2"), 201)
                path = f"{table}/{original['id']}"
                self.send("jo", path, original, 403, "PUT")
                self.send("jo", path, dict(original, team="S5"), 403, "PUT")
                self.send("kim", path, dict(original, team="S5"), 403, "PUT")
                self.assertEqual(self.send("viewer", table)[0]["version"], 1)
                saved = self.send("admin", path, dict(original, team="S5"), 200, "PUT")
                self.assertEqual(saved["team"], "S5")
                updated = self.send("jo", path, saved, 200, "PUT")
                self.assertEqual(updated["version"], 3)
        self.assertEqual(len(self.send("viewer", "review")["quotes"]), 1)

    def test_approval_and_linked_termination(self):
        quote = self.send("jo", "quotes", self.record("quotes", "S5"), 201)
        body = dict(quote, approved=True, approved_date="2026-12-13")
        path = "quotes/" + quote["id"]
        self.send("kim", path, body, 403, "PUT")
        self.send("jo", path, body, 403, "PUT", {"Origin": "https://other.example.invalid"})
        self.assertTrue(self.send("jo", path, body, 200, "PUT")["approved"])
        term = dict(self.record("terminations", "S5"), quote_id=quote["id"])
        self.send("kim", "terminations", term, 403)
        self.send("kim", "terminations", dict(term, team="S2"), 409)
        self.send("jo", "terminations", term, 201)
        self.assertEqual(self.send("guest", "terminations")[0]["team"], "S5")

    def test_mail_resolution_and_earlier_date_require_both_teams(self):
        msg = dict(id="m", subject="New quote request", receivedDateTime="2026-12-09T00:00:00Z",
                   webLink="https://example.invalid/mail", body={"content":
                       "SP 245\nService: Cleaning\nDescription: Monthly cleaning\nPrivate body"})
        with self.db:
            ingest(self.db, "S2", msg)
            ingest(self.db, "S5", dict(msg, receivedDateTime="2026-12-01T00:00:00Z"))
        private = self.send("jo", "mail")["items"][0]
        self.assertIn("Private body", private["body"])
        other = self.send("kim", "mail")["items"][0]
        self.assertEqual((other["link"], other["body"], other["matches"]), ("", "", []))
        q, = private["matches"]
        action = dict(mail_id=private["id"], action="link", quote_id=q["id"], quote_version=q["version"])
        for user in ("jo", "kim", "guest"):
            self.send(user, "mail/resolve", action, 403)
        self.send("kim", "mail/resolve", dict(action, action="dismiss"), 403)
        self.assertEqual(self.send("jo", "quotes")[0]["received_date"], "2026-12-09")
        self.send("both", "mail/resolve", action)
        self.assertEqual(self.send("jo", "quotes")[0]["received_date"], "2026-12-01")

    def test_cannot_turn_another_teams_mail_into_own_quote(self):
        with self.db:
            ingest(self.db, "S2", dict(id="m", subject="RFQ", body={"content": "Check scope"},
                                      receivedDateTime="2026-12-08T00:00:00Z"))
        item, = self.send("kim", "mail")["items"]
        body = dict(self.record("quotes", "S5"), mail_id=item["id"])
        self.send("jo", "quotes", body, 403)
        self.assertEqual(self.send("admin", "quotes"), [])
        self.send("kim", "mail/resolve", dict(mail_id=item["id"], action="dismiss"))
        restore = dict(mail_id=item["id"], mail_revision=2, action="restore")
        self.send("jo", "mail/resolve", restore, 403)
        self.send("admin", "mail/resolve", restore)
        self.assertEqual(len(self.send("kim", "mail")["items"]), 1)
