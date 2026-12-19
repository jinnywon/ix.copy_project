import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import app
import graph_mail
from mail_intake import ingest


class MailIntakeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "quotes.db"
        app.initialize(path)
        self.db = app.connect(path)
        self.addCleanup(self.db.close)

    def message(self, uid, detail="Wash steps", service="Cleaning", extra=""):
        return dict(id=uid,subject="Quote request",receivedDateTime="2026-12-08T16:00:00Z",
                    body=dict(content=f"SP 123\nService: {service}\nDescription: {detail}\n{extra}"),
                    webLink="https://outlook.office.com/mail/test")

    def add(self, team, mail, **options):
        with self.db:
            ingest(self.db,team,mail,**options)

    def items(self):
        return self.db.execute("SELECT * FROM mail_items ORDER BY id").fetchall()

    def test_team_two_requires_review_of_combined_service(self):
        self.add("S2", self.message("mixed", service="Cleaning and Gardening"))
        item, = self.items()
        self.assertEqual(item["status"], "review")
        self.assertIn("S2", " ".join(json.loads(item["reasons"])))
        self.assertIsNone(self.db.execute("SELECT id FROM quotes").fetchone())
        self.add("S5", self.message("mixed", service="Cleaning and Gardening"))
        quote, = self.db.execute("SELECT * FROM quotes").fetchall()
        self.assertEqual((quote["team"], quote["service"], quote["team_force"]), ("S5", "Cleaning & Gardening", 0))
        with self.db:
            self.db.execute("UPDATE quotes SET service='Cleaning + Gardening'")
        self.add("S5", self.message("resent", service="Cleaning & Gardening"))
        self.assertEqual(self.items()[-1]["candidate"], quote["id"])

    def test_repeat_cross_team_and_new_work(self):
        self.add("S3",self.message("a"))
        self.add("S3",self.message("a"))
        self.add("S3",self.message("resend"))
        self.add("S5",self.message("forward"))
        self.add("S5",self.message("changed",detail="Wash garage"))
        self.add("S5",self.message("service",service="Gardening"))
        original,repeat,forward,description,service=self.items()
        self.assertEqual([original["status"],repeat["status"],forward["status"],description["status"],service["status"]],
                         ["registered","review","review","registered","registered"])
        self.assertEqual(forward["candidate"],original["quote_id"])
        notice=" ".join(json.loads(forward["reasons"]))
        for fragment in ["2026-12-09","S3","S5"]:
            self.assertIn(fragment,notice)

    def test_ambiguous_sites_and_attachments(self):
        self.add("S1",self.message("sites",extra="Site address: 3 Hill Rd\nSite address: 4 Glen St"),issues=["PDF를 판독하지 못했습니다"])
        item=self.items()[0]
        self.assertEqual(item["status"],"review")
        self.assertIn("여러 현장"," ".join(json.loads(item["reasons"])))
        self.assertIn("PDF"," ".join(json.loads(item["reasons"])))
        self.assertIn("outlook",item["link"])
        self.assertIn("4 Glen",item["body"])

    def test_forward_header_without_previous_quote(self):
        m=self.message("f")
        m["body"]["content"]="From: Example\nTo: strata3@example.org\n"+m["body"]["content"]
        self.add("S5",m,domain="example.org")
        self.assertIn("S3"," ".join(json.loads(self.items()[0]["reasons"])))

    def test_review_actions_over_http(self):
        from http.server import ThreadingHTTPServer
        from threading import Thread
        from urllib.request import Request,urlopen
        from urllib.error import HTTPError
        from uuid import uuid4
        self.add("S3",self.message("first"))
        self.add("S5",self.message("forward"))
        self.add("S2",self.message("unreadable",detail="Other"),issues=["Unreadable attachment"])
        server = ThreadingHTTPServer(("127.0.0.1",0),app.Handler)
        server.access = app.access.Policy.local("admin")
        self.addCleanup(server.server_close)
        server.frontend_port = server.server_port
        server.mail_status = "test"
        server.db_path = self.db.execute("PRAGMA database_list").fetchone()["file"]
        Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.shutdown)
        def request(path, payload=None):
            data=json.dumps(payload).encode() if payload is not None else None
            with urlopen(Request(f"http://127.0.0.1:{server.server_port}/sor/api/"+path,data=data,
                                 headers={"Content-Type":"application/json"})) as res:
                return json.load(res)
        inbox=request("mail")
        self.assertEqual(len(inbox["items"]),2)
        third,second=inbox["items"]
        request("mail/resolve",{"mail_id":second["id"],"action":"link"})
        draft=dict.fromkeys(app.TEXT_FIELDS,"")
        draft.update(third["draft"],id=str(uuid4()),approved=False,mail_id=third["id"])
        saved=request("quotes",draft)
        self.assertEqual(saved["team"],"S2")
        self.assertEqual(request("mail")["items"],[])
        self.assertEqual(len(request("mail")["sources"]),3)
        with self.assertRaises(HTTPError) as caught:
            request("mail/resolve",{"mail_id":third["id"],"action":"dismiss"})
        self.assertEqual(caught.exception.code,409)

    def test_graph_checkpoints_all_five_inboxes(self):
        for n in range(1,6):
            with patch("graph_mail.get",return_value={"value":[self.message(str(n),detail=f"Task {n}")],"@odata.deltaLink":"https://graph.microsoft.com/saved"}) as get:
                graph_mail.sync(self.db,f"strata{n}@example.org",f"S{n}","test","2026-12-01T00:00:00Z")
                self.assertIn(f"strata{n}%40example.org",get.call_args.args[0])
                graph_mail.sync(self.db,f"strata{n}@example.org",f"S{n}","test","2026-12-02T00:00:00Z")
                self.assertEqual(get.call_args.args[0],"https://graph.microsoft.com/saved")
        self.assertEqual([r["team"] for r in self.items()],[f"S{n}" for n in range(1,6)])


if __name__=="__main__":
    unittest.main()
