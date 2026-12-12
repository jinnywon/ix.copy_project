"""직원 피드백 → GitHub 이슈 (네트워크 없이 가짜 세션)."""
import pytest

from margin_engine.feedback import build_body, config, create_issue, new_issue_url


class FakeSession:
    def __init__(self, code=201):
        self.code = code; self.sent = None

    class R:
        def __init__(self, j, code):
            self._j, self.status_code, self.text = j, code, "err"

        def json(self):
            return self._j

    def post(self, url, headers=None, json=None, timeout=None):
        self.sent = (url, headers, json)
        return self.R(dict(html_url="https://github.com/o/r/issues/7"), self.code)


def test_body_has_claude_mention_and_requester():
    b = build_body("가드닝 시트에서 SP 100 이 안 잡혀요", who="kim@timelesscommercial.com.au", kind="매칭 오류", files="W1 파일")
    assert b.startswith("@claude\n") and "SP 100" in b and "요청자: kim@" in b and "종류: 매칭 오류" in b and "관련 파일: W1 파일" in b


def test_create_issue(monkeypatch):
    monkeypatch.setenv("GITHUB_ISSUES_TOKEN", "tok"); monkeypatch.setenv("GITHUB_REPO", "o/r")
    cfg = config(); s = FakeSession()
    url = create_issue(cfg, "제목", "본문", s)
    assert url.endswith("/issues/7")
    u, h, j = s.sent
    assert u == "https://api.github.com/repos/o/r/issues" and h["Authorization"] == "Bearer tok" and j["title"] == "제목" and "feedback" in j["labels"]
    with pytest.raises(RuntimeError):
        create_issue(cfg, "x", "y", FakeSession(code=401))


def test_fallback_url():
    u = new_issue_url("o/r", "제목 A", "@claude\n본문")
    assert u.startswith("https://github.com/o/r/issues/new?") and "title=%EC%A0%9C%EB%AA%A9%20A" in u and "body=%40claude" in u


def test_upload_attachments_and_body(monkeypatch):
    from margin_engine.feedback import upload_attachments

    class S:
        def __init__(self):
            self.puts = []

        class R:
            status_code = 201; text = ""

            def json(self):
                return {}

        def put(self, url, headers=None, json=None, timeout=None):
            self.puts.append((url, json["message"], len(json["content"])))
            return self.R()

    monkeypatch.setenv("GITHUB_ISSUES_TOKEN", "tok"); monkeypatch.setenv("GITHUB_REPO", "o/r")
    cfg = config(); s = S()
    atts = upload_attachments(cfg, [("화면 캡처 1.png", b"\x89PNG..."), ("b.jpg", b"jpg")], s)
    assert len(atts) == 2 and atts[0]["path"].startswith("compare/feedback/attachments/") and atts[0]["path"].endswith(".png")
    assert atts[0]["url"] == "https://github.com/o/r/blob/main/%s?raw=true" % atts[0]["path"]
    assert s.puts[0][0].startswith("https://api.github.com/repos/o/r/contents/compare/feedback/attachments/")
    body = build_body("내용", who="a@b", attachments=atts)
    assert "![화면 캡처 1.png](https://github.com/o/r/blob/main/" in body and "저장소 경로" in body
    with pytest.raises(RuntimeError):
        upload_attachments(cfg, [("data.xlsx", b"x")], s)          # 사진만
    with pytest.raises(RuntimeError):
        upload_attachments(cfg, [("big.png", b"0" * (10 * 1024 * 1024 + 1))], s)
