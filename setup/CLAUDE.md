# xero-setup — Claude 작업 지침

Timeless 의 Xero 입력 도구. 원래 Replit(sor-xerosetup)에 있던 앱을 2026-09-20 에 그대로 옮겨 온 것이다 (Replit Agent 가 아니라 Claude 가 유지보수). 같은 도구 모음의 비교 앱은 ix 저장소 `compare/` (https://ix.timelesscommercial.com.au).

## 이 앱은 Xero 에 **쓴다** — 가장 중요한 규칙
- **Xero-Setup (`/`)**: 견적서(PDF/Word/.msg/.eml/텍스트) → 내용 파싱 → 주소로 Xero Contact 검색 → Contact 생성 + Repeating Invoice(또는 Sales Invoice) 생성.
- **SUV Invoice Draft (`/setup` 아래쪽, SOR 만)**: SUV 스케줄 엑셀(SUV 탭만) → 소계(초록) 줄마다 한 그룹, 이번 달 그룹만 보여 주고 직원이 체크한 그룹 → "w Sydney University Village - Camperdown" DRAFT 인보이스 1장 (`shared/suvSchedule.ts` 규칙, `server/suv.ts`). 계정·세금·트래킹·브랜딩·기한·Reference 는 그 고객의 최신 인보이스에서 복사. 기록 `suv_invoices.jsonl`, 이 도구가 만든 초안만 삭제(되돌리기) 가능.
- **Home (`/setup` 맨 아래, Xero 안 씀)**: 수사모님(Sue & Jason) 주간 손글씨 사진을 끌어다 놓으면 Claude(claude-opus-5-5, ANTHROPIC_API_KEY)가 읽고 새형식 주간 엑셀(.xlsm)을 바로 내려받게 한다 (`shared/homeWeek.ts` 규칙, `server/home.ts`). 엑셀은 대표가 고친 새형식 파일에서 고객 칸만 비운 `server/home/home_template.xlsm` 에 `server/home/home_xlsm.py`(openpyxl, 서버 Python) 가 줄을 채워 만든다 — 표(Extra/OfficeStrata)·색 규칙·글꼴·formula 시트·줄 강조 매크로가 그대로 남는다 (대표 2026-11-18 "너가 만들었어야 하는 방식"). exceljs 로 되돌리지 말 것 (매크로를 못 넣고 이 파일을 못 읽음). 비고(J)에는 CHECK 와 엑스트라 내용만 (Acc·미결 같은 메모는 넣지 않음). 평소 가격과 다른 줄도 CHECK. 이름·주소·Week·커미션은 데이터 폴더 `home_customers.json`(예전 주간 엑셀에서 만든 목록, 실제 고객 정보라 git 에 넣지 않음) — 주간 엑셀(.xlsx/.xlsm)을 같은 칸에 놓으면 목록에 더해진다. 손글씨 합계와 다르거나 고객을 못 찾은 줄·동네 이름만 적힌 줄은 분홍색 + CHECK.
- **Extra-Xero (`/extras`)**: 엑스트라 엑셀 → Xero 인보이스 찾기/매칭 → 기존 인보이스에 라인 추가.
- 테스트·개발에서 실제 Xero 에 쓰는 호출을 절대 하지 않는다. 네트워크 없는 mock/합성 데이터만. 실제 쓰기 검증은 대표가 보는 앞에서 테스트용 Contact 하나로만.
- 비밀값(XERO_CLIENT_ID/SECRET, SESSION_SECRET, 토큰)은 환경변수·서버 파일에만. 코드·로그·이슈·PR 에 절대 넣지 않는다.
- 실제 고객 파일(견적서, 엑셀, 첨부)은 저장소에 넣지 않는다 (`.gitignore` 가 pdf/docx/xlsx/msg/eml, uploads/, attached_assets/, data/ 를 막는다).

## 구조
- Express 5 + React 19(Vite, wouter, shadcn/ui, Tailwind 4). 빌드: `npm run build` → `dist/index.cjs` + `dist/public`.
- `server/routes.ts` API 전부 (Xero 연결, Contact 검색/생성, Repeating/Sales Invoice 생성, Extras 파싱·매칭)
- `server/xero-client.ts` OAuth2(수동 구현) + xero-node API 호출. 스코프: `openid profile email accounting.contacts accounting.transactions offline_access`
- `server/file-parser.ts` 견적서 파서 (TeamForce "c/-" 양식, Timeless/SOR, Smata, Stanton work order)
- `server/storage.ts` **파일 기반 토큰 저장소** (`/home/data/xero-setup/xero_tokens.json`, 로컬 `./data`). 조직(mode)별 토큰을 독립 보관하고 서로 지우지 않는다. Replit 시절의 "시작할 때 최신 토큰 하나만 남기고 삭제" 는 제거했다 — 되살리지 말 것.
- `server/auth.ts` 메모리 세션(OAuth nonce 용) + same-origin 검사. 접근 통제는 앞단의 Azure App Service 인증(Microsoft, 회사 계정만)이 한다.
- `shared/contactMatching.ts`, `shared/xeroSetupRules.ts` Contact 매칭/이름·이메일 규칙 (테스트 있음)
- 조직 모드: SOR / TCCS / TPM / TF. 요청 헤더 `x-app-mode`. OAuth 콜백에서 조직 이름이 모드와 맞는지 검사한다(`ALLOWED_TENANTS`).

## 확정된 업무 규칙 (Replit 시절부터)
- 한국어로 소통. 라인 아이템에는 MMYY 날짜 코드와 구분선 라인이 들어간다 (구분선은 itemCode "." 만 보냄).
- 미리보기에 "Per Service" 열 없음. 설명 형식: 청소/가드닝 "per service / per month", 빈 "per week / per month".
- TeamForce 견적은 Contact 이름에 "c/-" 사용, SP 번호 없으면 "sp (주소) c/- 회사". TeamForce 빈 코드는 "BM".
- 스트라타 주소에서는 유닛 번호 제외. 일회성 견적은 부가 설명을 description 에 포함.
- 이메일 칸은 스트라타 매니저 이름으로 Xero Contact 를 자동 검색.

## 작업 방식
- `npm run check`(tsc) → `npm test` → `npm run build` 가 모두 통과해야 PR. 파서·매칭을 고치면 해당 테스트에 케이스를 추가한다.
- 화면 문구는 한국어/영어 혼용 그대로 유지. 은퇴한 기능(Control, Export, Invoice-Review, Feedbacks, Archive, Map, Forms)은 되살리지 않는다. Repeating Invoice 추출은 xero-margin-check 쪽에 있다.

## 배포 (2026-09-20: 주소 통합)
- 한 주소에서 세 화면: `https://ix.timelesscommercial.com.au/compare`(비교 앱, 저장소 xero-margin-check) · `/setup`(Xero-Setup) · `/extra`(Extra-Xero). `/` 는 `/compare/` 로 넘긴다(쿼리 유지).
- 웹앱은 하나(`timeless-xero-margin`, Python 컨테이너). 그쪽 `startup.sh` 가 Streamlit 을 127.0.0.1:8501(baseUrlPath=compare)에 띄우고, 이 Node 앱을 `$PORT` 앞단으로 띄운다. 이 앱이 `/compare` 를 Streamlit 으로 프록시한다(`COMPARE_UPSTREAM`, 웹소켓 포함, `server/index.ts` 맨 앞 — body 파서·origin 검사보다 먼저여야 함). 웹앱을 둘로 나누면 Microsoft 로그인 쿠키가 충돌해서 하나로 합쳤다.
- 이 저장소의 Actions 는 빌드 결과(dist + 운영 node_modules)를 `app.zip` 한 파일로 묶어 Kudu 로 `/home/site/xero-setup/app.zip` 에 올리고 재시작한다. wwwroot(비교 앱)는 건드리지 않는다. `/home` 은 느린 네트워크 디스크라 서버에서 풀지 않는다 — 그쪽 `startup.sh` 가 시작할 때마다 `/tmp/xero-setup` 에 풀어서 돌린다. Node 실행 파일은 startup.sh 가 `/home/tools` 에 한 번만 받아 둔다. 재시작 후 새 컨테이너가 뜨기까지 1~5분 걸리고 그동안은 이전 컨테이너가 응답한다.
- 화면 주소는 `/setup`, `/extra` (예전 `/`, `/extras` 는 화면에서 새 주소로 넘김). OAuth 콜백은 `/api/xero/callback` → `/setup?connected=…`.
- 앱 설정(그 웹앱): `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `SESSION_SECRET`, `APP_BASE_URL`, (선택) `XERO_SCOPES`. 토큰 파일: `/home/data/xero-setup/xero_tokens.json`.
- Xero 스코프는 세분화 스코프(`accounting.contacts accounting.invoices accounting.settings.read`). 2026-03 이후 만든 Xero 앱에는 `accounting.transactions` 가 없다.
- Xero 앱 Redirect URI: `https://ix.timelesscommercial.com.au/api/xero/callback` (비교 앱은 `https://ix.timelesscommercial.com.au/compare/`).
- Xero 앱은 개발자 포털의 **"ix Timeless"** 하나 (소유 계정 brian@timelesscommercial.com.au). Compare 와 이 앱이 같은 Client ID 를 쓴다.
- 예전 별도 웹앱 `timeless-xero-setup`(setup.timelesscommercial.com.au)은 2026-09-20 삭제했다. 주소는 ix 하나뿐이다.
- Contact 검색: 주소로 중복을 찾으려고 조직의 Contact 전체를 메모리에 받아 둔다(`loadContactDirectory`). SOR 은 9천 개가 넘으므로 1000개씩 받고, 그 뒤에는 If-Modified-Since 로 바뀐 것만 합치며(전체 재로딩은 6시간마다), `/api/xero/all-status` 가 불릴 때 전용 클라이언트로 미리 받아 둔다. 페이지 크기를 줄이거나 매번 전체를 받게 되돌리면 Xero 분당 60회 제한에 걸려 검색이 몇 분씩 걸린다.
