import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

assert.equal(vercel.routes, undefined, "vercel.json must not mix legacy routes with redirects");
assert.equal(vercel.builds, undefined, "vercel.json must not keep legacy static builds when redirecting");
assert.equal(vercel.outputDirectory, "docs", "vercel.json must set outputDirectory to docs");
assert.ok(Array.isArray(vercel.redirects) && vercel.redirects.length === 2, "expected explicit root and subpath redirects");

const sources = new Set(vercel.redirects.map((rule) => rule.source));
assert.ok(sources.has("/"), "must explicitly redirect root /");
assert.ok(sources.has("/:path+"), "must redirect all subpaths /:path+");

for (const rule of vercel.redirects) {
  assert.equal(rule.destination, "https://wellness.delx.ai/connectors/polar");
  assert.equal(rule.statusCode, 308);
}

console.log("vercel-redirect-test: ok (308 / and /:path+ -> https://wellness.delx.ai/connectors/polar)");
