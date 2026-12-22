import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

assert.equal(vercel.routes, undefined, "vercel.json must not mix legacy routes with redirects");
assert.equal(vercel.builds, undefined, "vercel.json must not keep legacy static builds when redirecting");
assert.equal(vercel.outputDirectory, "docs", "vercel.json must set outputDirectory to docs");
assert.ok(Array.isArray(vercel.redirects) && vercel.redirects.length === 1, "expected a single catch-all redirect");

const [rule] = vercel.redirects;
assert.equal(rule.source, "/:path*");
assert.equal(rule.destination, "https://wellness.delx.ai/connectors/polar");
assert.equal(rule.statusCode, 308);

console.log("vercel-redirect-test: ok (308 -> https://wellness.delx.ai/connectors/polar)");
