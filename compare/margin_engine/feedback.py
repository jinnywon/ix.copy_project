"""직원 피드백 → GitHub 이슈 (본문에 @claude 를 붙여 Claude 가 PR 을 만들도록). 사진은 저장소 compare/feedback/attachments/ 에 올리고 이슈에 넣는다.

환경변수
  GITHUB_ISSUES_TOKEN : fine-grained 토큰. 권한: Issues Read/write + Contents Read/write (사진 첨부용). Azure 앱 설정에만 둔다.
  GITHUB_REPO         : 기본 Timeless15000/ix
토큰이 없으면 GitHub 새 이슈 페이지 링크(제목·본문 미리 채움)를 대신 준다(사진은 못 붙임).
"""
from __future__ import annotations

import base64
import datetime
import os
import re
import secrets
import urllib.parse

DEFAULT_REPO = "Timeless15000/ix"
IMAGE_TYPES = ("png", "jpg", "jpeg", "gif", "webp")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
ATTACH_DIR = "compare/feedback/attachments"  # deploy.yml 이 compare/feedback/** 를 무시하므로 사진 커밋이 배포를 일으키지 않는다


def config() -> dict:
    return dict(token=os.environ.get("GITHUB_ISSUES_TOKEN", "").strip(), repo=os.environ.get("GITHUB_REPO", DEFAULT_REPO).strip() or DEFAULT_REPO)


def _headers(cfg: dict) -> dict:
    return {"Authorization": "Bearer " + cfg["token"], "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}


def build_body(text: str, who: str = "", kind: str = "", files: str = "", attachments: list[dict] | None = None) -> str:
    lines = ["@claude", "", (text or "").strip(), ""]
    if attachments:
        lines.append("첨부 사진:")
        for a in attachments:
            lines.append("![%s](%s)" % (a["name"], a["url"]))
            lines.append("(저장소 경로: `%s`)" % a["path"])
        lines.append("")
    lines.append("---")
    if kind:
        lines.append("종류: " + kind)
    if files:
        lines.append("관련 파일: " + files)
    lines.append("요청자: " + (who or "(모름)"))
    lines.append("접수: " + datetime.datetime.now().strftime("%Y-%m-%d %H:%M") + " (웹 화면에서 보냄)")
    return "\n".join(lines)


def new_issue_url(repo: str, title: str, body: str) -> str:
    return "https://github.com/%s/issues/new?%s" % (repo, urllib.parse.urlencode(dict(title=title, body=body), quote_via=urllib.parse.quote))


def _safe_name(name: str) -> str:
    n = re.sub(r"[^A-Za-z0-9._-]+", "_", name or "image").strip("._") or "image"
    return n[:60]


def upload_attachments(cfg: dict, files: list[tuple[str, bytes]], session=None) -> list[dict]:
    """사진들을 저장소 compare/feedback/attachments/<날짜-난수>/ 에 커밋하고 [{name, path, url}] 를 돌려준다."""
    import requests
    s = session or requests
    out = []
    if not files:
        return out
    folder = "%s/%s-%s" % (ATTACH_DIR, datetime.datetime.now().strftime("%Y%m%d-%H%M%S"), secrets.token_hex(3))
    for name, data in files:
        ext = (name.rsplit(".", 1)[-1].lower() if "." in name else "")
        if ext not in IMAGE_TYPES:
            raise RuntimeError("사진 파일만 붙일 수 있습니다 (png, jpg, gif, webp): %s" % name)
        if len(data) > MAX_IMAGE_BYTES:
            raise RuntimeError("사진이 너무 큽니다 (10MB 까지): %s" % name)
        path = "%s/%s" % (folder, _safe_name(name))
        r = s.put("https://api.github.com/repos/%s/contents/%s" % (cfg["repo"], path), headers=_headers(cfg),
                  json=dict(message="feedback attachment: " + _safe_name(name), content=base64.b64encode(data).decode()), timeout=60)
        if r.status_code not in (200, 201):
            raise RuntimeError("사진 올리기 실패 (%s): %s" % (r.status_code, r.text[:200]))
        out.append(dict(name=name, path=path, url="https://github.com/%s/blob/main/%s?raw=true" % (cfg["repo"], path)))
    return out


STATUS_OPEN, STATUS_WORKING, STATUS_DONE, STATUS_CANCELLED = "접수됨", "처리 중", "완료", "취소됨"


def _field(body: str, name: str) -> str:
    m = re.search(r"^%s:\s*(.+?)\s*$" % re.escape(name), body or "", re.M)
    return m.group(1) if m else ""


def issue_number_from_url(url: str) -> int | None:
    m = re.search(r"/issues/(\d+)", url or "")
    return int(m.group(1)) if m else None


def list_issues(cfg: dict, session=None, limit: int = 30) -> list[dict]:
    """웹 화면에서 보낸 피드백(라벨 feedback) 목록. 직원은 GitHub 저장소를 못 보므로(비공개 → 404) 화면에서 보여 준다.
    상태: 열림+답글 없음 = 접수됨, 열림+답글 있음 = 처리 중, 닫힘 = 완료, 닫힘(not_planned) = 취소됨."""
    import requests
    s = session or requests
    r = s.get("https://api.github.com/repos/%s/issues" % cfg["repo"], headers=_headers(cfg),
              params=dict(labels="feedback", state="all", per_page=limit, sort="created", direction="desc"), timeout=30)
    if r.status_code != 200:
        raise RuntimeError("피드백 목록 조회 실패 (%s): %s" % (r.status_code, r.text[:200]))
    out = []
    for it in r.json():
        if it.get("pull_request"):
            continue
        body = it.get("body") or ""
        if it.get("state") == "closed":
            status = STATUS_CANCELLED if it.get("state_reason") == "not_planned" else STATUS_DONE
        else:
            status = STATUS_WORKING if (it.get("comments") or 0) > 0 else STATUS_OPEN
        out.append(dict(number=it.get("number"), title=it.get("title") or "", state=it.get("state"), status=status,
                        who=_field(body, "요청자"), kind=_field(body, "종류"), files=_field(body, "관련 파일"),
                        created=(it.get("created_at") or "")[:10], closed=(it.get("closed_at") or "")[:10],
                        comments=it.get("comments") or 0, url=it.get("html_url") or ""))
    return out


def latest_comment(cfg: dict, number: int, session=None) -> dict | None:
    """이슈의 마지막 답글 (Claude 의 진행 답글을 화면에 보여 주려고). 없으면 None."""
    import requests
    s = session or requests
    r = s.get("https://api.github.com/repos/%s/issues/%d/comments" % (cfg["repo"], number), headers=_headers(cfg),
              params=dict(per_page=100), timeout=30)
    if r.status_code != 200:
        return None
    items = r.json() or []
    if not items:
        return None
    c = items[-1]
    return dict(user=(c.get("user") or {}).get("login", ""), body=(c.get("body") or "").strip(), at=(c.get("created_at") or "")[:16].replace("T", " "))


def cancel_issue(cfg: dict, number: int, who: str = "", session=None) -> None:
    """요청자가 웹 화면에서 취소: 취소 답글을 남기고 이슈를 not_planned 로 닫는다."""
    import requests
    s = session or requests
    r = s.post("https://api.github.com/repos/%s/issues/%d/comments" % (cfg["repo"], number), headers=_headers(cfg),
               json=dict(body="요청자(%s)가 웹 화면에서 이 요청을 취소했습니다. 처리하지 않습니다." % (who or "모름")), timeout=30)
    if r.status_code not in (200, 201):
        raise RuntimeError("취소 답글 실패 (%s): %s" % (r.status_code, r.text[:200]))
    r = s.patch("https://api.github.com/repos/%s/issues/%d" % (cfg["repo"], number), headers=_headers(cfg),
                json=dict(state="closed", state_reason="not_planned"), timeout=30)
    if r.status_code != 200:
        raise RuntimeError("이슈 닫기 실패 (%s): %s" % (r.status_code, r.text[:200]))


def create_issue(cfg: dict, title: str, body: str, session=None) -> str:
    """GitHub 이슈를 만들고 그 주소를 돌려준다."""
    import requests
    s = session or requests
    r = s.post("https://api.github.com/repos/%s/issues" % cfg["repo"], headers=_headers(cfg),
               json=dict(title=title, body=body, labels=["feedback"]), timeout=30)
    if r.status_code not in (200, 201):
        raise RuntimeError("GitHub 이슈 생성 실패 (%s): %s" % (r.status_code, r.text[:200]))
    return r.json().get("html_url", "")
