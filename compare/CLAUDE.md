# xero-margin-check

Xero 반복 인보이스(SOR Services 고객 청구 단가) vs 서브(Big Mountain) 인보이스 단가를 비교해 마진율을 내는 도구.
직원이 GitHub 이슈에 요청을 적으면 Claude 가 이 저장소 안에서 고친다. 아래 규칙은 대표가 확정한 것이므로 요청이 없는 한 바꾸지 않는다.

## 구조
- `margin_engine/rules.py` : 규칙 기본값 + `rules/rules.xlsx` 로더. 직원이 코드 없이 바꾸는 것은 전부 rules.xlsx 에 있어야 한다.
- `margin_engine/engine.py` : 읽기·매칭. `analyze_sheet()` 가 ctx 를 돌려준다.
- `margin_engine/writer.py` : 엑셀 쓰기(Review 시트 오른쪽 열, 하단 리스트, 요약 시트).
- `margin_engine/__init__.py` : `run(xero_file, invoice_file, rules_path, sheets)` 공개 API.
- `app.py` : Streamlit 화면. `run_local.py` : CLI.
- `tests/` : 가짜 데이터 회귀 테스트. **실제 고객 데이터는 절대 저장소에 넣지 않는다.**

## 먼저 할 일
```
pip install -r requirements.txt
python -m pytest -q
```
수정 후에도 `python -m pytest -q` 가 전부 통과해야 한다. 규칙을 일부러 바꾸는 요청이면 테스트 기대값도 같이 바꾸고 PR 설명에 "규칙 변경" 이라고 적는다.

## 확정된 규칙 (요약)
입력 구조 (서브 인보이스는 양식 2가지, `detect_format()` 이 헤더로 자동 감지. 둘 다 아니면 그 시트는 건너뜀)
- teamforce 양식(Big Mountain 등): 2행 헤더 Date | Day | Address | Suburb | Schedule | Per week | Per Service | NOTE. 아래쪽 'Extras Below'(전구) / 'Light Extra' / 'Extra' / 'New Job'.
- master 양식(승현 Jimmy MASTERFILE): 헤더 행 ENTITY | CLIENT | RATE | HOURS | DETAILS | WEEKLY | REMARKS (헤더 위치는 파일마다 다름, 보통 12행). WEEKLY 는 이미 주당 환산값(월 1회 작업은 ×12/52). 시급×시간 = WEEKLY 면 매주 작업(정기), 아니면 DETAILS 의 주기 단어로 Per Service 역산. 건물명만 있는 구분 행은 건너뜀. 아래쪽 'Extras Below' 뒤에 'EXTRAS - 조직' / 'SUPPLY' 섹션(날짜는 DETAILS 앞의 d/m). ENTITY 가 rules 의 other_entities(TCCS, TPM = 다른 Xero 조직)면 비교하지 않고 회색 표시 + 하단 0번 리스트에 집계만.
- gardening 양식(Full Gardening 시트): 담당자 이름 행 → 헤더 행(Address | Suburb | Schedule | Charge this week | Per Service | Original dates) → 라인, 이 묶음이 담당자마다 반복. Per week 가 없으므로 서브 주당 = Per Service × 연간 횟수 / 52. Xero 쪽은 Gardening/rxGarden 라인과 연간 횟수+주제 키워드로 1:1 매칭, 남는 것은 합산. 가드너가 하는 blow/trimming/weed/hose wash 가 Xero 에 Cleaning/rxClean/텍스트 라인으로 있으면 그것도 후보(주제 겹칠 때만). 하단 3번 리스트에는 가드닝 라인만. 같은 gardening 으로 읽는 두 번째 열 구성(TF 가드닝 파일): 1행 제목, 2행 헤더 `Address | Schedule | 비고 | Per service | Attended on | Price` (Per week 열이 없고 Per service 가 있으면 gardening). 1행 제목은 담당자 이름으로 보지 않고 조직 추정에 쓴다. `Terminated` 시트는 skip_sheets 로 건너뛴다.
  - 연간 횟수(`visits_per_year`) 우선순위: 'N/annum·N visits per annum·N services/annum' → biannual(2) → 시즌 구간 합('May-Aug: Monthly (4 visits)' + 'Sep-Apr: Fortnightly (17 visits)' = 21; 'Sep-Mar: 2 visits per month' = 14) → 'N visits'(4 이상) → 'N monthly'(12/N) → 주기 단어('8 weekly' = 52/8). 'Apr-Aug (Monthly)' 뒤에 아무것도 없으면 시즌 하나만 적힌 분할 라인이라 그 시즌 횟수(5)만.
  - 분할 시즌 서브 2줄('19/annum, Apr-Aug (Monthly)' + '19/annum, Sep-Mar (2 visits per Month)')은 횟수 합이 N 이면 한 단위로 묶어 Xero 한 줄과 비교(둘째 줄은 "그룹 #n 합산 ↑").
  - 서브 라인이 다 매칭된 뒤 같은 연간 횟수의 Xero 가드닝 라인이 남으면(가드닝+잔디, 가드닝+weeding 등) 서브 한 줄 가격이 그것까지 덮는 것 → 주제가 겹치는 그룹(없으면 첫 그룹)에 합산하고 노트에 적는다. 서브 Schedule 에 주기가 없으면('Weeding, Pathway Clean up') 매칭된 Xero 라인의 주기로 서브 주당 환산.
  - Xero 라인에 시즌별 단가가 따로 있으면('152.99 per visit' / '240.40 per visit') 시즌 횟수 × 단가를 연간 합산(Per month 는 이번 달 시즌 금액일 뿐).
  - **'d)' 로 시작하는 Xero 라인(앞의 '/', '-' 표식·빈 줄 무시)은 고정 월액이 아니다** (사용자 확정 2026-09-18). 고객이 그 달에 한 횟수(qty)만큼 회당 가격으로 청구받기를 원해 매달 수량을 고쳐 보내는 인보이스라, Per month 는 이번 달 수량 × 단가일 뿐이다. 주당 = 회당 가격 × 연간 횟수 / 52 (`is_variable`, rules 설정 variable_prefix). "월 청구액 = 회당가" 같은 추측을 하지 말 것. 시즌별 단가가 따로 적힌 라인은 시즌 단가 × 횟수가 우선.
  - 'd)' 가 아닌데 Per month == Per Price 이고 연 12회 초과인 라인은 진짜 월정액(예: 454.13/월)으로 본다.
- Xero 자동 가져오기(`margin_engine/xero_api.py`, 2026-09-18): OAuth2 authorization code + refresh token. 비밀값은 환경변수 XERO_CLIENT_ID/XERO_CLIENT_SECRET 에서만 읽고 코드·저장소·로그·화면에 절대 넣지 않는다. 토큰은 `xero_api.data_dir()`(Azure: /home/data, 로컬: ./data, git 제외)의 xero_token.json. refresh 할 때마다 새 refresh token 을 저장(회전). API 결과를 예전 추출 파일과 같은 열 구조로 만들어 엔진에 그대로 넣는다(Per Price 규칙은 `per_price()`: 텍스트 가격 → N visits per annum → weekly/fortnightly 환산 → 단가). 네트워크 테스트는 하지 않고 tests/test_xero_api.py 의 가짜 세션으로.
- **기본 Xero 소스 = Accounts 앱 (2026-10-19 대표 요청: "다운로드 없이, 4개 조직 항상 다"; 2026-11-17 부터 TC 포함 5개, 매일 12시 읽기 — Accounts warmRepeating + 이 앱 prebuild.py 가 추출 파일을 미리 만들어 다음 12시까지 로딩 없이 씀)**: 화면을 열면 `xero_api.fetch_from_accounts()` 가 같은 컨테이너의 Accounts(`ACCOUNTS_URL`, 기본 http://127.0.0.1:3100/accounts) `/api/repeating-export` 에서 SOR/TF/TCCS/TPM 반복 인보이스를 받아(Repeating check 와 같은 저장본, 2시간까지 그대로 쓰고 넘으면 새로 읽음. 월~금 08–14시는 Accounts 가 2시간마다 미리 읽어 둠, 로그인은 Easy Auth 헤더 X-MS-CLIENT-PRINCIPAL-NAME 을 그대로 넘김) 추출 파일을 만든다. 4개 중 하나라도 없으면 실패(빨간 오류 + 다시 시도). `st.cache_data(ttl=300)`, "새로 읽기" 는 `?fresh=1`. 실패할 때만 아래 이 앱 자체 OAuth 연결(예전 방식)과 파일 올리기가 예비로 보인다.
- 조직(entity) 여러 개: 추출 파일 entity 열(SOR/TF/TCCS/TPM)로 `xero_view()` 가 조직별로 걸러 비교. 서브 ENTITY → `sub_entity()`: 파일에 있는 코드면 그 조직, 없거나 S1/S2/S4(참조 코드)면 default_entity(SOR), 파일에 없는 조직이면 None → "다른 조직" 회색. ENTITY 열이 아예 없는 시트(TF 가드닝 파일 등)는 `infer_sheet_entity()` 가 조직을 추정한다: ① 시트 제목에 조직 코드가 하나만 있으면 그 조직('… TF 현동 Paul H&Y Invoice' → TF) ② 없으면 주소가 정확히 맞는 고객 수를 조직별로 세어 기본 조직보다 뚜렷이 많은(3건 이상·2배 이상) 조직 ③ 아니면 default_entity. 2026-09-21 실제 사례: TF 가드닝 90줄이 SOR 에서만 찾아져 거의 전부 'Xero 고객 없음' 이었다. rules other_entities 는 entity 열이 없는 옛 파일에만 쓰인다. 토큰 파일의 tenants 에 조직별 코드·사용 여부(`suggest_entity()` 로 제안, 화면 표에서 수정). Xero 는 조직당 미인증 앱 2개 제한이 있어 이미 연결된 앱(Replit SOR Xsetup)의 자격을 재사용한다.
- Xero 추출: 'Repeating Invoices' 시트. Client 는 첫 라인에만 있어 forward-fill. ex*/m* 라인과 '*' 로 시작하는 일회성 rxClean/rxGarden 라인('*Quarterly …', '**6 Monthly …')의 Per Price 는 날짜 파싱 오류값(1~31 정수)이라 쓰지 않고 Per month 를 회당 금액으로 쓴다(`oneoff`).
- myrock 양식(사재익 MyRock 마스터, 2026-09-22): 한 시트에 전 사이트, 행마다 서비스 한 줄. 헤더 `Group | SP Address | Provider | Freq | Item | Schedule | … | Per Service | Confirm Price | Note | Per Week | Per Month` (`sp address`+`freq`+`per service` 로 감지). Freq 코드가 주기: `01 - W(1-7)` 매주, `02 - F1`/`03 - F2` 격주, `03 - 3 weekly`, `04 - M` 월간(`- Q` 분기, `- 6M`, `- 2M`, `- Y`, `- N` 연 N회), `05 - G - N` 가드닝 연 N회, `99 - Terminated`(`myrock_visits()`). 행의 `visits` 가 있으면 Schedule 글 대신 그것을 쓴다(`sub_visits()`, `sub_freq()`). 가드닝 줄(05 코드 또는 Item 이 lawn/garden…이고 clean 아님)은 같은 시트의 청소 줄과 섞여 있으므로 그룹 안에서 청소/빈/정기추가 매칭을 먼저 하고 남은 Xero 라인으로 `_match_garden(allow_main=False)` 를 돈다. 'Monthly Cleaning + Lawn' 처럼 서브 한 줄이 청소+잔디면 같은 주기의 남은 Xero 가드닝 라인을 그 그룹에 합산. Group 95 NEW / 98 HOLD / 99 TTT, Terminated, 가격 0(건별 청구 per job·다른 줄에 포함), 요청 시 작업은 비교하지 않고 회색 "비교 제외"(`layout["skipped"]` → `ctx["skipped"]`). Provider(작업자)별 합계를 stats `by_provider` 로 만들어 요약 시트에 `└ 이름` 줄로 쓴다(시트가 하나여도 요약을 만든다). 'Extra' 시트는 헤더가 달라 자동으로 건너뜀. Group 코드(AAA/JMC/DY)는 Xero reference(S3/S35)와 대응하지만 쓰지 않는다.
- 조직 보정: 시트 추정 조직(SOR)에 없는 사이트가 파일의 다른 한 조직(TF)에만 있으면 그 행은 그 조직과 비교한다(analyze_sheet 앞부분). 그룹 키는 (조직, 고객명).
- 4번 '확인 필요' 에서 뺀 참고 노트(`_INFO_NOTE_RE`): '서브 라인 N개 합산', '서브 월 1회 작업 = Xero 월간 정기 라인', '서브는 빈/청소만 - … 라인만 비교', '청소+잔디 합산'. 문제가 아니라 설명이라서. (이 때문에 Big Mountain 의 확인 건수가 줄었다 - 합계·매칭은 그대로.)
- teamforce 변형(인재 PCW, 2026-09-23): 헤더 `Address | Suburb | Schedule | UPDATED | 비고 | Per service | Per week | Per month`. 청소 줄 아래에 `Gardening (Cleaning + Gardening Sites)` / `Gardening Only Sites` 섹션 제목 행이 있고 그 아래는 가드닝 줄 → `_load_teamforce` 가 제목 행(주소 열에 Gardening/Lawn 으로 시작, Schedule·Per week 값 없음, SP 번호 없음)을 보고 이후 줄에 `garden=True` 를 붙인다(같은 시트 청소+가드닝 처리는 myrock 과 같은 경로). `Q-Carpet cleaning $600` 의 `Q-` 는 Quarterly 로 바꾼다. 한 사이트를 요일별 여러 줄로 적고 Per week 를 첫 줄에만 사이트 합계로 적은 경우(Woronora 546+1554=2100) `_fold_site_totals()` 가 합계에 든 다른 줄의 Per service 를 지워 참고 줄로 만든다(두 번 세지 않게). `6monthly`, `2monthly`, `two-monthly` 주기 단어 추가. `Bins`(빈 수량) 시트는 Schedule 헤더가 없어 자동으로 건너뜀, `Terminated` 는 skip_sheets.
- 피드백 화면(2026-09-25 직원 요청): 폼 → `fb_draft` 확인 상자 → 이대로 보내기 → 접수 번호. 접수 뒤 `fb_clear` 로 폼 위젯 키를 지우고 `fb_msg` 로 메시지를 다음 실행에 넘긴다. `feedback.list_issues()`(라벨 feedback, PR 제외, 상태는 open/comments/state_reason 으로), `latest_comment()`, `cancel_issue()`(취소 답글 + not_planned 로 닫음; 답글에 @claude 를 넣지 않는다). 목록은 `st.cache_data(ttl=60)`. 취소 버튼은 요청자 이메일(Easy Auth 헤더)이 이슈의 "요청자:" 와 같을 때만. 직원은 저장소를 못 보므로(비공개 → 404) 성공 메시지에 GitHub 링크를 넣지 않는다.
- teamforce 시트 안의 가드닝 줄(TF 마스터 `… TF 최건수 Jayden Big Mountain Invoice W2.xlsx`, 2026-09-25 피드백 #4): 날짜순으로 청소 줄 사이에 `19/annum, Apr-Aug (Monthly)…` + NOTE `*Lawn Mowing&Gardening(…)` 줄이 섞여 있다. `_looks_like_garden_line()`(annum/visits 표기, 또는 잔디·가드닝 단어가 있고 clean·bins 가 없음)이면 `garden=True`, Per week == Per Service 면 회당 가격을 주당 칸에 적은 것이므로 pw 를 비워 회당×횟수/52 로 환산. 전에는 청소 그룹에 더해져 SUB 가 부풀려졌다(360+420=780).
- 고객 매칭의 번지수: `243A`, `11A` 처럼 글자가 붙은 번지도 번지수다(`_street_nums`). 번지가 다르면 같은 거리라도 다른 건물이고, SP/DP 번호가 양쪽에 다 있는데 다르면 비슷한 주소라도 붙이지 않는다 (예전에는 243A Old South Head Rd 가 395 Old South Head Rd 고객에 붙었다).
- 서브 인보이스: 담당자별 시트. 1행 제목, 2행 헤더, C Address(SP/DP 번호), E Schedule, F Per week, G Per Service, H NOTE. 아래쪽 'Extras Below'(전구) / 'Light Extra' / 'Extra' / 'New Job'. 'Full Gardening', 'Machine Report' 시트는 건너뛴다. F/G 에 '$27.00' 같은 문자열도 숫자로 읽는다.

매칭
- 고객: SP/DP 번호로. 없으면 주소/이름 토큰 비교(0.8 이상, 없으면 0.6 이상+3단어). 번지수 숫자가 하나도 안 겹치면 같은 거리라도 다른 건물로 본다. Xero 고객명은 ')' 까지만 쓰고(뒤의 스트라타 매니저명 무시), 'c/-' 뒤(관리회사)도 무시하고(괄호 안의 c/- 는 유지, 2026-10-13 피드백 #6: '*BP Horsley Park c/- For Goodluck Pty Ltd' = '*BP Horsley Park'), 앞의 표식 '- ', '-. ', '=' 은 뗀다('*' 는 유지).
- 도로 약어(Highway/Hwy, Road/Rd, Street/St …)는 같은 이름. 그래도 다르면 C열 Address 를 Xero 이름으로 바꾸고(셀 서식 유지, ')' 뒤 꼬리표 유지) 원래 주소는 J열 "Incorrect Address/Client name" 에 일반 글씨로 남긴다.
- 라인 그룹: 정기(청소+빈 합산) / 그린빈 / 정기추가(주기+주제 키워드 1:1). 서브가 빈만 하면 Xero bm 라인만, 청소만 하면 청소 라인만 비교.
- Xero 무가격 텍스트 라인의 "N per service" 도 정기추가 후보로 파싱. rxClean 인데 qty 0 이고 숫자만 적힌 라인(예: '367.43')도 후보. "hold"(보류) 가 있는 구간은 제외. 오타 quaterly/monthyl 은 정상 단어로 취급.
- 서브에 정기 라인이 없고 월 1회 작업만 있는 사이트는, Xero 정기 라인도 월간(monthly/4 weekly)일 때만 그 작업을 Xero 정기 라인과 비교한다('정기(월간)'). 'Mon - Cleaning | Monthly Bins wash' 처럼 요일/clean/bins 뒤에 monthly 가 붙은 줄은 정기 라인.
- Per month == Per Price 이고 설명의 주기가 연 12회 미만(Quarterly/2·4·6 monthly/Yearly/Biannual/'2 services per year', 첫 줄이 주소여도)이며 'per month' 표기가 없으면 비월간 반복 인보이스 → Per Price × 연간횟수 / 52.
- Per Price 가 없고 Per month 만 있는 라인('Lawn mowing services / Monthly 103.50')은 Per Service 열에 Per month × 12 / 연간횟수 를 추정값으로 보여준다(주기 표기가 있을 때만).
- 'Extras Below' 아래(전구/엑스트라/영수증)는 리뷰하지 않는다(사용자 확정 2026-09-18: "여기 아래쪽은 review 에 없어도 돼"). 행은 복사본에 그대로 남고 오른쪽 열·하단 리스트에는 안 나옴. rules 설정 review_extras=yes 로 켜면 예전처럼 같은 고객의 ex*/m* 라인과 날짜(dd/mm)로 매칭.

주 단위 환산: Xero = Per month × 12 / 52, 서브 = Per week(없으면 Per Service × 연간횟수 / 52). 양쪽 GST 제외 가정.
서브에 Per week 가 없는 시트(Full Gardening)는 주당 환산을 만들지 않는다(사용자 확정 2026-09-18 "일부러 만들 필요 없다"): XERO WEEK/SUB WEEK 열 비움, 4·5번 리스트와 요약은 회당 합산(XERO SERVICE/SUB SERVICE, 요약 '기준' 열 = 회당). 주당 환산은 매칭(횟수 비교)과 회당 합산이 안 되는 그룹의 마진 계산에만 내부적으로 쓴다.
Xero 한 라인에 회당 가격이 여러 개면(가드닝+잔디를 한 줄로 합친 경우) `xero_api.per_price` 가 청구액 × 12 / 횟수와 맞는 값(TOTAL 줄) 또는 부분 가격의 합을 회당가로 쓴다.
Margin = (Per Service − SUB Service) / Per Service, 즉 회당 가격 기준(사용자 확정 2026-09-18: "아주 쉬운 %"). 회당 가격이 없는 그룹(합산 등)만 주당 환산 기준. 주당 기준 마진이 회당 기준과 5%p 이상 차이 나면(Xero 월정액 12회 vs 서브 18~21회 청구 등) 노트에 "연간 기준 마진 x%" 를 적어 하단 4번 리스트에 나오게 한다. 요약 시트·하단 5번 사이트 리스트는 주당 합산 기준.

출력 (담당자마다 시트 2개, 파일 1개)
- "<담당자> Review": 서브 시트 복사본 + 원본이 안 쓰는 첫 열(teamforce J, master J)부터 8개 열만 (헤더는 원본 헤더 행에): J Incorrect Address/Client name, K Xero 매칭, L Xero 라인(코드 | 설명 | Xero 단가), M Per Service, N SUB Service, O XERO WEEK, P SUB WEEK, Q Margin. K·L 은 그룹으로 접어둔다. 그 외 열(Per Price, Per Month, 주당 환산, 마진 주당, 비고)은 넣지 않는다.
- L열 단가는 Xero 원래 단위: 매주 /week, 격주 이상 /service. "(격주)" 같은 한글 부연 금지. 주당 환산은 O/P 에만.
- 오른쪽 열의 셀은 절대 wrap_text 를 켜지 않고 줄바꿈 문자도 넣지 않는다(Xero 라인 여러 줄은 " ‖ " 로 이어 붙임). 원본 행은 높이가 자동이라 wrap 된 셀이 있으면 Excel 이 행을 늘려 버린다(2026-09-18 사용자 지적). 원본 열(A~F 등)의 너비·행 높이는 건드리지 않는다.
- Margin 은 수식이 아니라 숫자 값. 색: 25% 미만 빨강, 40% 이상 노랑, 50% 이상 빨강+노랑(계산 오류 의심).
- 하단 리스트: 1) 주소 수정된 행 2) 서브에만 있음 3) Xero 에만 있음(정기/그린빈/정기추가만. 엑스트라·전구·소모품·가드닝 섹션은 넣지 않음) 4) 매칭됐지만 확인 필요 5) 사이트별 Margin 낮은 순. SP/DP·라인번호·주당 환산 열 없이 넓은 열(C/E/H)에, 줄바꿈 없이.
- "<담당자>": 원래 시트 그대로, C열 주소만 수정.
- 시트가 2개 이상이면 맨 앞에 "요약" 시트.

## 작업 방식
- 원본 서브 파일은 절대 수정하지 않는다(항상 새 파일로).
- 새 요청이 규칙 파일로 해결되면 코드 대신 `rules/rules.xlsx` 와 `DEFAULTS` 를 고친다.
- 열 순서·이름·색 기준처럼 화면에 보이는 것을 바꾸면 `tests/test_engine.py` 도 같이 바꾼다.
- 답변과 PR 설명은 한국어로 짧게. 무엇을 바꿨고 어느 담당자 결과가 어떻게 달라지는지 적는다.
