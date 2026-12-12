# xero-accounts (Timeless Accounts)

직원용 Xero 조회 앱. Xero 화면이나 AI 채팅 없이 SOR / TCCS / TPM / TF 네 조직의 미수금·인보이스를 바로 봅니다.
Internal read-only Xero lookup for the four Timeless organisations.

- 일반 직원: 조회만 (인보이스, 미수금, 거래처, P&L).
- Accounts 담당(`ACCOUNTS_EMAILS`): 급여 조회 + 일괄 작업(Xero 에 씀). 쓰기는 항상 미리보기 → 확인 → 실행 → 기록(되돌리기 가능).
- Xero 연결: 조직마다 **Custom Connection** 하나 (client_credentials). 로그인/redirect 없음.
- 비밀값은 서버에만 있습니다. 브라우저로 가는 것은 조회 결과뿐입니다.

## 1. 환경변수 설정 / Env setup

```bash
cp .env.example .env.local
```

`.env.local` 에 조직별 값을 채웁니다 (이 파일은 git 에 안 올라감):

| 변수 | 설명 |
|---|---|
| `XERO_<ORG>_CLIENT_ID` / `XERO_<ORG>_CLIENT_SECRET` | developer.xero.com → My Apps → 해당 Custom Connection 앱 → Configuration. `<ORG>` = SOR, TCCS, TPM, TF |
| `XERO_<ORG>_TENANT_ID` | 이미 채워져 있음 |
| `AUTH_MODE` | `azure` (ix, Microsoft 로그인) 또는 `password` (공용 비밀번호) |
| `ACCOUNTS_EMAILS` | 급여·일괄 작업을 쓸 수 있는 Microsoft 이메일 (쉼표 구분) |
| `DATA_DIR` | 작업 기록 파일 위치 (Azure: `/home/data/xero-accounts`) |
| `APP_PASSWORD` | 직원 공용 비밀번호 (`password` 모드). 로컬에서 비워 두면 로그인 없이 열림 |
| `SESSION_SECRET` | 아무 긴 무작위 문자열 (쿠키 서명용) |

키가 없는 조직은 화면에서 회색("설정 안 됨")으로 보이고 나머지는 정상 동작합니다.

> Custom Connection 토큰 요청은 `grant_type=client_credentials` 만 보냅니다. scope 를 보내면 `invalid_scope` 로 실패합니다.
> 권한(scope)은 Xero 개발자 포털의 Custom Connection 설정에서 정합니다 — 최소 인보이스·연락처 읽기, 나중에 P&L 을 쓰려면 reports 읽기.

## 2. 로컬 실행 / Run locally

```bash
npm install
npm run dev
```

http://localhost:3000 → 조직 선택 → 미결(AUTHORISED) 인보이스 표.

검사:

```bash
npm test          # 단위 테스트 (네트워크 없음)
npm run build
npm run check     # 타입 검사
```

## 3. 직원 로그인 / How staff sign in

- **ix (운영)**: 회사 Microsoft 계정으로 로그인 (Azure App Service 인증, `AUTH_MODE=azure`). 이메일이 `ACCOUNTS_EMAILS` 에 있으면 🔒 급여 / 🔒 일괄 작업 탭이 보입니다.
- **공용 비밀번호** (`AUTH_MODE=password`): 조회 탭만. 급여·쓰기는 불가.
- **로컬 개발**: `APP_PASSWORD` 비우면 로그인 없이 전체 탭. `DEV_USER_EMAIL` 로 일반 직원 화면 확인 가능.

## 다른 Xero 조직 연결 (무료) · Repeating 탭

**Repeating** 탭: 조직마다 활성 리피팅 인보이스(삭제 안 됨, 종료일 안 지남)의 개수 · 한 번 돌 때 합계 · 월 환산 합계(주간·분기 등은 월로 환산) · Draft/Approved 개수.
4개 조직은 Custom Connection 으로, 그 밖의 조직(예: Timeless Clean)은 **Connect Xero organisation** 버튼으로 붙인다.

- Custom Connection 은 조직마다 유료. 대신 일반 **Web app** 은 Xero 개발자 요금제 Starter(무료, 연결 5개까지)로 충분하다.
- 한 번만: developer.xero.com → New app → **Web app** → Redirect URI 두 개 등록
  `http://localhost:3000/api/xero/callback`, `https://ix.timelesscommercial.com.au/accounts/api/xero/callback`
  → Client ID/Secret 을 `.env.local` 의 `XERO_OAUTH_CLIENT_ID/SECRET` 에 넣고 `node scripts/azure-setup.mjs`.
- 그다음 Accounts 담당이 Repeating 탭에서 **+ Connect Xero organisation** → Xero 로그인 → 조직 선택 → Allow.
- 권한은 읽기 전용 `accounting.invoices.read` + `offline_access`. 토큰은 서버 `DATA_DIR/oauth-tokens.json` (git 제외).
- Xero 규칙상 60일 동안 한 번도 안 쓰면 연결이 끊긴다 → 탭에 "reconnect" 오류가 뜨면 버튼을 다시 누르면 된다.

## Ask AI

화면 위의 "✨ Ask AI" 칸에 평소 말로 묻는다 (예: "60일 넘게 밀린 곳 중 제일 큰 곳?", "INV-35168 상태?", "지난달 손익").
Claude(`claude-opus-5`)가 이 앱의 조회 기능(인보이스·미수금·거래처·인보이스 상세·P&L)을 도구로 써서 실제 Xero 데이터로 답한다.
- **읽기만 한다.** Xero 에 쓰는 도구는 없다.
- Accounts 담당은 급여 합계와 **일괄 이름 변경 제안**도 쓸 수 있다. 제안은 "Review in Bulk actions" 버튼 → 미리보기 → 사람이 확인해야 실행된다.
- `ANTHROPIC_API_KEY` 가 필요하다 (`.env.local`, ix 는 `node scripts/azure-setup.mjs` 로 복사). 한 사람당 10분에 30번까지.
- 거절(safety) 시 서버 측 fallback 모델로 자동 재시도 (`fallbacks: "default"`).

## 일괄 작업 (Accounts)

거래처 이름 일괄 변경: 대상(리피팅에 쓰이는 거래처 / 전체) + 규칙(…로 시작 / 포함 / …로 끝남, 찾을 글자 → 바꿀 글자).
미리보기에서 전/후와 막힌 줄(이미 같은 이름이 있음, 서로 같은 이름이 됨, 빈 이름)을 보여 주고, 고른 줄만 실행합니다.
실행 때 서버가 규칙으로 다시 계산하므로 미리보기 뒤에 바뀐 거래처는 건너뜁니다. 리피팅 인보이스는 거래처 ID 로 연결되어 이름 변경이 바로 반영됩니다.
모든 실행은 `DATA_DIR/actions.jsonl` 에 기록되고 화면의 "되돌리기" 로 원래 이름으로 돌릴 수 있습니다.

## API

| Route | 설명 |
|---|---|
| `GET /api/orgs` | 네 조직과 설정 여부 (비밀값 없음) |
| `GET /api/{org}/invoices` | `status` (기본 `AUTHORISED`, 쉼표로 여러 개), `type` (`ACCREC` 매출 기본 / `ACCPAY` 매입), `contactId`, `dateFrom`, `dateTo` (YYYY-MM-DD), `overdue=1` (최대 5,000건) |
| `GET /api/{org}/invoices/{id}` | 인보이스 상세: 항목, 입금, 크레딧 노트 |
| `GET /api/{org}/contacts?q=` | 거래처 검색 (이름·이메일 등, 최대 100개) |
| `GET /api/{org}/aged` | 거래처별 미수금 (`type`, `contactId`). 미결 인보이스로 계산: 기한 전 / 1–30 / 31–60 / 61–90 / 90일+ |
| `GET /api/{org}/pnl?from=&to=` | 기간 손익 (Xero ProfitAndLoss 보고서) |
| `GET /api/sales?months=6` | 월별 매출 (4개 조직): Xero Receivable Invoice Summary 합계와 같은 방식 — 매출 인보이스(미결+완납+**취소(voided)**) − 크레딧노트 − 초과입금(overpayment) − 선입금, 인보이스 일자 기준(1일~말일), GST 포함/제외. 2026-08 대조: TCCS·TPM·TF 는 보고서와 1센트까지 일치, SOR 는 246.87 차이. 조직별 구분(`lib/segments.ts`): SOR commercial(연락처 `*`)·strata·work(ref `www`)·gardening(212), TPM/TCCS home(202)·commercial, TF retail(`_`)·commercial(`*`)·strata·gardening(212). 지난 달은 6시간, 이번 달은 10분 캐시 |
| `GET /api/me` | 로그인한 사람, Accounts 여부 |
| 🔒 `GET /api/{org}/payroll/payruns`, `/payruns/{id}`, `/employees` | 급여 지급, 직원별 급여 합계, 직원 목록 (이름·상태·날짜만) |
| 🔒 `POST /api/{org}/actions/rename-contacts` | `{step:"preview"\|"execute", scope, rule, contactIds}` |
| 🔒 `POST /api/{org}/actions/undo`, `GET /api/{org}/actions/log` | 되돌리기, 작업 기록 |

예: `/api/SOR/invoices?status=AUTHORISED&overdue=1`

## 배포 / Deploy

운영 주소: **https://ix.timelesscommercial.com.au/accounts** (Azure 웹앱, 비교 앱·Xero-Setup 과 같은 곳).

- `main` 에 머지 → ix 저장소 루트의 `.github/workflows/deploy.yml` 이 `NEXT_PUBLIC_BASE_PATH=/accounts` 로 빌드(standalone) → `app.zip` 을 `/home/site/xero-accounts/` 에 올리고 재시작.
- 그 웹앱의 `startup.sh` (저장소 xero-margin-check) 가 `/tmp/xero-accounts` 에 풀어서 `127.0.0.1:3100` 으로 띄움.
- 앞단 Node 앱 (저장소 xero-setup) 이 `/accounts` 요청을 3100 으로 넘김. Microsoft 로그인은 Azure 가 앞에서 처리.
- 웹앱 App settings 에 필요한 값: `XERO_<ORG>_CLIENT_ID/SECRET/TENANT_ID` (4조직), `ACCOUNTS_EMAILS`. (`AUTH_MODE=azure`, `DATA_DIR` 는 startup.sh 가 넣음)
- GitHub 저장소 Variables: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_WEBAPP_NAME`, `AZURE_RESOURCE_GROUP` (xero-setup 과 같은 값). 없으면 배포 단계는 건너뜀.
- 처음 한 번: `node scripts/azure-setup.mjs` (관리자 az 로그인) — App settings 복사 + Entra 앱 "github-xero-margin-check" 에 이 저장소 federated credential 추가.

로컬에서 운영과 같은 빌드 확인:

```bash
MSYS_NO_PATHCONV=1 NEXT_PUBLIC_BASE_PATH=/accounts npm run build
```

## 다음 단계 / Roadmap

완료: 미결 인보이스 · 거래처별 미수금(매출/매입) · 거래처 검색 → 거래처별 인보이스 · 인보이스 상세(입금 내역) · 기간 손익 · 🔒 급여 · 🔒 거래처 이름 일괄 변경

다음:
1. ix.timelesscommercial.com.au/accounts 배포
2. 문장으로 명령하는 입력창 (Claude) — 위 일괄 작업들을 미리보기까지 채워 줌
3. 일괄 작업 추가 (필요할 때마다)
4. (선택) 은행 거래, 견적
