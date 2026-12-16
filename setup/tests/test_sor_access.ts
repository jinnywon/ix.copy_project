import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { Request, Response } from "express";
import { sorIdentity } from "../server/sor-access";

const login = {
  "x-ms-client-principal-idp": "aad",
  "x-ms-client-principal-id": "local-test-principal",
  "x-ms-client-principal-name": "member@example.invalid",
};
const env = {
  WEBSITE_SITE_NAME: "local-fixture", IX_SOR_ENABLED: "1",
  SOR_IX_SECRET: randomBytes(32).toString("hex"),
};

function run(config: NodeJS.ProcessEnv, identity: Record<string, string>) {
  const headers: Record<string, string> = {
    "x-ix-sor-key": "client", "x-ix-sor-user": "other@example.invalid", ...identity,
  };
  let status = 0;
  const req = { headers, get: (name: string) => headers[name] } as Request;
  const res = { status(code: number) { status = code; return this; }, json() {} } as Response;
  sorIdentity(config)(req, res, () => { status = 200; });
  return { status, headers };
}

test("ix passes the authenticated company identity to SOR", () => {
  const result = run(env, login);
  assert.equal(result.status, 200);
  assert.equal(result.headers["x-ix-sor-user"], login["x-ms-client-principal-name"]);
  assert.equal(result.headers["x-ix-sor-key"], env.SOR_IX_SECRET);
});

test("hosted register requires a complete sign-in and gateway configuration", () => {
  assert.equal(run(env, {}).status, 401);
  for (const field of Object.keys(login)) {
    assert.equal(run(env, { ...login, [field]: "" }).status, 401);
  }
  assert.equal(run({ ...env, SOR_IX_SECRET: "" }, login).status, 503);
  assert.equal(run({ ...env, WEBSITE_SITE_NAME: "" }, login).status, 503);
  assert.equal(run({ ...env, IX_SOR_PREVIEW: "1" }, login).status, 503);
});

test("loopback preview clears any browser-supplied register identity", () => {
  const result = run({ IX_SOR_PREVIEW: "1" }, {});
  assert.equal(result.status, 200);
  assert.equal(result.headers["x-ix-sor-key"], undefined);
  assert.equal(result.headers["x-ix-sor-user"], undefined);
});
