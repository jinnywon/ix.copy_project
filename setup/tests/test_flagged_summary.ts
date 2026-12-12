import assert from "node:assert/strict";
import { splitSummary, staffEmail } from "../server/flagged-summary";

const graph = (body: object, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

(async () => {
  assert.equal(await staffEmail(undefined, graph({})), null);
  assert.equal(await staffEmail("Bearer a1", graph({ mail: "Kim@TimelessCommercial.com.au" })), "kim@timelesscommercial.com.au");
  assert.equal(await staffEmail("Bearer a2", graph({ userPrincipalName: "x@teamforce.net.au" })), "x@teamforce.net.au");
  assert.equal(await staffEmail("Bearer a3", graph({ mail: "someone@gmail.com" })), null);
  assert.equal(await staffEmail("Bearer a4", graph({}, false)), null);
  assert.deepEqual(splitSummary("EN:\n- a\nACTION: b\nKO:\n- 가\n조치: 나"), { en: "- a\nACTION: b", ko: "- 가\n조치: 나" });
  assert.deepEqual(splitSummary("plain"), { en: "plain", ko: "plain" });
  console.log("flagged summary: 7 assertions passed");
})();
