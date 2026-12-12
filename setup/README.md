# xero-setup (Xero-Setup · Extra-Xero)

견적서를 올리면 Xero 에 Contact 와 Repeating Invoice 를 만들어 주고(Xero-Setup), 엑스트라 엑셀을 올리면 기존 Xero 인보이스에 라인을 붙여 주는(Extra-Xero) 직원용 도구입니다. Replit 의 `sor-xerosetup` 을 옮겨 온 것입니다.

주소: https://ix.timelesscommercial.com.au/setup (Xero-Setup) · https://ix.timelesscommercial.com.au/extra (Extra-Xero).
같이 쓰는 비교 도구: https://ix.timelesscommercial.com.au/compare (Compare of INVOICE & XERO). 화면 위의 메뉴로 오갑니다.

## 쓰는 법 (직원)
1. 회사 Microsoft 계정으로 로그인.
2. 왼쪽 위에서 조직(SOR / TCCS / TPM / TF)을 고른다. 초록 점이 있으면 Xero 에 연결된 상태. 없으면 연결 버튼 → Xero 로그인 → 그 조직 허용.
3. **Xero-Setup**: 견적서 파일을 올린다 → 읽힌 내용을 확인·수정 → Xero Contact 를 고르거나 새로 만들고 → Repeating Invoice(또는 Sales Invoice) 생성.
4. **Extra-Xero**: 엑스트라 엑셀을 올린다 → Xero 인보이스 찾기 → 매칭 확인 → 반영.

## 개발
```
npm install
npm run check     # 타입 검사
npm test          # 파서·매칭·저장소 테스트 (네트워크 없음)
npm run build
SESSION_SECRET=dev PORT=5000 npm run dev
```
로컬에서 Xero 연결을 시험하려면 `XERO_CLIENT_ID` / `XERO_CLIENT_SECRET` 환경변수와, Xero 앱에 `http://localhost:5000/api/xero/callback` Redirect URI 가 필요합니다. 토큰은 `./data/xero_tokens.json` (git 제외).

## 고치고 싶을 때
GitHub Issues 에 한국어로 적고 본문에 `@claude` 를 넣으면 Claude 가 수정안(PR)을 만들고, 대표 승인 후 자동 배포됩니다. 규칙은 `CLAUDE.md` 참고.

## 배포
비교 앱과 같은 Azure App Service `timeless-xero-margin` 안에서 돕니다 (이 앱이 앞단, `/compare` 는 비교 앱으로 넘김). `main` 에 머지되면 `.github/workflows/azure-deploy.yml` 이 빌드해서 `app.zip` 을 올리고 재시작합니다. 설정값과 Xero 앱 정보는 `CLAUDE.md` 의 "배포" 참고.
