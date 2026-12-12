# Compare of INVOICE & XERO (xero-margin-check)

서브 인보이스 단가와 Xero Repeating Invoice 단가를 비교해 담당자별 마진율을 엑셀로 만들어 줍니다.

## 매주 하는 일 (직원용)
1. 웹 화면을 연다: https://ix.timelesscommercial.com.au/compare (회사 Microsoft 계정으로 로그인). 같은 주소의 `/setup`(Xero-Setup), `/extra`(Extra-Xero)는 ix 저장소 `setup/` 의 화면이고 위 메뉴로 오간다.
2. Xero Repeating Invoice 를 준비한다. 둘 중 하나.
   - **Xero 에서 Repeating Invoice 가져오기** 버튼 (Xero 연결이 되어 있으면 버튼 하나로 최신 데이터를 받아온다. 받은 추출 파일도 내려받을 수 있다.)
   - 또는 추출 파일 `Xero-SOR Invoices-날짜.xlsx` 를 올린다.
3. 서브 인보이스 파일을 올린다: `… Big Mountain Invoice W2.xlsx` (Teamforce 양식), `… Jimmy Invoice … .xlsx` (승현 MASTERFILE 양식), `… TF 현동 Paul H&Y Invoice … .xlsx` (가드닝 양식), `… JAKE MyRock INV… .xlsx` (사재익 MyRock 마스터), `… TF 인재 Injae PCW Invoice … .xlsx` (Teamforce 변형, 가드닝 섹션 포함). 양식은 자동 인식.
4. **비교 실행** → **결과 엑셀 내려받기**.

결과 파일
- 맨 앞 `요약` 시트: 담당자별 서브/Xero 주당 합계와 마진율.
- 담당자마다 `이름 Review`(비교 결과) 와 `이름`(원래 시트, 주소만 수정) 두 시트.
- Review 시트 오른쪽 J~Q 열이 비교 결과. K, L 열은 접혀 있으니 필요하면 위의 `+` 를 눌러 펼친다. 원본 열 너비·행 높이는 건드리지 않는다.
- Margin = (Per Service − SUB Service) ÷ Per Service, 회당 기준. 색: 25% 미만 빨강 / 40% 이상 노랑 / 50% 이상 빨강+노랑(계산이 이상하다는 뜻, 시트 하단 4번 리스트에서 이유 확인). Xero 청구 횟수와 서브 청구 횟수가 달라 연간 기준 마진이 크게 다르면 4번 리스트에 적힌다.
- 시트 하단: (다른 Xero 조직 라인 집계), 주소 수정된 행, 서브에만 있는 것, Xero 에만 있는 것, 확인 필요, 마진 낮은 순.
- `Extras Below` 아래(전구/엑스트라/영수증)는 비교하지 않는다 (rules.xlsx 설정 `review_extras`=yes 로 켤 수 있음).
- `Full Gardening` 시트도 비교한다(Per Service × 연간 횟수로 주당 환산, Xero 가드닝 라인과 매칭). 담당자별 섹션은 그대로 두고 오른쪽 H열부터 결과가 붙는다. TF 가드닝 파일(`Address | Schedule | 비고 | Per service | Attended on | Price`)도 같은 방식(회당 기준)으로 비교하고, `Terminated` 시트는 건너뛴다.
- MyRock 마스터(사재익): 한 시트에 전 사이트가 들어 있고 행마다 서비스 한 줄(Freq 코드로 주기, Per Service·Per Week 그대로 사용). 결과는 오른쪽 Q열부터. NEW/HOLD/종료 그룹, 가격 0 줄(건별 청구 per job), 요청 시 작업은 회색 "비교 제외". `요약` 시트에 작업자(Provider)별 합계가 `└ 이름` 줄로 붙는다. `Extra` 시트는 비교하지 않는다.
- MASTERFILE 양식에서 ENTITY 가 TCCS/TPM 인 줄은 이 Xero 파일(SOR)에 없는 조직이라 비교하지 않고 회색으로 표시한다. 그 조직의 Xero 추출 파일이 생기면 rules.xlsx 의 other_entities 에서 빼면 된다.

## Xero 연결 (관리자, 한 번만)
1. Xero 개발자 포털(https://developer.xero.com/app/manage)에서 앱을 열고 **Redirect URI** 에 `https://ix.timelesscommercial.com.au/compare/` 를 추가한다 (Xero-Setup 용 `https://ix.timelesscommercial.com.au/api/xero/callback` 도 같은 앱에 등록). (Payment-review 에 쓰는 앱을 같이 써도 되고 새 앱을 만들어도 된다. 각 연결은 자기 refresh token 을 쓰므로 서로 방해하지 않는다.)
2. 그 앱의 Client ID / Client secret 을 Azure 앱 설정에 넣는다 (값은 저장소·코드·이슈에 절대 적지 않는다):
   ```
   az webapp config appsettings set --name timeless-xero-margin --resource-group xero-margin-check-rg --settings XERO_CLIENT_ID=<client id> XERO_CLIENT_SECRET=<client secret>
   ```
   선택: `XERO_ENTITY`(추출 파일의 entity 열과 파일명, 기본 SOR), `XERO_REDIRECT_URI`(기본 https://ix.timelesscommercial.com.au/compare/).
3. 웹 화면에서 **Xero 연결** → Xero 로그인 → 조직 선택(SOR, TF, TCCS, TPM 전부 체크 가능) → 허용. 돌아오면 "연결된 조직 목록" 표에서 조직마다 코드(SOR/TF/TCCS/TPM)와 사용 여부를 확인하고 **조직 설정 저장**. 나중에 조직을 더 넣으려면 **조직 추가 (다시 연결)**.
   - Xero 는 조직 하나에 미인증 앱을 2개까지만 연결해 준다. 이미 연결된 앱(Replit SOR Xsetup)의 Client ID/시크릿을 그대로 쓰면 새 자리가 필요 없다(2026-09-18 그렇게 설정).
4. 토큰은 서버의 `/home/data/xero_token.json` 에만 저장된다(재배포해도 남음). Xero refresh token 은 60일 동안 안 쓰면 만료되므로, 오래 안 썼으면 **연결 끊기** 후 다시 연결한다.

추출 파일 구조: 시트 `All Entities`(전체, Client | reference | line_no | code | description | qty | Per month | Per Price | entity) + 조직별 시트 SOR, TF, TCCS, TPM. entity 열이 조직 코드. 삭제된(DELETED) 반복 인보이스, 소모품(Consumables)·엑스트라(exGardening, exCleaning) 라인, 구분선·날짜만 있는 안내 줄은 넣지 않는다. description 은 줄바꿈 표시, 세로 가운데 정렬. Per Price 는 설명의 `120/week`, `252.75/service`, `260 per service` 값, 없으면 `N visits per annum` → 월 청구액 × 12 / N, weekly/fortnightly → 주/격주 환산, 그 외 단가.

조직이 여러 개 들어 있는 추출 파일을 쓰면 서브 인보이스의 ENTITY(SOR, TCCS, TPM …)와 같은 조직의 Xero 고객하고만 비교한다. ENTITY 가 S1/S2/S4 같은 참조 코드면 rules.xlsx 의 `default_entity`(SOR). ENTITY 열이 없는 파일(예: `… TF 현동 Paul H&Y Invoice W1.xlsx` 가드닝 파일)은 제목의 조직 코드(TF)나 주소가 맞는 고객이 몰려 있는 조직을 자동으로 고른다. 추출 파일에 없는 조직의 줄만 "다른 조직" 으로 회색 표시된다.

## 고치고 싶을 때 (직원)
- 화면 맨 아래 **수정 요청 · 피드백** 에 제목과 내용을 적고 **보내기** → 확인 상자에서 내용을 다시 보고 **이대로 보내기** (실수로 눌러도 바로 나가지 않는다). 접수 번호(#N)가 나오고, 그 아래 **접수된 피드백** 목록에서 상태(접수됨 → 처리 중 → 완료)와 Claude 의 마지막 답글을 볼 수 있다. 잘못 보냈거나 중복이면 본인 요청은 **취소** 로 닫는다. GitHub 저장소는 비공개라 직원이 링크를 열면 404 가 나오므로 화면 목록으로 본다. 사진을 올리지 못해도(토큰 권한 부족 등) 글은 접수된다. 어느 파일·시트·행인지 적으면 빠르다. GitHub 이슈가 자동으로 만들어지고(본문에 `@claude`, 요청자 이메일 포함) Claude 가 수정안(PR)을 만들면 대표 승인 후 자동 배포된다.
- 관리자: 이슈 자동 생성에는 Azure 앱 설정 `GITHUB_ISSUES_TOKEN`(이 저장소만, 권한 Issues: Read and write + Contents: Read and write 인 fine-grained 토큰. Contents 는 첨부 사진을 compare/feedback/attachments/ 에 올리기 위함, 저장소 Timeless15000/ix)이 필요하다. 없으면 화면이 GitHub 새 이슈 페이지 링크를 대신 보여준다. `@claude` 처리에는 GitHub 시크릿 `ANTHROPIC_API_KEY` 가 필요하다.
- 약어, 키워드, 색 기준, 무시할 항목 같은 규칙은 `rules/rules.xlsx` 에 있다(개발자·Claude 가 고침).

## 로컬 실행 (개발자용)
```
pip install -r requirements.txt
python -m pytest -q
streamlit run app.py
python run_local.py <Xero추출.xlsx> <서브인보이스.xlsx> [출력.xlsx] [시트명|ALL] [rules.xlsx]
```
로컬에서 Xero 연결을 시험하려면 환경변수 XERO_CLIENT_ID / XERO_CLIENT_SECRET / XERO_REDIRECT_URI(예: http://localhost:8501/) 를 주고, Xero 앱에 그 redirect URI 를 등록한다. 토큰은 `./data/xero_token.json` (git 제외).

## 배포
- Azure App Service (Linux, Python 3.12). 시작 명령: `bash startup.sh`
- 한 웹앱에서 세 화면(2026-09-20 주소 통합): `startup.sh` 가 이 Streamlit 앱을 컨테이너 안 127.0.0.1:8501 (`baseUrlPath=compare`)에 띄우고, ix 저장소 `setup/` 의 Node 앱(`/home/site/xero-setup/app.zip` → `/tmp/xero-setup` 에 풀어 실행)을 앞단으로 띄운다. Node 앱이 `/compare` 를 Streamlit 으로 넘기고 `/setup`·`/extra`·`/api` 를 직접 처리한다. zip 이나 Node 가 없으면 예전처럼 Streamlit 만 뜬다. 재시작하면 새 컨테이너가 준비될 때까지(1~5분) 이전 컨테이너가 응답한다.
- GitHub `main` 에 머지되면 `.github/workflows/azure-deploy.yml` 이 배포한다. 인증은 GitHub OIDC(Entra 앱 `github-xero-margin-check`), 변수 `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_WEBAPP_NAME`.
- 앱 주소: https://ix.timelesscommercial.com.au (Cloudflare DNS → App Service, Azure 관리 인증서; margin.timelesscommercial.com.au 도 같은 앱). 기본 주소 https://timeless-xero-margin-dqgpbkc5gjc3etf7.australiaeast-01.azurewebsites.net 는 Chrome Safe Browsing 이 로그인 리다이렉트를 오탐하므로 쓰지 않는다. (리소스 그룹 xero-margin-check-rg, Australia East, Basic B1)
- 로그인: App Service 인증(Easy Auth) → Microsoft, 회사 테넌트(timelesscommercial.com.au) 계정만. 앱 등록 `timeless-xero-margin`, 클라이언트 시크릿 만료 2028-09 (만료 전 Authentication 메뉴에서 갱신).
- `@claude` 이슈 처리는 `.github/workflows/claude.yml` (시크릿 `ANTHROPIC_API_KEY` 필요).
