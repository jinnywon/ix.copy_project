import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { verifyBarKey } from "../server/bar-key";

// Same key format as accounts/lib/bar-key.ts signBarKey.
const env = { BAR_KEY_SECRET: "test-secret" };
const k = createHmac("sha256", "test-secret").update("xbar-key-v1").digest();
const body = `${Buffer.from("mia@timelesscommercial.com.au").toString("base64url")}.${1_000 + 180 * 86400_000}`;
const key = `${body}.${createHmac("sha256", k).update(body).digest("base64url")}`;
assert.equal(verifyBarKey(key, 2_000, env), "mia@timelesscommercial.com.au");
assert.equal(verifyBarKey(key, 1_000 + 181 * 86400_000, env), null);
assert.equal(verifyBarKey(key, 2_000, { BAR_KEY_SECRET: "x" }), null);
assert.equal(verifyBarKey("", 2_000, env), null);
console.log("bar key ok");
