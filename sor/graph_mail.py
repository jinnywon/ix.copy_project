"""Incremental, read-only Microsoft Graph inbox collector for the five SOR teams."""
import base64
import json
import os
import subprocess
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, urlopen

from mail_intake import ingest

BASE = "https://graph.microsoft.com/v1.0"
ROOT = Path(__file__).resolve().parent


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")


def get(url, token):
    if urlsplit(url).scheme != "https" or urlsplit(url).netloc != "graph.microsoft.com":
        raise ValueError("Unexpected Graph URL")
    headers = {"Authorization":"Bearer "+token, "Prefer":'IdType="ImmutableId", outlook.body-content-type="text"'}
    with urlopen(Request(url,headers=headers),timeout=35) as res:
        return json.load(res)


def attachment_text(base, token):
    texts, errors = [], []
    url = base + "/attachments?$select=id,name,isInline,size,contentType"
    while url:
        page = get(url, token)
        for item in page.get("value", []):
            if item.get("isInline"):
                continue
            name = item.get("name") or "Attachment"
            if not name.lower().endswith(".pdf") or item.get("size",0)>15*1024**2:
                errors.append("첨부 확인 필요 · "+name)
                continue
            try:
                data = get(base+"/attachments/"+quote(item["id"],safe=""), token)
            except HTTPError as err:
                if err.code not in (403,404):
                    raise
                errors.append("첨부를 열 수 없습니다 · "+name)
                continue
            try:
                result = subprocess.run(["node",str(ROOT/"read-mail-pdf.mjs")],
                    input=base64.b64decode(data["contentBytes"],validate=True), capture_output=True,timeout=40,check=True)
                texts.append(result.stdout.decode())
            except (KeyError,ValueError,OSError,subprocess.SubprocessError):
                errors.append("PDF를 판독하지 못했습니다 · "+name)
        url = page.get("@odata.nextLink")
    return texts, errors


def sync(db, mailbox, team, token, started):
    inbox = BASE+"/users/"+quote(mailbox,safe="")+"/mailFolders/inbox/messages/delta"
    stamp = started
    first = inbox+"?"+urlencode({"$filter":"receivedDateTime ge "+stamp,"$select":"id,subject,body,receivedDateTime,webLink,hasAttachments"})
    with db:
        db.execute("INSERT OR IGNORE INTO mail_sync(mailbox,cursor,initial_cursor) VALUES(?,?,?)",(mailbox,first,first))
    url = db.execute("SELECT cursor FROM mail_sync WHERE mailbox=?",(mailbox,)).fetchone()[0]
    while url:
        try:
            page = get(url,token)
        except HTTPError as err:
            if err.code==410:
                # Replay the inbox after a Graph cursor expires. Unique message keys make retries safe.
                with db:
                    db.execute("UPDATE mail_sync SET cursor=initial_cursor WHERE mailbox=?",(mailbox,))
            raise
        for mail in page["value"]:
            if "@removed" in mail or not mail.get("receivedDateTime"):
                continue
            if db.execute("SELECT 1 FROM mail_items WHERE team=? AND message_id=?",(team,mail["id"])).fetchone():
                continue
            files, issues = [], []
            if mail.get("hasAttachments"):
                try:
                    files,issues = attachment_text(BASE+"/users/"+quote(mailbox,safe="")+"/messages/"+quote(mail["id"],safe=""),token)
                except HTTPError as err:
                    if err.code not in (403,404):
                        raise
                    issues.append("메일 첨부 목록을 읽지 못했습니다.")
            with db:
                db.execute("BEGIN IMMEDIATE")
                ingest(db,team,mail,files,issues,mailbox.partition("@")[2])
        cursor = page.get("@odata.nextLink") or page["@odata.deltaLink"]
        with db:
            db.execute("UPDATE mail_sync SET cursor=?,checked=?,error=NULL WHERE mailbox=?",(cursor,now(),mailbox))
        url = page.get("@odata.nextLink")


def start(server, connect):
    domain = os.getenv("SOR_MAIL_DOMAIN","").strip().lower()
    settings = [os.getenv("SOR_GRAPH_"+k,"") for k in ("TENANT_ID","CLIENT_ID","CLIENT_SECRET")]
    server.mail_status = "Outlook 연결 대기"
    if not domain or not all(settings):
        return
    started = now()
    def run():
        while True:
            failures=[]
            try:
                tenant,client,secret = settings
                form = urlencode(dict(grant_type="client_credentials",client_id=client,client_secret=secret,
                                      scope="https://graph.microsoft.com/.default")).encode()
                with urlopen(Request("https://login.microsoftonline.com/"+quote(tenant,safe="")+"/oauth2/v2.0/token",data=form),timeout=30) as res:
                    token=json.load(res)["access_token"]
                with closing(connect(server.db_path)) as db:
                    for n in range(1,6):
                        try:
                            sync(db,f"strata{n}@{domain}",f"S{n}",token,started)
                        except Exception as err:
                            failures.append(f"S{n} ({getattr(err,'code',type(err).__name__)})")
                server.mail_status = ("메일 수집 재시도 예정 · "+", ".join(failures)) if failures else "최근 확인 · "+now()
            except Exception as err:
                server.mail_status = "Outlook 연결 재시도 예정 · "+str(getattr(err,"code",type(err).__name__))
            threading.Event().wait(60)
    threading.Thread(target=run,daemon=True,name="sor-inboxes").start()
