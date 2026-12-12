/**
 * server/auth.ts
 *
 * 누가 들어올 수 있는지는 앱 앞단의 Azure App Service 인증(Microsoft 로그인, 회사 계정만)이 막는다.
 * 이 파일은 그 뒤에서:
 *  - 브라우저 세션(메모리 저장) — Xero OAuth nonce 를 연결을 시작한 브라우저에 묶는 데 쓴다
 *  - 상태를 바꾸는 요청(POST 등)의 same-origin 검사
 *  - 예전 SPA 와의 호환용 /api/auth/* 엔드포인트
 * 만 담당한다. Replit 시절의 PostgreSQL 세션/로그인 시도 테이블과 passphrase 로그인은 제거했다.
 *
 * 인스턴스가 하나(B1)라 메모리 세션으로 충분하다. 재시작하면 세션이 사라지지만,
 * 세션에는 "Xero 연결 진행 중" 정보만 있어서 연결을 다시 누르면 된다. Xero 토큰은 파일 저장소에 있다.
 */
import type { Express, Request, Response, NextFunction } from "express";
import session from "express-session";
import createMemoryStore from "memorystore";

// requireOwner 는 호출부 호환용 no-op (접근 통제는 Azure 로그인이 담당).
export function requireOwner(_req: Request, _res: Response, next: NextFunction): void {
  return next();
}

export async function setupAuth(app: Express): Promise<void> {
  // Azure 프록시 뒤: req.protocol / req.ip / Secure 쿠키가 올바르게 동작하도록
  app.set("trust proxy", 1);

  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    console.error("[auth] FATAL: SESSION_SECRET is not set.");
    process.exit(1);
  }

  const isProduction = process.env.NODE_ENV === "production";
  const MemoryStore = createMemoryStore(session);

  app.use(
    session({
      store: new MemoryStore({ checkPeriod: 24 * 60 * 60 * 1000 }),
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      name: "xero.sid",
      cookie: {
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      },
    }),
  );

  // ── Same-origin 검사 (상태를 바꾸는 모든 요청) ─────────────────────────────
  // 기대 origin 은 현재 요청의 프로토콜 + Host 에서 그대로 만든다 (허용 목록 없음).
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();

    const expectedOrigin = `${req.protocol}://${req.get("host")}`;
    const origin = req.get("origin");
    if (!origin || origin === "null") {
      res.status(403).json({
        error:
          "Origin header absent or null — cross-origin or non-browser request rejected.",
      });
      return;
    }
    if (origin !== expectedOrigin) {
      res.status(403).json({
        error: "Origin mismatch — cross-origin request rejected.",
      });
      return;
    }
    if (req.get("sec-fetch-site") === "cross-site") {
      res.status(403).json({
        error: "Sec-Fetch-Site: cross-site — cross-origin request rejected.",
      });
      return;
    }
    next();
  });

  // ── SPA 호환 엔드포인트 ───────────────────────────────────────────────────
  app.get("/api/auth/user", (req, res) => {
    // Azure 로그인 사용자 (Easy Auth 가 넣어 주는 헤더). 화면 표시·기록용.
    const user = req.get("x-ms-client-principal-name") || null;
    res.json({ authenticated: true, user });
  });

  app.post("/api/auth/login", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (req, res) => {
    req.session.destroy(() => {
      res.clearCookie("xero.sid");
      res.json({ ok: true });
    });
  });
}
