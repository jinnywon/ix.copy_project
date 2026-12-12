import express, { type Express } from "express";
import compression from "compression";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  const spaRoutes = new Set(["/setup", "/extra", "/extras", "/login"]);   // /extras, /login 은 화면에서 새 주소로 넘긴다
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(compression());
  // Vite gives assets content-hashed names, so they can be cached for a year; index.html must always be fresh.
  app.use("/assets", express.static(path.resolve(distPath, "assets"), { maxAge: "365d", immutable: true }));
  app.use(express.static(distPath, { maxAge: 0, setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") }));

  // Only known client routes receive the SPA shell. Unknown and retired page
  // URLs remain genuine 404s, while express.static continues to serve assets.
  // Do not mount this middleware on a wildcard: Express would strip the
  // matched pathname, making req.path "/" even for a retired URL.
  app.use((req, res) => {
    if (!spaRoutes.has(req.path)) {
      return res.status(404).send("Not Found");
    }
    res.setHeader("Cache-Control", "no-cache");
    return res.sendFile(path.resolve(distPath, "index.html"));
  });
}
