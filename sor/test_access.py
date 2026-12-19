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

    def test_termination_uses_only_same_team_link_unless_explicitly_assigned(self):
        quote = self.send("jo", "quotes", dict(self.record("quotes", "S5"), manager="Jake"), 201)
        term = self.record("terminations", "S5")
        term.pop("manager")
        saved = self.send("jo", "terminations", dict(term, quote_id=quote["id"]), 201)
        self.assertEqual(saved["manager"], "")
        self.assertEqual(self.send("guest", "terminations")[0]["linked_manager"], "Jake")
        review = self.send("guest", "review")["terminations"]
        self.assertEqual(review, [dict(team="S5", requested_date=term["requested_date"],
                                       ended_date="", manager="Jake")])
        path = "terminations/" + saved["id"]
        saved = self.send("jo", path, dict(saved, manager="Jayden"), method="PUT")
        self.assertEqual(self.send("guest", "review")["terminations"][0]["manager"], "Jayden")
        self.send("jo", path, dict(saved, manager=""), method="PUT")
        self.send("jo", "quotes/" + quote["id"], dict(quote, manager="Ad-hoc"), method="PUT")
        self.assertEqual(self.send("guest", "review")["terminations"][0]["manager"], "Ad-hoc")
        with self.db:
            self.db.execute("UPDATE quotes SET team='S2', manager='Taylor'")
        self.assertEqual(self.send("guest", "review")["terminations"][0]["manager"], "")
        self.assertEqual(self.send("guest", "terminations")[0]["linked_manager"], "")

    def test_register_manager_choices_old_clients_and_team_transfer(self):
        for table in ("terminations", "refunds"):
            with self.subTest(table=table):
                draft = self.record(table, "S5")
                self.send("jo", table, dict(draft, manager="Taylor"), 400)
                saved = self.send("jo", table, dict(draft, manager="Jake"), 201)
                path = table + "/" + saved["id"]
                saved.pop("manager")
                updated = self.send("jo", path, dict(saved, note="Updated"), method="PUT")
                self.assertEqual(updated["manager"], "Jake")
                report = self.send("guest", "review")[table][0]
                self.assertEqual(report["manager"], "Jake")
                self.assertFalse({"site", "note", "amount_cents"}.intersection(report))
                self.send("jo", path, dict(updated, team="S2", manager="Jay"), 403, "PUT")
                self.send("admin", path, dict(updated, team="S2"), 400, "PUT")
                updated.pop("manager")
                moved = self.send("admin", path, dict(updated, team="S2"), method="PUT")
                self.assertEqual(moved["manager"], "")

    def test_team_force_is_boolean_and_survives_edits_from_older_clients(self):
        draft = dict(self.record("quotes", "S5"), manager="Jake", service="Tree services",
                     request_number="QR00088")
        for value in (1, "false", None):
            self.send("jo", "quotes", dict(draft, team_force=value), 400)
        saved = self.send("jo", "quotes", draft, 201)
        self.assertIs(saved["team_force"], False)
        path = "quotes/" + saved["id"]
        checked = dict(saved, team_force=True)
        self.send("kim", path, checked, 403, "PUT")
        self.send("jo", path, checked, method="PUT")
        self.send("jo", path, checked, 409, "PUT")
        del draft["request_number"]
        changed = self.send("jo", path, dict(draft, version=2, sent_date="2026-12-10"), method="PUT")
        self.assertIs(changed["team_force"], True)
        self.assertEqual(changed["request_number"], "QR00088")
        app.initialize(self.server.db_path)
        self.assertEqual(self.send("guest", "quotes"), [changed])
        self.assertIs(self.send("jo", path, dict(changed, team_force=False), method="PUT")["team_force"], False)

    def test_team_choices_and_reassignment(self):
        draft = self.record("quotes", "S2")
        for value in ("Both", "Cleaning + Gardening", "Cleaning & Gardening"):
            self.send("kim", "quotes", dict(draft, service=value), 400)
        self.send("kim", "quotes", dict(draft, manager="Jayden"), 400)
        saved = self.send("kim", "quotes", dict(draft, manager="Jay", service="Handyman"), 201)
        path = "quotes/" + saved["id"]
        self.send("admin", path, dict(saved, team="S5"), 400, "PUT")
        saved = self.send("admin", path, dict(saved, team="S4", manager="Justin & Jimmy",
                                            service="Cleaning + Gardening"), method="PUT")
        self.assertEqual((saved["manager"], saved["service"]), ("Justin & Jimmy", "Cleaning & Gardening"))
        self.send("admin", path, dict(saved, team="S2", manager=""), 400, "PUT")
        changed = self.send("admin", path, dict(saved, team="S2", manager="", service=""), method="PUT")
        self.assertEqual(changed["manager"], "")

    def test_preserve_unlisted_values_on_existing_quote_only(self):
        saved = self.send("kim", "quotes", self.record("quotes", "S2"), 201)
        with self.db:
            self.db.execute("UPDATE quotes SET manager='Former', service='Both'")
        old = self.send("kim", "quotes")[0]
        path = "quotes/" + saved["id"]
        saved = self.send("kim", path, dict(old, team_force=True), method="PUT")
        self.assertEqual((saved["manager"], saved["service"]), ("Former", "Both"))
        self.send("admin", path, dict(saved, team="S1"), 400, "PUT")
        saved = self.send("kim", path, dict(saved, manager="Taylor", service="Cleaning"), method="PUT")
        self.send("kim", path, dict(saved, service="Both"), 400, "PUT")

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
