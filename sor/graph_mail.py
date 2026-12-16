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


MAX_ATTACHMENT_BYTES = 15 * 1024**2
MAX_FILES = 8
MAX_MESSAGE_BYTES = 40 * 1024**2


def read_attachment(encoded):
    if not isinstance(encoded, str) or len(encoded) > MAX_ATTACHMENT_BYTES * 4 // 3 + 4:
        raise ValueError("Invalid attachment")
    raw = base64.b64decode(encoded, validate=True)
    if not raw or len(raw) > MAX_ATTACHMENT_BYTES:
        raise ValueError("Invalid attachment size")
    # No mailbox credentials or Graph URLs go to the document parser.
    env = {k: v for k, v in os.environ.items() if k.upper() in
           {"PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "HOME", "USERPROFILE"}}
    result = subprocess.run(["node", str(ROOT / "read-mail-pdf.mjs")], input=raw,
                            capture_output=True, timeout=90, check=True, env=env)
    pages = json.loads(result.stdout)
    if not isinstance(pages, list) or not pages or not all(
            isinstance(p, dict) and isinstance(p.get("text"), str) for p in pages):
        raise ValueError("Invalid document output")
    return pages


def attachment_text(base, token):
    documents, errors = [], []
    count = total = 0
    url = base + "/attachments?$select=id,name,isInline,size,contentType"
    while url:
        page = get(url, token)
        for item in page.get("value", []):
            if item.get("isInline"):
                continue
            name = (item.get("name") or "Attachment")[:200]
            mime = (item.get("contentType") or "").split(";")[0].lower()
            size = item.get("size") or 0
            if not (name.lower().endswith((".pdf", ".png", ".jpg", ".jpeg")) or
                    mime in {"application/pdf", "image/png", "image/jpeg"}):
                errors.append("첨부 확인 필요 · " + name)
                continue
            if size > MAX_ATTACHMENT_BYTES:
                errors.append("15 MB 초과 · " + name)
                continue
            count += 1
            total += size
            if count > MAX_FILES or total > MAX_MESSAGE_BYTES:
                errors.append("첨부파일 수 또는 총 용량 초과 · 나머지 첨부 확인 필요")
                return documents, errors
            try:
                data = get(base+"/attachments/"+quote(item["id"],safe=""), token)
            except HTTPError as err:
                if err.code not in (403,404):
                    raise
                errors.append("첨부를 열 수 없습니다 · "+name)
                continue
            try:
                pages = read_attachment(data["contentBytes"])
                documents.append({"name": name, "pages": pages})
                if any(not p["text"].strip() for p in pages):
                    errors.append("읽지 못한 페이지 확인 필요 · " + name)
            except (KeyError, ValueError, OSError, subprocess.SubprocessError):
                errors.append("첨부 판독 실패 · " + name)
        url = page.get("@odata.nextLink")
    return documents, errors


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
            if "@removed" in mail:
                continue
            if db.execute("SELECT 1 FROM mail_items WHERE team=? AND message_id=?",(team,mail["id"])).fetchone():
                continue
            files, issues = [], []
            message_url = BASE+"/users/"+quote(mailbox,safe="")+"/messages/"+quote(mail["id"],safe="")
            if not mail.get("subject") and not mail.get("body") and not mail.get("hasAttachments"):
                # A sparse delta must be read before its checkpoint can be acknowledged.
                try:
                    mail = {**mail, **get(message_url, token)}
                except HTTPError as err:
                    if err.code not in (403, 404):
                        raise
                    issues.append("메일 본문을 읽지 못했습니다.")
            if mail.get("hasAttachments"):
                try:
                    files, issues = attachment_text(message_url, token)
                    if not files and not issues:
                        issues.append("메일 첨부 목록에 읽을 수 있는 파일이 없습니다.")
                except HTTPError as err:
                    if err.code not in (403,404):
                        raise
                    issues.append("메일 첨부 목록을 읽지 못했습니다.")
            with db:
                db.execute("BEGIN IMMEDIATE")
                ingest(db,team,mail,files,issues,mailbox.partition("@")[2])
        cursor = page.get("@odata.nextLink") or page["@odata.deltaLink"]
        if not cursor or cursor == url and page.get("@odata.nextLink"):
            raise ValueError("Invalid mailbox checkpoint")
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
