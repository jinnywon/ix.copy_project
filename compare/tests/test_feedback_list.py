"""피드백 목록·취소 (GitHub API 는 가짜 세션으로)."""
import pytest

from margin_engine.feedback import (STATUS_CANCELLED, STATUS_DONE, STATUS_OPEN, STATUS_WORKING, cancel_issue, issue_number_from_url,
                                    latest_comment, list_issues)

CFG = dict(token="t", repo="Timeless15000/ix")


class Resp:
    def __init__(self, code, data):
        self.status_code, self._data, self.text = code, data, str(data)

    def json(self):
        return self._data


class FakeSession:
    def __init__(self):
        self.calls = []

    def get(self, url, headers=None, params=None, timeout=None):
        self.calls.append(("get", url, params))
        if url.endswith("/issues"):
            return Resp(200, [
                dict(number=4, title="가드닝 매칭", state="open", comments=0, created_at="2026-09-25T01:00:00Z", html_url="https://github.com/x/issues/4",
                     body="@claude\n\n내용\n\n---\n종류: 매칭 오류\n요청자: amber@timelesscommercial.com.au\n접수: 2026-09-25 11:00 (웹 화면에서 보냄)"),
                dict(number=3, title="화면", state="open", comments=2, created_at="2026-09-24T01:00:00Z", html_url="", body="요청자: brian@timelesscommercial.com.au"),
                dict(number=2, title="테스트", state="closed", state_reason="completed", comments=1, created_at="2026-09-22T01:00:00Z", closed_at="2026-09-22T02:00:00Z", body=""),
                dict(number=1, title="중복", state="closed", state_reason="not_planned", comments=1, created_at="2026-09-21T01:00:00Z", body=""),
                dict(number=9, title="PR", state="open", pull_request=dict(url="x"), body=""),
            ])
        if url.endswith("/issues/3/comments"):
            return Resp(200, [dict(user=dict(login="brian"), body="첫 답글", created_at="2026-09-24T02:00:00Z"),
                              dict(user=dict(login="claude[bot]"), body="수정안 PR #12 를 만들었습니다.", created_at="2026-09-24T03:00:00Z")])
        return Resp(200, [])

    def post(self, url, headers=None, json=None, timeout=None):
        self.calls.append(("post", url, json))
        return Resp(201, {})

    def patch(self, url, headers=None, json=None, timeout=None):
        self.calls.append(("patch", url, json))
        return Resp(200, {})


def test_list_status_and_fields():
    s = FakeSession()
    items = list_issues(CFG, s)
    assert [i["number"] for i in items] == [4, 3, 2, 1]          # PR 은 뺀다
    by = {i["number"]: i for i in items}
    assert by[4]["status"] == STATUS_OPEN and by[4]["who"] == "amber@timelesscommercial.com.au" and by[4]["kind"] == "매칭 오류" and by[4]["created"] == "2026-09-25"
    assert by[3]["status"] == STATUS_WORKING and by[2]["status"] == STATUS_DONE and by[1]["status"] == STATUS_CANCELLED
    assert s.calls[0][2]["labels"] == "feedback" and s.calls[0][2]["state"] == "all"


def test_latest_comment_and_cancel():
    s = FakeSession()
    lc = latest_comment(CFG, 3, s)
    assert lc["user"] == "claude[bot]" and "PR #12" in lc["body"] and lc["at"] == "2026-09-24 03:00"
    assert latest_comment(CFG, 4, s) is None
    cancel_issue(CFG, 4, "amber@timelesscommercial.com.au", s)
    post = [c for c in s.calls if c[0] == "post"][0]
    patch = [c for c in s.calls if c[0] == "patch"][0]
    assert post[1].endswith("/issues/4/comments") and "amber@" in post[2]["body"] and "@claude" not in post[2]["body"]
    assert patch[1].endswith("/issues/4") and patch[2] == dict(state="closed", state_reason="not_planned")


def test_issue_number_from_url():
    assert issue_number_from_url("https://github.com/Timeless15000/ix/issues/4") == 4
    assert issue_number_from_url("") is None


def test_list_error():
    class Bad(FakeSession):
        def get(self, url, headers=None, params=None, timeout=None):
            return Resp(401, {"message": "Bad credentials"})
    with pytest.raises(RuntimeError):
        list_issues(CFG, Bad())
