# xero-accounts — Claude 작업 지침

Timeless 경리 직원용 Xero 앱. 한국어로 소통. **화면 문구와 API 오류 메시지는 영어만** (2026-09-25 요청). 표는 `SortTh`/`lib/sort.ts` 로 열 머리 클릭 정렬.

## 규칙
- 급여와 Xero 연결(connect/disconnect)은 **Accounts 전용** (`ACCOUNTS_EMAILS`, `requireAccounts()`). Bulk actions(Xero 쓰기)는 대표 결정(2026-09-29)으로 **로그인한 모든 직원** — `requireStaff()` (개인 Microsoft 로그인 필수, 공용 비밀번호는 쓰기 불가). Monthly sales 는 `requireSales()`, Timeless Clean 쓰기는 `requireOneOff()`. Custom Connection 에 쓰기·급여 권한이 전부 있으므로 이 검사들이 방어선이다.
- Xero 쓰기는 항상 미리보기 → 확인 → 실행 → `lib/audit.ts` 기록 → 되돌리기 가능. 실행 때 서버가 규칙으로 다시 계산한다 (브라우저가 보낸 새 값을 그대로 쓰지 않는다). 조직별 잠금 `withOrgLock`.
- 테스트·개발 중 실제 Xero 에 쓰기 실행 금지 — 미리보기(읽기)까지만. 실제 실행은 Accounts 담당이 화면에서.
- 급여 데이터는 이름·상태·날짜·금액 합계만 브라우저로 보낸다 (TFN, 은행, 주소, 생년월일 금지).
- 인증은 조직별 Custom Connection (client_credentials). 토큰 요청 body 는 `grant_type=client_credentials` 만 — scope 를 넣지 않는다 (invalid_scope). OAuth authorize/redirect 흐름을 만들지 않는다.
- Xero 호출은 `lib/xero.ts` (server-only) 로만. 비밀값은 `.env.local` / 서버 설정에만. 코드·로그·이슈·PR·채팅에 넣지 않는다.
- 테스트는 네트워크 없이 (`lib/` 의 순수 함수). 실제 Xero 확인은 대표가 로컬에서.
- Xero 분당 60회 제한 — 목록은 `summaryOnly` + 큰 pageSize 로 한 번에 받는다.

## 구조
- Next.js 16 App Router. 미들웨어는 `proxy.ts` (Next 16 이름).
- `lib/orgs.ts` 조직 코드·env 이름, `lib/xero.ts` 토큰 캐시 + GET, `lib/invoices.ts` 가공, `lib/session.ts` 공용 비밀번호 세션.
- `npm test` → `npm run build` → `npm run check` 통과해야 PR.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
