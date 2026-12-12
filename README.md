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
