"""직원용 웹 화면 (Streamlit).

    streamlit run app.py

왼쪽: Xero Repeating Invoice(Xero 에서 바로 가져오거나 추출 파일 업로드), 오른쪽: 서브 인보이스 업로드 → 비교 실행 → 통합 엑셀 내려받기.
업로드한 파일은 메모리에서만 처리하고 서버에 저장하지 않는다. Xero 연결 토큰만 DATA_DIR/xero_token.json 에 남는다.
비밀번호는 환경변수 APP_PASSWORD (없으면 로그인 없이 열림 - Azure 에서는 Microsoft 로그인이 앞단에 있음).
Xero 연결에는 환경변수 XERO_CLIENT_ID / XERO_CLIENT_SECRET (Azure 앱 설정) 이 필요하다.
"""
import datetime
import os
from zoneinfo import ZoneInfo
import traceback

import streamlit as st

from margin_engine import feedback, load_rules, run
from margin_engine import xero_api
from margin_engine.engine import detect_format

st.set_page_config(page_title="Invoice Review", page_icon="📊", layout="wide")

pw = os.environ.get("APP_PASSWORD", "")
if pw:
    if not st.session_state.get("ok"):
        st.title("Invoice Review")
        typed = st.text_input("비밀번호", type="password")
        if st.button("들어가기"):
            if typed == pw:
                st.session_state["ok"] = True
                st.rerun()
            else:
                st.error("비밀번호가 다릅니다.")
        st.stop()

# 같은 주소의 다른 화면으로 가는 메뉴: /compare(이 앱), /setup·/extra(xero-setup Node 앱이 같은 서버에서 앞단으로 돈다).
# SETUP_URL 환경변수를 주면 다른 서버 주소로 보낼 수 있다(비우면 같은 주소).
SETUP_URL = os.environ.get("SETUP_URL", "").rstrip("/")
sor_preview = (os.environ.get("IX_SOR_PREVIEW") == "1" or os.environ.get("IX_SOR_ENABLED") == "1")
menu = st.container(key="ix_views") if sor_preview else st
menu_html = (
    """<style>
    .ix-nav{display:flex;gap:.4rem;margin:-1rem 0 .6rem 0}
    .ix-nav a{padding:.35rem .9rem;border-radius:.5rem;font-size:.9rem;font-weight:600;text-decoration:none;color:#555;border:1px solid #e3e6ea}
    .ix-nav a:hover{background:#f2f4f7;color:#111}
    .ix-nav a.on{background:#e8f6fd;color:#0a7ab8;border-color:#bfe6f8}
    .skills-link{position:relative;border-color:#f3d36b!important;background:linear-gradient(135deg,#fff8e1,#ffffff)!important}.skills-link .sk-txt{background:linear-gradient(90deg,#a66f00,#f5b301,#e8590c,#a66f00);background-size:200% auto;-webkit-background-clip:text;background-clip:text;color:transparent;animation:skShine 3s linear infinite}.skills-link .sk-star{display:inline-block;margin-right:4px;color:#f5b301;animation:skTwinkle 1.6s ease-in-out infinite}.skills-link .sk-star2{position:absolute;top:-1px;right:2px;font-size:9px;line-height:1;color:#f5b301;animation:skTwinkle 1.6s ease-in-out .8s infinite}@keyframes skTwinkle{0%,100%{opacity:1;transform:scale(1) rotate(0deg)}50%{opacity:.3;transform:scale(.65) rotate(25deg)}}@keyframes skShine{to{background-position:200% center}}@media (prefers-reduced-motion:reduce){.skills-link .sk-star,.skills-link .sk-star2,.skills-link .sk-txt{animation:none}}
    </style>"""
    # 아래 HTML 은 들여쓰지 않는다. </style> 다음 줄이 4칸 들여쓰기면 마크다운이 코드 블록으로 보고 태그를 글자로 찍는다.
    + '<div class="ix-nav">'
    + ('<label class="ix-view"><input type="radio" name="ix-view" checked>Invoice Review</label>'
       if sor_preview else '<a class="on" href="%s/compare/" target="_self">Invoice Review</a>' % SETUP_URL)
    + '<a href="%s/setup" target="_self">Xero-Setup</a>' % SETUP_URL
    + '<a href="%s/extra" target="_self">Extra-Xero</a>' % SETUP_URL
    + '<a class="skills-link" href="%s/accounts/skills" target="_self"><span class="sk-star">★</span><span class="sk-txt">Skills</span><span class="sk-star2">✦</span></a>' % SETUP_URL
    + '<a href="%s/accounts" target="_self">Accounts</a>' % SETUP_URL
    + '<a href="%s/accounts/outstanding" target="_self">Outstanding payments</a>' % SETUP_URL
    + '<a href="%s/xero-app" target="_self">Apps</a>' % SETUP_URL
    + '<a href="%s/accounts/info" target="_self">Information</a>' % SETUP_URL
    + ('<label class="ix-view"><input id="ix-sor-tab" type="radio" name="ix-view" aria-controls="ix-sor-panel">SOR Quote/Termi</label>' if sor_preview else "")
    + "</div>"
)

if sor_preview:
    menu.html(menu_html)
    # All original invoice widgets follow this menu in the main Streamlit column.
    # Switching views hides them in place so uploaded files and unsaved fields survive.
    menu.markdown("""
<style>
.ix-nav:has(.ix-view) { flex-wrap:wrap; align-items:center }
.ix-nav .ix-view { position:relative; cursor:pointer; margin:0; padding:.35rem .9rem;
  border:1px solid #e3e6ea; border-radius:.5rem; color:#555; font-size:.9rem; font-weight:600 }
.ix-view input { position:absolute; opacity:0; width:1px; height:1px }
.ix-nav .ix-view:hover { background:#f2f4f7 }
.ix-nav .ix-view:has(:checked) { color:#0a7ab8; border-color:#bfe6f8; background:#e8f6fd }
.ix-view:has(:focus-visible) { outline:2px solid #16799f; outline-offset:2px }
#ix-sor-panel { display:none; width:100%; height:max(260px,calc(100dvh - 180px)); border:0 }
.st-key-ix_views:has(#ix-sor-tab:checked) #ix-sor-panel { display:block }
.st-key-ix_views:not(:has(#ix-sor-tab:checked)) [data-testid="stElementContainer"]:has(#ix-sor-panel) { display:none }
:is(.st-key-ix_views, :has(> .st-key-ix_views)):has(#ix-sor-tab:checked) ~ * { display:none !important }
</style>
<iframe id="ix-sor-panel" title="SOR Quote/Termi" loading="lazy" src="/sor/#ALL"></iframe>
""", unsafe_allow_html=True)
else:
    st.markdown(menu_html, unsafe_allow_html=True)

st.title("Invoice Review")
st.caption("Xero Repeating Invoice 와 서브 인보이스 파일을 비교해 담당자별 마진 엑셀을 만들어 줍니다.")

cfg = xero_api.config()
store = xero_api.TokenStore()

# Xero 로그인에서 돌아온 경우 (?code=…&state=…)
qp = st.query_params
if qp.get("code") and qp.get("state"):
    try:
        tenants = xero_api.complete_connection(cfg, store, qp["code"], qp["state"])
        st.success("Xero 연결 완료 - 조직 %d개: %s. 조직 목록에서 코드와 사용 여부를 확인하고 저장하세요." % (len(tenants), ", ".join(t["tenantName"] for t in tenants)))
    except Exception as e:
        st.error("Xero 연결 실패: %s" % e)
    st.query_params.clear()

@st.cache_data(ttl=26 * 60 * 60, show_spinner=False)
def _accounts_export(nonce, _who, slot=""):
    """추출 파일. nonce 0 = 디스크 사본이 마지막 12시 읽기 이후면 그것(로딩 없음; slot 이 바뀌면 새 캐시), 아니면 Accounts 저장본. nonce 가 바뀌면(새로 읽기)
    Xero 를 지금 읽는다. 실패는 캐시하지 않는다. (대표 2026-10-30: 저장된 것을 바로 보여주기)"""
    if nonce == 0:
        saved = xero_api.load_saved_export()
        if saved:
            return saved
    return xero_api.fetch_from_accounts(_who, fresh=nonce > 0)


left, right = st.columns(2, gap="large")

# ------------------------------------------------------------------ 1. Xero Repeating Invoice (왼쪽)
with left:
    st.subheader("1. Xero Repeating Invoice")
    # 기본: Accounts 앱의 Xero 연결로 5개 조직(TC 포함, 2026-11-17)을 자동으로 읽는다 — 다운로드·버튼 없이 (대표 요청 2026-10-19)
    try:
        who_xero = st.context.headers.get("X-MS-CLIENT-PRINCIPAL-NAME", "") or ""
    except Exception:
        who_xero = ""
    auto_ok = False
    xero_bytes = xero_name = None
    try:
        _nonce = st.session_state.get("acc_nonce", 0)
        if _nonce == 0 and xero_api.load_saved_export():
            xero_bytes, xero_name, _counts, _at = _accounts_export(_nonce, who_xero, xero_api.last_review_slot().isoformat())      # 저장본: 바로
        else:
            with st.spinner("Xero 에서 5개 조직(SOR · TF · TCCS · TPM · TC) 읽는 중…"):
                xero_bytes, xero_name, _counts, _at = _accounts_export(_nonce, who_xero, xero_api.last_review_slot().isoformat())
        auto_ok = True
        try:
            _when = datetime.datetime.fromisoformat(_at.replace("Z", "+00:00")).astimezone(ZoneInfo("Australia/Sydney")).strftime("%a %d %b, %I:%M %p")
        except Exception:
            _when = ""
        st.success("준비됨 (자동): " + " · ".join("%s %d개" % (k, v) for k, v in _counts.items()))
        # 언제 읽은 Xero 데이터인지 늘 잘 보이게 (대표 2026-10-22): 자동 읽기는 월–금 8시·14시, 그 사이는 이 사본을 씀
        if _when:
            st.markdown("🕒 **Xero 데이터: %s** &nbsp;·&nbsp; 자동 읽기 매일 12시 &nbsp;·&nbsp; 지금 읽으려면 \"새로 읽기\"" % _when)
        a1, a2 = st.columns(2)
        with a1:
            if st.button("새로 읽기 (지금 Xero)", use_container_width=True):
                st.session_state["acc_nonce"] = st.session_state.get("acc_nonce", 0) + 1; st.rerun()
        with a2:
            st.download_button("이 추출 파일 내려받기", xero_bytes, file_name=xero_name, use_container_width=True,
                               mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    except Exception as e:
        st.error("Xero 자동 가져오기 실패 - %s" % e)
        if st.button("다시 시도"):
            st.session_state["acc_nonce"] = st.session_state.get("acc_nonce", 0) + 1; st.rerun()

    if not auto_ok:   # 예비: 이 앱 자체의 Xero 연결 (예전 방식)
        tok = store.load()
        xero_bytes = st.session_state.get("xero_bytes"); xero_name = st.session_state.get("xero_name")

        if not (cfg["client_id"] and cfg["client_secret"]):
            st.info("Xero 자동 가져오기는 관리자가 앱 설정에 XERO_CLIENT_ID / XERO_CLIENT_SECRET 을 넣으면 켜집니다. 지금은 추출 파일을 올려 주세요.")
        elif tok.get("refresh_token"):
            tenants = store.tenants()
            active = store.active()
            st.write("연결됨: **%s** (연결 %s)" % (", ".join(t["entity"] for t in active) or "사용할 조직 없음", (tok.get("connected_at") or "")[:10]))
            if active and st.button("Xero 에서 Repeating Invoice 가져오기", type="primary", use_container_width=True):
                try:
                    with st.spinner("Xero 에서 가져오는 중…"):
                        data, name, counts = xero_api.fetch_export(cfg, store)
                    st.session_state["xero_bytes"], st.session_state["xero_name"] = data, name
                    xero_bytes, xero_name = data, name
                    st.session_state["xero_counts"] = counts
                except Exception as e:
                    st.error("가져오기 실패: %s" % e)
            if xero_bytes and st.session_state.get("xero_bytes"):
                counts = st.session_state.get("xero_counts") or {}
                st.success("준비됨: **%s**%s" % (xero_name, ("  ·  " + ", ".join("%s %d개" % (k, v) for k, v in counts.items())) if counts else ""))
                st.download_button("이 추출 파일 내려받기", xero_bytes, file_name=xero_name, mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            with st.expander("연결된 조직 목록 / 코드", expanded=not active):
                st.caption("코드는 추출 파일의 entity 열에 들어가고 서브 인보이스의 ENTITY(SOR, TCCS, TPM …)와 맞춰 비교합니다. 조직이 빠져 있으면 '조직 추가' 로 Xero 에서 그 조직을 허용하세요.")
                edited = st.data_editor(
                    [dict(사용=bool(t.get("use")), 코드=t.get("entity", ""), 조직=t["tenantName"]) for t in tenants],
                    column_config={"조직": st.column_config.TextColumn(disabled=True), "코드": st.column_config.TextColumn(max_chars=8)},
                    hide_index=True, use_container_width=True, key="tenant_editor")
                b1, b2, b3 = st.columns(3)
                with b1:
                    if st.button("조직 설정 저장"):
                        new = []
                        for t, row in zip(tenants, edited):
                            new.append(dict(t, use=bool(row["사용"]), entity=str(row["코드"] or "").strip().upper()))
                        xero_api.set_tenants(store, new); st.rerun()
                with b2:
                    st.link_button("조직 추가 (다시 연결)", xero_api.auth_url(cfg, xero_api.new_state(store)))
                with b3:
                    if st.button("연결 끊기"):
                        store.clear(); st.session_state.pop("xero_bytes", None); st.rerun()
        else:
            st.link_button("Xero 연결 (한 번만)", xero_api.auth_url(cfg, xero_api.new_state(store)))
            st.caption("Xero 로그인 → 조직 선택(여러 개 가능) → 허용. 그 뒤로는 버튼 하나로 최신 Repeating Invoice 를 가져옵니다.")

    with st.expander("추출 파일을 직접 올리기 (가져오기 대신)", expanded=not xero_bytes):
        xero_file = st.file_uploader("Xero 추출 파일", type=["xlsx"], label_visibility="collapsed")
    if xero_file is not None:
        xero_bytes, xero_name = xero_file.getvalue(), xero_file.name
        st.caption("올린 파일 사용: %s" % xero_name)

# ------------------------------------------------------------------ 2. 서브 인보이스 (오른쪽)
with right:
    st.subheader("2. 서브 인보이스")
    st.markdown("<style>.st-key-sub_upload div[data-testid='stFileUploaderDropzone']{min-height:190px}</style>", unsafe_allow_html=True)
    with st.container(key="sub_upload"):     # 이 업로드 칸만 크게 (드래그 영역)
        inv_file = st.file_uploader("서브 인보이스 파일", type=["xlsx"], label_visibility="collapsed")
    sheet_choice = "ALL"
    if inv_file is not None:
        import openpyxl, io
        try:
            wb_ = openpyxl.load_workbook(io.BytesIO(inv_file.getvalue()), data_only=True)
            R0 = load_rules()
            options = ["전체(ALL)"] + [n for n in wb_.sheetnames if n not in R0.skip_sheets and detect_format(wb_[n]) is not None]
            pick = st.selectbox("담당자 시트", options)
            sheet_choice = "ALL" if pick.startswith("전체") else pick
        except Exception:
            pass

# ------------------------------------------------------------------ 3. 실행
st.divider()
if st.button("비교 실행", type="primary", disabled=not (xero_bytes and inv_file)):
    try:
        with st.spinner("계산 중…"):
            data, results = run(xero_bytes, inv_file.getvalue(), sheets=sheet_choice, xero_label=xero_name or "")
        today = datetime.date.today().strftime("%d%m%y")
        out_name = "Xero_Margin_%s_%s.xlsx" % (today, "ALL" if sheet_choice == "ALL" else sheet_choice)
        st.success("완료")
        st.download_button("결과 엑셀 내려받기", data, file_name=out_name, mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        rows = [dict(담당자=r["sheet"], 서브라인=r["sub_lines"], 미매칭=r["unmatched"], 주소수정=r.get("name_fix", 0), 확인필요=r["flags"],
                     SUB_WEEK=round(r["sw"], 2), XERO_WEEK=round(r["xw"], 2), Margin=("%.1f%%" % (r["margin"] * 100)) if r["margin"] is not None else "-") for r in results]
        st.dataframe(rows, use_container_width=True, hide_index=True)
    except Exception as e:  # 직원이 보는 화면이므로 원인을 그대로 보여준다
        st.error("실패: %s" % e)
        st.code(traceback.format_exc())

# ------------------------------------------------------------------ 4. 수정 요청 / 피드백
st.divider()
st.subheader("수정 요청 · 피드백")
st.caption("틀리게 잡힌 곳, 바꾸고 싶은 규칙, 추가하고 싶은 기능을 그냥 적어 보내세요. 어느 파일·어느 담당자 시트·몇 행인지 적으면 더 빨리 고쳐집니다. 접수되면 Claude 가 수정안(PR)을 만들고 대표 승인 후 반영됩니다.")
fb = feedback.config()
try:
    who = st.context.headers.get("X-MS-CLIENT-PRINCIPAL-NAME", "") or ""     # Azure 로그인 사용자 (Easy Auth)
except Exception:
    who = ""


@st.cache_data(ttl=60, show_spinner=False)
def _fb_list(repo):
    return feedback.list_issues(dict(fb, repo=repo))


@st.cache_data(ttl=60, show_spinner=False)
def _fb_comment(repo, number):
    return feedback.latest_comment(dict(fb, repo=repo), number)
# 흐름: 폼 작성 → 보내기 → (확인 상자에서 내용 다시 보고) 이대로 보내기 → 접수. 실수로 눌러도 바로 나가지 않는다 (직원 요청 2026-09-25).
FB_KEYS = ("fb_title", "fb_kind", "fb_text", "fb_files", "fb_images")
if st.session_state.pop("fb_clear", False):          # 접수 뒤 폼 비우기 (위젯이 만들어지기 전에 값을 지워야 함)
    for k in FB_KEYS:
        st.session_state.pop(k, None)
if st.session_state.get("fb_msg"):
    _kind, _msg = st.session_state.pop("fb_msg")
    getattr(st, _kind)(_msg)
with st.form("feedback_form"):
    f1, f2 = st.columns([3, 1])
    with f1:
        fb_title = st.text_input("제목", placeholder="예: Full Gardening 에서 SP 48501 이 청소 라인과 매칭됨", key="fb_title")
    with f2:
        fb_kind = st.selectbox("종류", ["매칭 오류", "계산/마진", "화면", "새 기능", "기타"], key="fb_kind")
    fb_text = st.text_area("내용", height=140, placeholder="무엇이 어떻게 나왔고, 어떻게 나와야 하는지 적어 주세요.", key="fb_text")
    fb_files = st.text_input("관련 파일 / 시트 / 행 (선택)", placeholder="예: 13092026 W1 파일, 석지성(Max) 시트 45행", key="fb_files")
    fb_images = st.file_uploader("사진 / 스크린샷 (선택, 여러 장 가능 - 여기에 드래그)", type=list(feedback.IMAGE_TYPES), accept_multiple_files=True, key="fb_images")
    sent = st.form_submit_button("보내기", type="primary")
if sent:
    if not (fb_title.strip() and fb_text.strip()):
        st.warning("제목과 내용을 적어 주세요.")
    else:
        st.session_state["fb_draft"] = dict(title=fb_title.strip(), kind=fb_kind, text=fb_text.strip(), files=fb_files.strip(),
                                            images=[(f.name, f.getvalue()) for f in (fb_images or [])])

draft = st.session_state.get("fb_draft")
if draft:
    with st.container(border=True):
        st.markdown("**보내기 전에 확인하세요.** 아래 내용 그대로 접수됩니다. 고칠 게 있으면 '고치기' 를 누르고 위 칸을 수정한 뒤 다시 보내기를 누르세요.")
        st.text("제목: %s\n종류: %s\n요청자: %s" % (draft["title"], draft["kind"], who or "(모름)"))
        st.text(draft["text"])
        if draft["files"]:
            st.text("관련 파일: " + draft["files"])
        if draft["images"]:
            st.image([b for _, b in draft["images"]], width=220, caption=[n for n, _ in draft["images"]])
        c1, c2, _ = st.columns([1, 1, 3])
        go = c1.button("이대로 보내기", type="primary", use_container_width=True)
        fix = c2.button("고치기 (보내지 않음)", use_container_width=True)
    if fix:
        st.session_state.pop("fb_draft", None); st.rerun()
    if go:
        body = feedback.build_body(draft["text"], who=who, kind=draft["kind"], files=draft["files"])
        if fb["token"]:
            try:
                atts, att_err = [], ""
                try:
                    atts = feedback.upload_attachments(fb, draft["images"])
                except Exception as e:      # 사진은 못 붙여도 글은 접수한다 (토큰에 Contents 권한이 없으면 403)
                    att_err = str(e)
                text = draft["text"] if not att_err else draft["text"] + "\n\n(사진 %d장을 첨부하려 했으나 올리지 못함: %s)" % (len(draft["images"]), att_err[:160])
                body = feedback.build_body(text, who=who, kind=draft["kind"], files=draft["files"], attachments=atts)
                url = feedback.create_issue(fb, draft["title"], body)
                num = feedback.issue_number_from_url(url)
                msg = "접수됐습니다 (접수 번호 #%s%s). 진행 상황은 아래 '접수된 피드백' 에서 볼 수 있습니다." % (num or "?", (", 사진 %d장 포함" % len(atts)) if atts else "")
                if att_err:
                    msg += " 사진은 올리지 못했습니다 (%s) - 내용에 그 사실을 적어 두었습니다." % att_err[:120]
                st.session_state["fb_msg"] = ("success", msg)
                st.session_state.pop("fb_draft", None); st.session_state["fb_clear"] = True
                _fb_list.clear(); _fb_comment.clear()
                st.rerun()
            except Exception as e:
                st.error("보내기 실패: %s" % e)
                st.link_button("GitHub 에서 직접 올리기", feedback.new_issue_url(fb["repo"], draft["title"], body))
        else:
            st.info("서버에 GitHub 토큰이 없어 직접 올려야 합니다. 아래 버튼을 누르면 내용이 채워진 이슈 화면이 열립니다.")
            st.link_button("GitHub 에서 올리기", feedback.new_issue_url(fb["repo"], draft["title"], body))

# ---- 접수된 피드백 목록 (직원은 GitHub 저장소를 못 보므로 여기서 상태를 보여 준다). 요청자는 자기 요청을 취소할 수 있다.
if fb["token"]:
    st.markdown("##### 접수된 피드백")
    st.caption("상태: 접수됨 → 처리 중(Claude 가 답글·수정안 작성) → 완료. 잘못 보냈거나 중복이면 본인 요청은 '취소' 로 닫을 수 있습니다. 목록은 1분마다 새로 읽습니다.")
    try:
        issues = _fb_list(fb["repo"])
    except Exception as e:
        issues = []; st.caption("목록을 불러오지 못했습니다: %s" % e)
    if not issues:
        st.caption("아직 접수된 피드백이 없습니다.")
    me = (who or "").strip().lower()
    cancel_target = st.session_state.get("fb_cancel")
    for it in issues[:25]:
        mine = bool(me) and it["who"].strip().lower() == me
        icon = {"접수됨": "🟡", "처리 중": "🔵", "완료": "🟢", "취소됨": "⚪"}.get(it["status"], "")
        c1, c2 = st.columns([6, 1])
        with c1:
            st.markdown("%s **#%d %s** · %s · %s · %s%s" % (icon, it["number"], it["title"].replace("*", "\\*"), it["status"], it["kind"] or "-", it["created"],
                                                          (" · " + it["who"].split("@")[0]) if it["who"] else ""))
            if it["state"] == "open" and it["comments"]:
                lc = _fb_comment(fb["repo"], it["number"])
                if lc:
                    st.caption("마지막 답글 (%s, %s): %s" % (lc["user"], lc["at"], lc["body"][:220].replace("\n", " ") + ("…" if len(lc["body"]) > 220 else "")))
        with c2:
            if it["state"] == "open" and mine:
                if cancel_target == it["number"]:
                    if st.button("정말 취소", key="fb_cancel_yes_%d" % it["number"], type="primary", use_container_width=True):
                        try:
                            feedback.cancel_issue(fb, it["number"], who)
                            st.session_state["fb_msg"] = ("info", "#%d 요청을 취소했습니다." % it["number"])
                        except Exception as e:
                            st.session_state["fb_msg"] = ("error", "취소 실패: %s" % e)
                        st.session_state.pop("fb_cancel", None); _fb_list.clear(); st.rerun()
                    if st.button("아니오", key="fb_cancel_no_%d" % it["number"], use_container_width=True):
                        st.session_state.pop("fb_cancel", None); st.rerun()
                elif st.button("취소", key="fb_cancel_%d" % it["number"], use_container_width=True):
                    st.session_state["fb_cancel"] = it["number"]; st.rerun()

st.divider()
st.markdown(
    "**읽는 법** · Margin = (Per Service − SUB Service) ÷ Per Service, 회당 기준. 25% 미만 빨강, 40% 이상 노랑, 50% 이상 빨강+노랑(계산 오류 의심, 하단 4번 리스트 확인). "
    "고객명이 Xero와 다르면 C열 Address 를 Xero 이름으로 바꾸고 원래 주소는 Incorrect Address 열에 남깁니다. Extras Below 아래는 비교하지 않습니다."
)
