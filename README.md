# ix — ix.timelesscommercial.com.au

One repository for the three apps behind ix (Azure web app `timeless-xero-margin`), merged on 2 Oct 2026 from
`xero-accounts`, `xero-setup` and `xero-margin-check` (their histories are kept here).

| Folder | App | On ix |
|---|---|---|
| `accounts/` | Accounts + Outstanding payments (Next.js) | `/accounts`, `/accounts/outstanding` (home page) |
| `setup/` | Front server, Xero-Setup, Extra-Xero (Node + Vite) | `/setup`, `/extra`, proxies the others |
| `compare/` | Compare — invoice vs Xero margin check (Streamlit) + `startup.sh` that starts everything | `/compare` |

## Deploy

Push to `main` → `.github/workflows/deploy.yml`: builds and tests only the apps that changed, uploads them one after
the other (accounts / setup bundles to `/home/site/xero-*/app.zip`, compare to wwwroot), then restarts the site once.
Run it by hand with "Deploy all three apps" if needed. Secrets stay in the web app's App settings.

## Work locally

Each folder is its own app with its own `package.json` / `requirements.txt`, README and CLAUDE.md — open the folder
(e.g. `accounts/`) and follow its README. `.env.local` files are per folder and never committed.

### SOR 견적 테스트

Node.js 22.13 이상과 Python 3.9 이상에서 실행합니다. Windows에서는 `start_sor.cmd`를 실행하고, macOS에서는 아래 명령을 사용합니다.

```sh
cd sor
npm ci
python3 app.py
```

[견적 테스트 화면](http://127.0.0.1:8766/sor/)에서 팀을 선택한 뒤 카카오톡 요청을 붙여넣거나 PDF·PNG·JPEG 파일을 선택하세요. 초안을 확인하고 최초 수신일을 입력한 후 저장합니다. 견적 데이터는 실행한 컴퓨터의 `sor/data/quotes.sqlite3`에 보관합니다.

#### Outlook 견적 자동 수집 (테스트)

SOR 프로세스가 실행되는 환경에 다음 값을 설정하고 SOR를 다시 시작합니다. 회사 사서함 대신 테스트 사서함으로 먼저 연결할 수 있습니다.

| 환경 변수 | 값 |
|---|---|
| `SOR_MAIL_DOMAIN` | 다섯 사서함의 @ 뒤 도메인 |
| `SOR_GRAPH_TENANT_ID` | Microsoft Entra 테넌트 ID |
| `SOR_GRAPH_CLIENT_ID` | 테스트 앱 등록의 클라이언트 ID |
| `SOR_GRAPH_CLIENT_SECRET` | 테스트 서버 환경에서만 제공하는 앱 자격 증명 |

서버 앱에 다섯 대상 Exchange Online 사서함의 메일·첨부를 읽을 수 있는 애플리케이션 권한(Mail.Read)이 필요합니다. 처음 실행한 시점 이후 받은편지함 변경을 확인하고, 재시작하면 SQLite에 저장한 위치부터 재개합니다. 각 수집 주기 후 60초 뒤 다시 확인합니다. Windows에서 수집기를 사용할 때는 `py -3 -m pip install tzdata`로 시드니 시간대 데이터를 설치합니다.

`strata1@`~`strata5@`가 각각 S1~S5로 연결됩니다. 명확하게 읽은 새 견적은 바로 저장합니다. 팀별 또는 ALL 화면의 **Outlook · 확인 필요**에서 사유를 펼쳐 원본을 열고, 기존 견적에 연결하거나 새 견적으로 등록할 수 있습니다. PDF·이미지·카톡으로 보완할 때는 해당 항목의 보완 버튼부터 선택합니다. 견적과 무관한 항목은 목록에서 제외할 수 있습니다. 화면을 열어두면 30초마다 목록과 건수가 갱신됩니다.
