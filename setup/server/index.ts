import express, { type Request, Response, NextFunction } from "express";
import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";
import { registerRoutes } from "./routes";
import { keepTokensAlive } from "./xero-client";
import { registerFlaggedSummary } from "./flagged-summary";
import { registerBarKey } from "./bar-key";
import { setupAuth } from "./auth";
import { sorIdentity } from "./sor-access";
import { serveStatic } from "./static";
import { createServer } from "http";

const app = express();
const httpServer = createServer(app);
const sorPreview = process.env.IX_SOR_PREVIEW === "1";

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// ── /compare → 비교 앱(Streamlit) ────────────────────────────────────────────
// 한 주소(ix.timelesscommercial.com.au)에서 /compare, /setup, /extra 를 같이 쓰기 위해
// 이 서버가 앞단이 되고, /compare 아래는 같은 컨테이너의 Streamlit(COMPARE_UPSTREAM,
// baseUrlPath=compare)으로 그대로 넘긴다. body 파서·세션·origin 검사보다 먼저 걸어야
// Streamlit 의 업로드/웹소켓을 건드리지 않는다.
const COMPARE_UPSTREAM = (process.env.COMPARE_UPSTREAM || "").replace(/\/+$/, "");
if (COMPARE_UPSTREAM) {
  const compareProxy = createProxyMiddleware({
    target: COMPARE_UPSTREAM,
    changeOrigin: false,
    ws: true,
    xfwd: true,
    pathFilter: (path) => path === "/compare" || path.startsWith("/compare/"),
    on: {
      error: (_err, _req, res) => {
        // Streamlit 이 아직 뜨는 중이면 잠깐 뒤 자동 새로고침
        const r = res as Response;
        if (typeof r.status === "function" && !r.headersSent) {
          r.status(503).send(
            "<!DOCTYPE html><html><head><meta charset='utf-8'><meta http-equiv='refresh' content='4'>" +
            "<style>body{font-family:sans-serif;padding:2rem;color:#555}</style></head>" +
            "<body><p>Compare is starting — this page refreshes by itself in a moment.</p></body></html>",
          );
        }
      },
    },
  });
  app.use(compareProxy);
  httpServer.on("upgrade", (req, socket, head) => {
    if ((req.url || "").startsWith("/compare")) {
      (compareProxy as any).upgrade(req, socket, head);
    }
  });
}

// ── /accounts → Accounts 앱(Next.js, 저장소 xero-accounts) ─────────────────────
// 같은 컨테이너의 127.0.0.1:3100 (startup.sh 가 ACCOUNTS_UPSTREAM 을 준다). 경로는 그대로 넘긴다
// (그 앱이 basePath=/accounts 로 빌드됨). Azure 인증 헤더(X-MS-CLIENT-PRINCIPAL-NAME)도 그대로 전달되어
// 그 앱이 Accounts 담당(급여·쓰기)인지 판단한다. body 파서보다 먼저 걸어야 POST 본문이 그대로 간다.
const ACCOUNTS_UPSTREAM = (process.env.ACCOUNTS_UPSTREAM || "").replace(/\/+$/, "");
if (ACCOUNTS_UPSTREAM) {
  app.use(
    createProxyMiddleware({
      target: ACCOUNTS_UPSTREAM,
      changeOrigin: false,
      xfwd: true,
      pathFilter: (path) => path === "/accounts" || path.startsWith("/accounts/"),
      on: {
        error: (_err, _req, res) => {
          const r = res as Response;
          if (typeof r.status === "function" && !r.headersSent) {
            r.status(503).send(
              "<!DOCTYPE html><html><head><meta charset='utf-8'><meta http-equiv='refresh' content='4'>" +
              "<style>body{font-family:sans-serif;padding:2rem;color:#555}</style></head>" +
              "<body><p>Accounts is starting — this page refreshes by itself in a moment.</p></body></html>",
            );
          }
        },
      },
    }),
  );
}

// ── /apps → staff XERO / OUTLOOK bars and the Xero-App page (ix repo xero-apps/, deployed to /home/site/xero-apps) ──
// Public on purpose (owner, 4 Oct 2026): the Azure sign-in skips /apps/* because the desktop bars, the update .bat
// files and the browser script download their updates from here and can't sign in. Only tool code and installers
// live there — no customer data. The menu's "Apps" (/xero-app, was "Xero-App" until 17 Oct 2026) opens the page.
// The OUTLOOK bar's Flagged Summary for staff PCs (AI key stays on the server) — server/flagged-summary.ts
registerFlaggedSummary(app);
registerBarKey(app); // Rec Auto OK remittance lookups from the XERO bar — server/bar-key.ts
const APPS_DIR = process.env.APPS_DIR || "/home/site/xero-apps";
app.use(
  "/apps",
  express.static(APPS_DIR, {
    fallthrough: false,
    dotfiles: "ignore",
    setHeaders: (res, filePath) => {
      res.setHeader("Cache-Control", "no-cache"); // always check for the newest bar / tools
      // The bars read updates as text (WinHttp ResponseText) and compare them with the file on disk: without
      // "charset=utf-8" the Korean text comes out garbled. Same type GitHub raw used to send.
      if (/\.(ahk|bat|ini|txt|md)$/i.test(filePath)) res.setHeader("Content-Type", "text/plain; charset=utf-8");
    },
  }),
);
app.get("/xero-app", (_req, res) => res.redirect(302, "/apps/Timeless_App.html"));

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse).slice(0, 2000)}`;
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  // ── STEP 1: 먼저 포트를 연다 ─────────────────────────────────────────────
  // 호스팅의 상태 확인이 / 를 계속 두드리므로, 무거운 초기화 전에 포트를 열고 가볍게 응답한다.
  let _serverReady = false;

  // / — 준비 전에는 200 "시작 중", 준비 후에는 Outstanding payments (/accounts/outstanding) 로 보낸다.
  //   쿼리스트링이 있으면 (예전 주소 `/?code=…` 로 돌아오는 Xero 콜백) /compare/ 로 그대로 넘긴다.
  app.get("/", (req, res) => {
    if (!_serverReady) {
      res.status(200).send(
        "<!DOCTYPE html><html><head><title>Starting…</title>" +
        "<meta http-equiv='refresh' content='3'>" +
        "<style>body{font-family:sans-serif;padding:2rem;color:#555}</style>" +
        "</head><body>" +
        "<p>The server is starting — this page refreshes by itself in a moment.</p>" +
        "</body></html>"
      );
      return;
    }
    const qs = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    // Old Xero callbacks (`/?code=…`) still go to the Compare app; everyone else lands on Outstanding payments
    // (owner, 2 Oct 2026).
    if (qs && COMPARE_UPSTREAM) return res.redirect(302, "/compare/" + qs);
    res.redirect(302, sorPreview ? "/compare/" : "/accounts/outstanding");
  });

  // /api/* — 준비 전에는 503 (조용히 성공한 척하지 않는다)
  app.use("/api", (_req, res, next) => {
    if (_serverReady) return next();
    res.status(503).json({
      error: "Server initializing — please retry in a few seconds",
      code: "STARTING_UP",
      retryAfter: 5,
    });
  });

  const port = parseInt(process.env.PORT || "5000", 10);
  await new Promise<void>((resolve) => {
    httpServer.listen(
      // reusePort 는 Windows 에서 지원되지 않는다 (로컬 개발용). Azure(Linux)에서는 그대로 사용.
      { port, host: sorPreview ? "127.0.0.1" : "0.0.0.0", reusePort: process.platform !== "win32" },
      () => {
        log(`serving on port ${port} (initializing…)`);
        resolve();
      },
    );
  });

  // ── STEP 2: 초기화 (auth → routes → static) ─────────────────────────────
  await setupAuth(app);
  if (sorPreview || process.env.IX_SOR_ENABLED === "1") {
    app.get(/^\/sor$/, (req, res) => res.redirect(308, req.originalUrl.replace("/sor", "/sor/")));
    app.use("/sor", sorIdentity(process.env));
    app.use(createProxyMiddleware({
      target: `http://127.0.0.1:${process.env.SOR_LOCAL_PORT || "8766"}`,
      pathFilter: path => path.startsWith("/sor/"),
      on: { proxyReq: fixRequestBody },
    }));
  }
  await registerRoutes(httpServer, app);

  // Xero connection keep-alive (60-day refresh token): 5 minutes after start, then every 6 hours (refreshes once a day).
  const keepAlive = () => keepTokensAlive().catch((e) => console.error("[xero keepalive]", e instanceof Error ? e.message : e));
  setTimeout(keepAlive, 5 * 60_000).unref();
  setInterval(keepAlive, 6 * 3600_000).unref();

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ── STEP 3: 준비 완료 ────────────────────────────────────────────────────
  _serverReady = true;
  log(`server fully initialized${COMPARE_UPSTREAM ? ` (compare → ${COMPARE_UPSTREAM})` : ""}`);

  // 예전에는 여기서 "가장 최근 토큰 하나만 남기고 전부 삭제" 했다. 조직(SOR/TF/TCCS/TPM)별
  // 토큰을 서로 지우는 위험한 동작이라 제거했다. 토큰은 조직별로 독립 보관된다 (server/storage.ts).
})();
