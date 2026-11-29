// Cold-load performance of Home on a throttled phone (Lighthouse-like "slow 4G", 4x CPU).
// Usage: npm run build && node scripts/perf.mjs   (prints median of 3 runs)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const PORT = 4181;
const server = spawn(process.execPath, [`${root}node_modules/vite/bin/vite.js`, "preview", "--port", String(PORT), "--strictPort"], { cwd: root, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch();
const runs = [];
let warm = 0;
try {
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ ...devices["iPhone 15"], serviceWorkers: "block" });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    let js = 0;
    page.on("response", async (r) => {
      if (r.url().endsWith(".js")) js += Number((await r.headerValue("content-length").catch(() => null)) ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length;
    });
    const t0 = Date.now();
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
    await page.getByRole("region", { name: "Greeting" }).waitFor({ timeout: 60_000 });
    const ready = Date.now() - t0;
    const m = await page.evaluate(
      () =>
        new Promise((res) => {
          const out = { fcp: 0, lcp: 0 };
          new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name === "first-contentful-paint" && (out.fcp = e.startTime))).observe({ type: "paint", buffered: true });
          new PerformanceObserver((l) => l.getEntries().forEach((e) => (out.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
          setTimeout(() => res(out), 500);
        }),
    );
    runs.push({ fcp: Math.round(m.fcp), lcp: Math.round(m.lcp), homeReady: ready, jsKB: Math.round(js / 1024) });
    await ctx.close();
  }
  // Repeat visit with the offline cache (service worker) warmed up, same throttling.
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${PORT}/`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(1500);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const t0 = Date.now();
    await page.reload();
    await page.getByRole("region", { name: "Greeting" }).waitFor({ timeout: 60_000 });
    warm = Date.now() - t0;
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
const med = (k) => runs.map((r) => r[k]).sort((a, b) => a - b)[1];
console.log(JSON.stringify({ runs, median: { fcp: med("fcp"), lcp: med("lcp"), homeReady: med("homeReady"), jsKB: med("jsKB") }, repeatVisitHomeReady: warm }));
