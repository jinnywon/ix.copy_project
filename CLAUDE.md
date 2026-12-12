# ix — 저장소 안내 (Claude)

세 앱이 한 저장소에 있다. 작업할 앱 폴더의 CLAUDE.md 를 따른다: `accounts/CLAUDE.md`, `setup/CLAUDE.md`, `compare/CLAUDE.md`.

- 배포는 `.github/workflows/deploy.yml` 하나뿐 (main 에 push → 바뀐 앱만 빌드·테스트 → 차례로 업로드 → 재시작 1번).
  예전처럼 앱마다 따로 배포하지 않는다 (동시 배포로 startup.sh 가 사라져 503 이 났던 일, 2026-10-01).
- 커밋은 한 앱씩 나눠도 되고 같이 해도 된다. push 한 번 = 배포 한 번.
