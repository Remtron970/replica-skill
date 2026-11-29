// Fails if the JavaScript needed for the first screen grows past the budget (gzip).
// Usage: npm run build && node scripts/budget.mjs
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
const BUDGET_KB = 210;
const dist = new URL("../dist/", import.meta.url);
const html = readFileSync(new URL("index.html", dist), "utf8");
const files = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
let total = 0;
for (const f of new Set(files)) {
  const kb = gzipSync(readFileSync(new URL(f, dist))).length / 1024;
  total += kb;
  console.log(`${kb.toFixed(1).padStart(7)} KB  ${f}`);
}
console.log(`${total.toFixed(1).padStart(7)} KB  first-screen JavaScript (gzip), budget ${BUDGET_KB} KB`);
if (total > BUDGET_KB) {
  console.error("Over budget.");
  process.exit(1);
}
