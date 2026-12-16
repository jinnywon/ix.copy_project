"""Local-only request queue regression tests using a temporary register and fake Graph pages."""
import json
import tempfile
import unittest
from contextlib import closing
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

import app
import graph_mail
import mail_intake


def message(uid, scope="Wash steps", day=7, site="SP 100 (20 Main Street)", ref=""):
    return dict(id=uid, subject="Quote request", receivedDateTime=f"2026-12-{day:02d}T01:00:00Z",
                body={"content": f"{site}\nService: Cleaning\nDescription: {scope}\n{ref}"})


class QueueTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "mail.db"
        app.initialize(self.path)
        self.db = app.connect(self.path)
        self.addCleanup(self.db.close)

    def put(self, team, msg, issues=()):
        with self.db:
            mail_intake.ingest(self.db, team, msg, issues=issues, domain="example.org")

    def inbox(self):
        return mail_intake.mailbox_view(self.db)

    def http(self, payload=None, route="mail/resolve", status=200):
        if not hasattr(self, "server"):
            server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
            server.access = app.access.Policy.local("admin")
            server.db_path = self.path
            server.frontend_port = server.server_port
            server.mail_status = "mock"
            Thread(target=server.serve_forever, kwargs={"poll_interval": .02}, daemon=True).start()
            self.server = server
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
        data = None if payload is None else json.dumps(payload).encode()
        req = Request(f"http://127.0.0.1:{self.server.server_port}/sor/api/{route}", data=data,
                      headers={"Content-Type": "application/json"})
        try:
            response = urlopen(req, timeout=4)
        except HTTPError as err:
            response = err
        with closing(response):
            self.assertEqual(response.code, status)
            return json.load(response)

    def test_earlier_forward_multiple_matches_and_link_preserves_approval(self):
        incoming = message("forward", scope="", day=2)
        incoming["body"]["content"] = "From: Sender\nTo: strata1@example.org\n" + incoming["body"]["content"]
        self.put("S5", incoming)
        self.assertFalse(self.inbox()["items"][0]["matches"])
        self.put("S1", message("steps"))
        self.put("S3", message("garage", "Wash garage", 9))
        with self.db:
            self.db.execute("UPDATE quotes SET approved=1,approved_date='2026-12-12' WHERE team='S3'")
        item, = self.http(route="mail")["items"]
        self.assertEqual(len(item["matches"]), 2)
        self.assertIn("forward", item["flags"])
        self.assertIn("duplicate", item["flags"])
        self.assertIsNone(item["candidate"])
        action = dict(mail_id=item["id"], action="link")
        self.http(action, status=409)
        chosen = next(q for q in item["matches"] if q["team"] == "S3")
        action.update(quote_id=chosen["id"], quote_version=chosen["version"])
        self.http(action)
        self.http(action, status=409)
        app.initialize(self.path)
        s1, s3 = self.db.execute("SELECT * FROM quotes ORDER BY team")
        self.assertEqual((s1["received_date"], s3["received_date"]), ("2026-12-07", "2026-12-02"))
        self.assertEqual((s3["approved"], s3["approved_date"]), (1, "2026-12-12"))
        self.assertEqual(len(self.inbox()["sources"]), 3)
        self.assertFalse(self.inbox()["items"])

    def test_changed_candidate_or_unrelated_id_is_not_linked(self):
        self.put("S1", message("base"))
        self.put("S2", message("copy", day=1))
        item, = self.inbox()["items"]
        q, = item["matches"]
        payload = dict(mail_id=item["id"], quote_id=str(uuid4()), quote_version=q["version"], action="link")
        self.http(payload, status=409)
        payload["quote_id"] = q["id"]
        with self.db:
            self.db.execute("UPDATE quotes SET version=version+1, team='S4'")
        self.http(payload, status=409)
        updated, = self.inbox()["items"]
        self.assertIn("S4", " ".join(updated["reasons"]))
        self.assertNotIn("S1", " ".join(updated["reasons"]))
        self.assertEqual(self.db.execute("SELECT received_date FROM quotes").fetchone()[0], "2026-12-07")

    def test_conflicting_address_shared_ref_and_leading_zeroes(self):
        self.put("S1", message("one", ref="Request number: QR-000121"))
        self.put("S5", message("two", site="SP 300 (2 Pine Road)", ref="QR000121"))
        item, = self.inbox()["items"]
        q, = item["matches"]
        self.assertIn("SP", q["conflicts"])
        self.http(dict(mail_id=item["id"], quote_id=q["id"], quote_version=q["version"], action="link"),
                  status=409)
        self.assertNotEqual(mail_intake.request_key("000121"), mail_intake.request_key("121"))

    def test_restore_is_persistent_and_stale_editor_cannot_save(self):
        self.put("S2", message("first"), ["첨부 판독 실패"])
        item, = self.inbox()["items"]
        self.http(dict(mail_id=item["id"], action="dismiss"))
        app.initialize(self.path)
        dismissed, = self.inbox()["dismissed"]
        self.assertNotIn("body", dismissed)
        self.http(dict(mail_id=item["id"], mail_revision=dismissed["revision"], action="restore"))
        self.http(dict(mail_id=item["id"], action="dismiss"), status=409)
        draft = dict.fromkeys(app.TEXT_FIELDS, "")
        draft.update(item["draft"], id=str(uuid4()), approved=False, mail_id=item["id"], mail_revision=1)
        self.http(draft, "quotes", 409)
        restored, = self.inbox()["items"]
        draft["mail_revision"] = restored["revision"]
        self.http(draft, "quotes", 201)
        self.http(draft, "quotes", 200)
        self.assertEqual(len(self.inbox()["sources"]), 1)
        self.assertFalse(self.inbox()["items"])

    def test_delayed_duplicate_during_manual_edit_requires_confirmation(self):
        self.put("S1", message("pending"), ["첨부 판독 실패"])
        item, = self.inbox()["items"]
        self.put("S2", message("new"))
        draft = dict.fromkeys(app.TEXT_FIELDS, "")
        draft.update(item["draft"], id=str(uuid4()), approved=False, mail_id=item["id"])
        review = self.http(draft, "quotes", 409)["review"]
        draft["review_token"] = review["review_token"]
        self.http(draft, "quotes", 201)
        self.assertEqual(len(self.inbox()["sources"]), 2)

    def test_missing_site_can_be_supplemented_without_overriding_known_fields(self):
        self.put("S1", message("existing"))
        self.put("S5", message("incomplete", site="", day=1))
        item, = self.inbox()["items"]
        self.assertFalse(item["matches"])
        match, = self.http(route=f"quotes/matches?mail_id={item['id']}&site=SP%20100")["matches"]
        self.assertTrue(match["link_allowed"])
        self.http(dict(action="link", mail_id=item["id"], quote_id=match["id"],
                       quote_version=match["version"], supplement={"site": "SP 100"}))
        self.assertEqual(self.db.execute("SELECT received_date FROM quotes").fetchone()[0], "2026-12-01")
        self.put("S5", message("different", site="SP 345"), ["첨부 확인 필요"])
        another, = self.inbox()["items"]
        self.http(dict(action="link", mail_id=another["id"], quote_id=match["id"],
                       quote_version=match["version"] + 1, supplement={"site": "SP 100"}), status=409)

    def sync(self, *responses):
        with patch("graph_mail.get", side_effect=responses) as requests:
            graph_mail.sync(self.db, "strata2@example.org", "S2", "test", "2026-12-01T00:00:00Z")
            return requests

    def test_unreadable_generic_pdf_and_no_received_day_go_to_review(self):
        fwd = dict(id="f", subject="FW: Documents", hasAttachments=True,
                   receivedDateTime="2026-12-08T01:00:00Z", body={"content": "See attached."})
        unknown = message("date")
        del unknown["receivedDateTime"]
        self.sync({"value": [fwd, unknown], "@odata.deltaLink": "https://graph.microsoft.com/next"},
                  {"value": [{"name": "document.pdf", "id": "x", "size": 200}]}, {"contentBytes": "!"})
        no_day, failed = self.inbox()["items"]
        self.assertIn("missing", no_day["flags"])
        self.assertEqual(no_day["received_date"], "")
        self.assertIn("file", failed["flags"])
        self.assertFalse(self.inbox()["sources"])

    def test_sparse_delta_and_replay_after_partial_page(self):
        cursor = "https://graph.microsoft.com/new"
        page = {"value": [message("one"), {"id": "two"}, {"id": "gone", "@removed": {}}],
                "@odata.deltaLink": cursor}
        with self.assertRaises(TimeoutError):
            self.sync(page, TimeoutError())
        self.assertNotEqual(self.db.execute("SELECT cursor FROM mail_sync").fetchone()[0], cursor)
        self.assertEqual(len(self.inbox()["sources"]), 1)
        self.sync(page, message("two", "Wash garage"))
        self.assertEqual(len(self.inbox()["sources"]), 2)
        self.assertFalse(self.inbox()["items"])
        self.assertEqual(self.db.execute("SELECT cursor FROM mail_sync").fetchone()[0], cursor)

    def test_expired_cursor_replays_without_duplicates(self):
        first = {"value": [message("base")], "@odata.deltaLink": "https://graph.microsoft.com/saved"}
        self.sync(first)
        with self.assertRaises(HTTPError):
            self.sync(HTTPError("https://graph.microsoft.com/saved", 410, "Expired", None, None))
        calls = self.sync(first)
        self.assertIn("messages/delta?", calls.call_args.args[0])
        self.assertEqual(len(self.inbox()["sources"]), 1)
        self.assertFalse(self.inbox()["items"])
