#!/bin/bash
# Azure App Service 시작 명령 (Configuration → General settings → Startup Command: bash startup.sh)
#
# 한 주소(ix.timelesscommercial.com.au)에서 세 화면을 쓴다:
#   /compare  → 이 저장소의 Streamlit 앱 (컨테이너 안 127.0.0.1:8501, baseUrlPath=compare)
#   /setup, /extra, /api → ix 저장소 setup/ 의 Node 앱 (앞단, $PORT)
#   /accounts → ix 저장소 accounts/ 의 Next.js 앱 (127.0.0.1:3100, 앞단이 프록시)
# Node 앱은 ix 저장소의 deploy.yml 이 /home/site/xero-setup/app.zip (dist + node_modules) 로 올려 둔다.
# /home 은 네트워크 디스크라 작은 파일이 많으면 느리다 → 시작할 때마다 컨테이너 로컬 디스크(/tmp)에 풀어서 돌린다.
# zip 이나 Node 가 없으면 예전처럼 Streamlit 만 띄운다.
pip install -r requirements.txt

# Xero 연결 유지 (2026-10-15): /compare 의 refresh token 은 60일 안 쓰면 만료 → 12시간마다 확인, 하루 지났으면 갱신.
# (/setup 은 Node 서버가 스스로 한다.) 실패하면 로그에 "[compare keepalive] FAILED" 가 남는다.
( sleep 300; while true; do python keepalive.py; sleep 43200; done ) &

# Invoice Review 추출 파일을 매일 12시 읽기 뒤에 미리 만든다 (대표 2026-11-17: "들어가면 로딩 없이"). 10분마다 확인,
# 오늘 12시 이후 사본이 있으면 아무것도 안 한다. 실패하면 로그에 "[compare prebuild] FAILED".
( sleep 240; while true; do python prebuild.py; sleep 600; done ) &

SETUP_ZIP=/home/site/xero-setup/app.zip
RUN_DIR=/tmp/xero-setup
ACCOUNTS_ZIP=/home/site/xero-accounts/app.zip
ACCOUNTS_DIR=/tmp/xero-accounts
NODE_VER=v22.23.2
NODE_HOME=/home/tools/node-$NODE_VER-linux-x64

if [ -f "$SETUP_ZIP" ]; then
  # 이 컨테이너는 Python 이미지라 Node 가 없다. 공식 바이너리를 /home/tools 에 한 번만 받아 둔다 (/home 은 재시작해도 남음).
  # 실행 파일(bin/node) 하나만 푼다. 전체(npm 등 수천 개 파일)를 /home 에 풀면 몇 분 걸리고 tar 가 오류를 낸다.
  if [ ! -x "$NODE_HOME/bin/node" ]; then
    echo "[startup] downloading Node $NODE_VER"
    mkdir -p /home/tools && curl -fsSL "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-x64.tar.gz" \
      | tar -xz -C /home/tools "node-$NODE_VER-linux-x64/bin/node"
  fi
  echo "[startup] unpacking xero-setup to $RUN_DIR"
  rm -rf "$RUN_DIR" && mkdir -p "$RUN_DIR" && python -m zipfile -e "$SETUP_ZIP" "$RUN_DIR"
  if [ -f "$ACCOUNTS_ZIP" ]; then
    echo "[startup] unpacking xero-accounts to $ACCOUNTS_DIR"
    rm -rf "$ACCOUNTS_DIR" && mkdir -p "$ACCOUNTS_DIR" && python -m zipfile -e "$ACCOUNTS_ZIP" "$ACCOUNTS_DIR"
  fi
fi

if [ -f "$RUN_DIR/dist/index.cjs" ] && [ -x "$NODE_HOME/bin/node" ]; then
  echo "[startup] streamlit on 127.0.0.1:8501 (/compare) + node front on ${PORT:-8000}"
  python -m streamlit run app.py --server.port 8501 --server.address 127.0.0.1 --server.baseUrlPath compare \
    --server.headless true --browser.gatherUsageStats false &
  if [ -f "$ACCOUNTS_DIR/server.js" ]; then
    # Accounts 앱(Next.js standalone). 컨테이너 안에서만 듣는다 — 밖에서는 앞단의 /accounts 로만 들어온다.
    # Microsoft 로그인(AUTH_MODE=azure)은 앞의 Azure 인증이 넣어 주는 X-MS-CLIENT-PRINCIPAL-NAME 을 쓴다.
    # Xero 키와 ACCOUNTS_EMAILS 는 웹앱 App settings 에서 온다.
    echo "[startup] xero-accounts on 127.0.0.1:3100 (/accounts)"
    (cd "$ACCOUNTS_DIR" && PORT=3100 HOSTNAME=127.0.0.1 NODE_ENV=production AUTH_MODE=azure       DATA_DIR=/home/data/xero-accounts "$NODE_HOME/bin/node" server.js) &
    export ACCOUNTS_UPSTREAM=http://127.0.0.1:3100
  fi
  cd "$RUN_DIR"
  export NODE_ENV=production
  export COMPARE_UPSTREAM=http://127.0.0.1:8501
  export DATA_DIR=/home/data/xero-setup
  export APP_BASE_URL="${APP_BASE_URL:-https://ix.timelesscommercial.com.au}"
  exec "$NODE_HOME/bin/node" dist/index.cjs
else
  echo "[startup] xero-setup bundle or Node missing - streamlit only"
  exec python -m streamlit run app.py --server.port ${PORT:-8000} --server.address 0.0.0.0 --server.headless true --browser.gatherUsageStats false
fi
