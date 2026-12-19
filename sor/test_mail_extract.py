"""Synthetic request examples. No private documents or live Outlook calls."""
import base64
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import graph_mail
from mail_extract import extract_request
from mail_intake import ingest


def extract(subject, body="", files=(), issues=()):
    return extract_request(subject, body, files, issues, "S5", "example.org")


def doc(text, **page):
    return {"name": "document.pdf", "pages": [dict(text=text, **page)]}


class ExtractionTest(unittest.TestCase):
    def test_specialist_services_from_unlabelled_requests(self):
        for name, requests in [
            ("Handyman", ["Handyman services", "minor repairs", "fix the broken door handle", "핸디맨", "문고리 교체"]),
            ("Hard rubbish", ["hard rubbish collection", "bulky waste", "remove an old mattress", "대형 쓰레기 수거"]),
            ("Tree services", ["tree works outside U3", "tree removal", "trim the trees", "tree pruning",
                               "stump grinding", "arborist services", "가지치기", "수목 작업"]),
        ]:
            for work in requests:
                with self.subTest(work=work):
                    draft, reasons = extract("RFQ | SP 232", f"Please quote for {work}.")
                    self.assertEqual((draft["service"], reasons), (name, []))

    def test_form_and_capture_choose_job_over_headers(self):
        for title, job, expected in [
            ("Tree works", "Please reduce the crown of the tree.", "Tree services"),
            ("Handyman", "Replace the broken gate hinge.", "Handyman"),
            ("Hard rubbish", "Dispose of the old furniture.", "Hard rubbish"),
        ]:
            file = doc("Supplier: Example Cleaning\nJob Title: " + title +
                       "\nJob Description:\n" + job + "\nJob Issued By: Example Gardening",
                       ocr=True, layout={"site": "SP 234 (2 Tree Services Road)"}, confidence=95)
            draft, reasons = extract("FW: Quote request", "Please see attached.", [file])
            self.assertEqual((draft["service"], reasons), (expected, []))

    def test_service_conflicts_or_exclusions_require_manual_review(self):
        for work in ["No tree removal", "handyman or hard rubbish", "Tree removal and gardening",
                     "Cleaning\nTree pruning", "대형폐기물 수거 취소", "핸디맨 제외", "Tree services not required",
                     "Service: Handyman\nDescription: Hard rubbish removal"]:
            with self.subTest(work=work):
                draft, reasons = extract("RFQ SP 214", work, [doc("Job Description: Tree services")])
                self.assertEqual(draft["service"], "")
                self.assertTrue(reasons)
        draft, reasons = extract("RFQ SP 214", "See attached.", [
            doc("Job Description: Tree services", layout={"site": "SP 214", "serviceReview": True})])
        self.assertEqual(draft["service"], "")
        self.assertTrue(reasons)

    def test_no_trade_from_addresses_contacts_or_generic_maintenance(self):
        draft, reasons = extract("RFQ SP 241 (12 Handyman Road)", "From: Tree Services\n"
                                 "Please quote for cleaning.\nRegards,\nHard Rubbish")
        self.assertEqual((draft["service"], reasons), ("Cleaning", []))
        for text in ["Common area maintenance", "Tree at the entrance", "Bin service", "Repairs",
                     "weekly rubbish collection", "remove junk mail"]:
            draft, reasons = extract("RFQ SP 241", "Please quote for " + text)
            self.assertEqual(draft["service"], "")
            self.assertTrue(reasons)

    def test_natural_requests(self):
        for text, service in [
            ("Could you send us your price for monthly cleaning at SP 123?", "Cleaning"),
            ("Please provide an estimate for hedge trimming at SP 123.", "Gardening"),
            ("How much would you charge for weekly mowing at SP 123?", "Gardening"),
            ("RFQ - Pressure clean at SP 123", "Cleaning"),
            ("Pricing for gardening and cleaning at SP 123", "Cleaning & Gardening"),
            ("SP 123 정원 관리 견적 부탁드립니다", "Gardening"),
        ]:
            with self.subTest(text=text):
                draft, reasons = extract("New work", text)
                self.assertEqual(reasons, [])
                self.assertEqual((draft["site"], draft["service"], draft["description"]),
                                 ("SP 123", service, text))

    def test_non_requests_and_signature(self):
        for text in ["What is planned today?", "How much time is left?", "Attached is the monthly invoice.",
                     "Today's meeting\nKind regards,\nExample Cleaning\nCall for a quote."]:
            with self.subTest(text=text):
                self.assertIsNone(extract("Office", text, issues=["첨부 판독 실패 · logo.png"]))
        draft, reasons = extract("Quote request", "Please quote for weekly cleaning at 3 Oak Rd.\n"
                                  "Regards,\nExample Gardening\n19 Cedar Street\nABN: 11112222333")
        self.assertEqual(reasons, [])
        self.assertEqual(draft["site"], "3 Oak Rd")
        self.assertEqual(draft["service"], "Cleaning")

    def test_site_and_scope_from_different_sources(self):
        draft, reasons = extract("RFQ | SP 321", "See attachment.\nRegards,\n123 Office Road", [
            doc("Issued to\n99 Vendor Street\nClient Address and Contact Details\n"
                "Address: 15 South Ave, Example NSW\nQ.R. No. QR00012\nInvoice address: 44 North St"),
            doc("Job Description:\nWeekly carpet cleaning\nJob Issued By: Example")])
        self.assertEqual(reasons, [])
        self.assertEqual(draft, dict(site="SP 321 (15 South Ave, Example NSW)", request_number="QR00012",
                                     service="Cleaning", description="Weekly carpet cleaning"))

    def test_wrapped_scope_and_separate_billing_block(self):
        draft, reasons = extract("RFQ", "See attached.", [
            doc("Supplier\n99 Vendor Street\nJob Address\nStrata Plan 321\n15 South Ave\n"
                "Invoice\n44 North St\nPlease quote for weekly cleaning including\n"
                "all stairs and the rear entrance.\nNotes: billing information follows"),
            doc("Site access details available on request.")])
        self.assertEqual(reasons, [])
        self.assertEqual(draft["site"], "SP 321 (15 South Ave)")
        self.assertEqual(draft["description"], "Please quote for weekly cleaning including\n"
                                               "all stairs and the rear entrance.")

    def test_review_instead_of_guessing(self):
        request = "Please quote for cleaning at SP 321."
        for more in ["SP 456", "Please provide separate quotes", "Quote approved", "no gardening",
                     "Request number: Q14\nRequest number: Q15", "Description: A\nDescription: B",
                     "Site address: 1 Oak Street\nSite address: 3 Palm Avenue"]:
            with self.subTest(more=more):
                _, reasons = extract("New request", request + "\n" + more)
                self.assertTrue(reasons)
        for subject in ["RE: Quote", "Cancelled quotation", "Updated quote"]:
            self.assertTrue(extract(subject, request)[1])
        self.assertTrue(extract("Quotation", request, issues=["Attachment timeout"])[1])
        self.assertTrue(extract("Quotation", request, [doc("SP 321", ocr=True, confidence=34)])[1])
        self.assertTrue(extract("Quotation", request, [doc("SP 321", ocr=True, confidence=93,
                                                           layout={"ambiguousSite": True})])[1])

    def test_conflicting_subject_and_attachment(self):
        draft, reasons = extract("New Quotation Request | 234 1 East Road | Cleaning", "See attached.",
                                 [doc("SP 234\nJob Description: Weekly garden maintenance")])
        self.assertEqual(draft["service"], "")
        self.assertTrue(reasons)
        draft, reasons = extract("RFQ | SP 334", "See attached.", [
            doc("SP 334\nService: Cleaning\nDescription: Weekly lobby cleaning"),
            doc("SP 335\nService: Cleaning\nDescription: Weekly lobby cleaning")])
        self.assertTrue(reasons)
        self.assertEqual(draft["site"], "")

    def test_ocr_layout_wins_over_billing_and_postal_addresses(self):
        page = doc("Quote request / ID #009876\nSupplier: 21 North St\nInvoice: 41 East St\n"
                   "Job Description: Pressure cleaning\nJob Issued By: Example",
                   ocr=True, confidence=94, layout={"site": "Plan 223 (7 South Road)"})
        draft, reasons = extract("FWD", "", [page])
        self.assertEqual(reasons, [])
        self.assertEqual(draft["site"], "SP 223 (7 South Road)")
        self.assertEqual(draft["request_number"], "009876")

    def test_unusable_file_review_and_pagination(self):
        pages = [{"value": [{"name": "logo.jpg", "isInline": True},
                             {"id": "one", "name": "first.JPG", "size": 20}],
                  "@odata.nextLink": "next"},
                 {"contentBytes": "cGlj"},
                 {"value": [{"id": "two", "name": "bad.pdf", "size": 20},
                            {"name": "big.png", "size": 16 * 1024**2}, {"name": "extra.doc"}]},
                 {"contentBytes": "dGVzdA=="}]
        with patch("graph_mail.get", side_effect=pages), patch("graph_mail.read_attachment",
                side_effect=[[{"text": "SP 123"}], subprocess.TimeoutExpired("node", 90)]):
            files, errors = graph_mail.attachment_text("test", "mock")
        self.assertEqual([f["name"] for f in files], ["first.JPG"])
        self.assertEqual(len(errors), 3)
        self.assertTrue(extract("Quote request", "Please quote for gardening at SP 123.", files, errors)[1])

    def test_reject_invalid_input(self):
        for bad in ["!!!", "", None]:
            with self.assertRaises(ValueError):
                graph_mail.read_attachment(bad)
        with self.assertRaises(subprocess.CalledProcessError):
            graph_mail.read_attachment(base64.b64encode(b"plain text").decode())


class ResendTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "test.db"
        app.initialize(path)
        self.db = app.connect(path)
        self.addCleanup(self.db.close)

    def add(self, team, uid, body, files=()):
        mail = dict(id=uid, subject="Fwd: Quote request", receivedDateTime="2026-12-08T14:30:00Z",
                    body={"content": body})
        with self.db:
            ingest(self.db, team, mail, files, domain="example.org")
        return self.db.execute("SELECT * FROM mail_items WHERE team=? AND message_id=?", (team, uid)).fetchone()

    def test_document_and_email_refer_to_one_job(self):
        first = self.add("S1", "a", "See attached.", [
            doc("Q.R. No. QR00999\nSP 555\nIssue Date: 03/12/2026\nQuotation Due Date: 20/12/2026\n"
                "Job Description: Weekly window cleaning")])
        self.assertEqual(first["status"], "registered")
        for recipient in ["S1", "S5"]:
            follow = self.add(recipient, "b", "QR00999\nPlease send pricing for cleaning at SP 555.")
            self.assertEqual(follow["candidate"], first["quote_id"])
            self.assertEqual(follow["status"], "review")
        row, = self.db.execute("SELECT * FROM quotes").fetchall()
        self.assertEqual(row["received_date"], "2026-12-09")
        self.assertEqual(row["due_date"], "")
        self.assertEqual(row["team"], "S1")
        self.assertEqual(row["approved"], 0)
        self.assertEqual(row["sent_date"], "")

    def test_old_gardening_tree_quote_is_not_registered_twice(self):
        work = "Please quote for tree pruning at SP 777."
        old = self.add("S5", "a", work)
        with self.db:
            self.db.execute("UPDATE quotes SET service='Gardening' WHERE id=?", (old["quote_id"],))
        resent = self.add("S5", "b", work)
        self.assertEqual(resent["status"], "review")
        self.assertIsNone(resent["candidate"])
        self.assertEqual(self.db.execute("SELECT service FROM quotes").fetchall()[0][0], "Gardening")
        self.assertEqual(self.add("S5", "c", "Please quote for handyman work at SP 777.")["status"], "registered")
        self.assertEqual(self.db.execute("SELECT count(*) FROM quotes").fetchone()[0], 2)

    def test_specialists_register_once_and_mixed_service_waits(self):
        for index, service in enumerate(("Handyman", "Hard rubbish", "Tree services")):
            request = f"Please quote for {service} at SP {500 + index}."
            first = self.add("S2", str(index), request)
            repeat = self.add("S4", str(index), request)
            self.assertEqual((first["status"], json.loads(first["draft"])["service"]), ("registered", service))
            self.assertEqual((repeat["status"], repeat["candidate"]), ("review", first["quote_id"]))
        mixed = self.add("S5", "d", "Please quote for handyman and tree removal at SP 200.")
        self.assertEqual(mixed["status"], "review")
        self.assertFalse(json.loads(mixed["draft"])["service"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM quotes").fetchone()[0], 3)

    def test_conflicting_reference_not_linkable(self):
        self.add("S2", "orig", "QR00999\nPlease quote for cleaning at SP 555.")
        conflict = self.add("S3", "conflict", "QR00999\nPlease quote for mowing at SP 222.")
        self.assertEqual(conflict["status"], "review")
        self.assertIsNone(conflict["candidate"])

    def test_same_street_abbreviation_and_spelling(self):
        original = self.add("S2", "one", "Please quote for cleaning at 23 Hill Road.")
        repeated = self.add("S3", "two", "Please send pricing for cleaning at 23 Hill Rd.")
        self.assertEqual(repeated["status"], "review")
        self.assertEqual(repeated["candidate"], original["quote_id"])

    def test_forward_to_another_team_without_existing_record(self):
        m = self.add("S5", "forward", "From: Example\nTo: strata2@example.org\n"
                     "Please send a quote for gardening at SP 789.")
        self.assertEqual(m["status"], "review")
        self.assertIn("S2", " ".join(json.loads(m["reasons"])))
