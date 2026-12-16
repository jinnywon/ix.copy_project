import type { RequestHandler } from "express";

// Only the hosted ix gateway may forward an Easy Auth identity to the loopback register.
// The local Python preview selects its own fixed profile and ignores incoming identities.
export function sorIdentity(env: NodeJS.ProcessEnv): RequestHandler {
  const preview = env.IX_SOR_PREVIEW === "1";
  const hosted = env.IX_SOR_ENABLED === "1";
  const key = env.SOR_IX_SECRET || "";
  return (req, res, next) => {
    delete req.headers["x-ix-sor-key"];
    delete req.headers["x-ix-sor-user"];
    if (preview && !hosted && !env.WEBSITE_SITE_NAME) return next();
    if (preview || !hosted || !env.WEBSITE_SITE_NAME || !/^[!-~]{32,}$/.test(key)) {
      res.status(503).json({ error: "SOR access is not configured." });
      return;
    }
    const name = req.get("x-ms-client-principal-name");
    if (!name || !req.get("x-ms-client-principal-id") ||
        req.get("x-ms-client-principal-idp")?.toLowerCase() !== "aad") {
      res.status(401).json({ error: "Sign in with a company Microsoft account." });
      return;
    }
    req.headers["x-ix-sor-user"] = name;
    req.headers["x-ix-sor-key"] = key;
    next();
  };
}
