import { test } from "node:test";
import assert from "node:assert/strict";
import { canChange, contributors, shortName, storedName, toggleLike, validateSkill } from "../lib/skills.ts";

test("skills: validate, like toggle, who may change", () => {
  assert.equal(validateSkill({ title: " ", category: "AI" }).ok, false);
  assert.equal(validateSkill({ title: "x", category: "Nope" }).ok, false);
  const v = validateSkill({ title: " Draft replies ", category: "AI", summary: "s", body: "a\r\nb" });
  assert.ok(v.ok && v.title === "Draft replies" && v.body === "a\nb");
  assert.deepEqual(toggleLike(["a"], "b"), ["a", "b"]);
  assert.deepEqual(toggleLike(["a", "b"], "a"), ["b"]); // press again = take it back
  assert.equal(canChange({ author: "a@x" }, "b@x", false), false);
  assert.equal(canChange({ author: "a@x" }, "a@x", false), true);
  assert.equal(canChange({ author: "a@x" }, "b@x", true), true);
});

test("skills: posts and likes per person", () => {
  const c = contributors([
    { author: "kim@x", likes: ["a", "b"], createdAt: "2026-10-01" },
    { author: "lee@x", likes: [], createdAt: "2026-10-03" },
    { author: "kim@x", likes: ["c"], createdAt: "2026-10-02" },
  ]);
  assert.deepEqual(c.map((x) => [x.author, x.posts, x.likes, x.last]), [["kim@x", 2, 3, "2026-10-02"], ["lee@x", 1, 0, "2026-10-03"]]);
  assert.equal(shortName("brian.kim@timelesscommercial.com.au"), "brian.kim");
  assert.equal(storedName("u", "x.png", "image/png"), "u.png");
  assert.equal(storedName("u", "SKILL.md", "text/markdown"), "u.md");
  assert.equal(storedName("u", "noext", ""), "u.bin");
});

test("skills: comments", async () => {
  const { validateComment, canDeleteComment } = await import("../lib/skills.ts");
  assert.equal(validateComment("  ").ok, false);
  assert.equal(validateComment("x".repeat(2001)).ok, false);
  const v = validateComment(" nice\r\none ");
  assert.ok(v.ok && v.text === "nice\none");
  assert.equal(canDeleteComment({ author: "a" }, { author: "p" }, "a", false), true); // writer
  assert.equal(canDeleteComment({ author: "a" }, { author: "p" }, "p", false), true); // skill's poster
  assert.equal(canDeleteComment({ author: "a" }, { author: "p" }, "z", false), false);
  assert.equal(canDeleteComment({ author: "a" }, { author: "p" }, "z", true), true); // Accounts
});
