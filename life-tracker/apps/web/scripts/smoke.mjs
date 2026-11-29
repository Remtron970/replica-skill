// End-to-end smoke test against the production build.
//   npm run build && npm run smoke            (SHOTS=dir to save screenshots)
// Checks: every route renders on phone + desktop, axe accessibility scan
// (light + dark), navigation, settings persistence, dialog focus handling,
// toasts, and that the installed app shell opens offline.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const SHOTS = process.env.SHOTS;
const PORT = 4173;
const URL = `http://localhost:${PORT}/`;
const ROUTES = ["", "academics", "schedule", "assignments", "email", "health", "news", "calendar", "productivity", "ai", "notifications", "briefing", "settings", "account", "design"];
const CLOUD_PORT = 4175;

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "  ✓" : "  ✗"} ${msg}`);
  if (!cond) failures++;
};

// Run Vite's own binary (not via npx) so killing it really stops the server.
const viteBin = path.join(root, "node_modules/vite/bin/vite.js");
const server = spawn(process.execPath, [viteBin, "preview", "--port", String(PORT), "--strictPort"], { cwd: root, stdio: "ignore" });
// Second build with cloud sync configured against a simulated Supabase API (see "Cloud" below).
const cloudServer = spawn(process.execPath, [viteBin, "preview", "--port", String(CLOUD_PORT), "--strictPort", "--outDir", "dist-cloud", "--bypass-lock"], { cwd: root, stdio: "ignore" });
const stop = () => { server.kill(); cloudServer.kill(); };
process.on("exit", stop);

async function waitForServer(url = URL) {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("preview server did not start");
}

async function axe(page) {
  await page.evaluate(axeSource);
  const res = await page.evaluate(() =>
    // eslint-disable-next-line no-undef
    axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }),
  );
  return res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function settle(page, ms = 500) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}

// ---------------------------------------------------------------------------
// Simulated Supabase (Auth + PostgREST) — enough of the real API shapes to
// exercise sign-in, profile sync and account deletion end to end.
// ---------------------------------------------------------------------------
const SB = "https://test-project.supabase.co";
// Simulated weather services (shapes from Open-Meteo and api.weather.gov docs).
async function mockWeather(ctx) {
  const calls = [];
  const send = (route, data) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(data) });
  await ctx.route("https://geocoding-api.open-meteo.com/**", (r) => (calls.push(r.request().url()), send(r, { results: [
    { name: "Grand Junction", latitude: 39.06387, longitude: -108.55065, country_code: "US", admin1: "Colorado", timezone: "America/Denver" },
    { name: "Grand Junction", latitude: 35.0487, longitude: -89.1878, country_code: "US", admin1: "Tennessee", timezone: "America/Chicago" },
  ] })));
  await ctx.route("https://api.open-meteo.com/**", (r) => {
    calls.push(r.request().url());
    const today = new Date();
    const day = (n) => { const d = new Date(today.getTime() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    return send(r, { current: { temperature_2m: 38.6, apparent_temperature: 33.2, weather_code: 2, wind_speed_10m: 6.1, is_day: 1 }, daily: { time: [0, 1, 2, 3, 4].map(day), weather_code: [2, 71, 3, 0, 1], temperature_2m_max: [47.8, 40.1, 44, 50, 52], temperature_2m_min: [24.3, 22, 25, 27, 28], precipitation_probability_max: [5, 60, 10, 0, 0] } });
  });
  await ctx.route("https://api.weather.gov/**", (r) => (calls.push(r.request().url()), send(r, { type: "FeatureCollection", features: [
    { properties: { id: "urn:test:1", event: "Winter Storm Warning", headline: "Winter Storm Warning until Sunday 5 AM", severity: "Severe", ends: new Date(Date.now() + 20 * 3_600_000).toISOString(), areaDesc: "Grand Valley; Grand Mesa", description: "Heavy snow expected. Total accumulations of 6 to 10 inches.", instruction: "Travel could be very difficult.", status: "Actual", messageType: "Alert" } },
  ] })));
  return calls;
}
const SYNC_TABLES = ["terms", "grading_scales", "courses", "grade_categories", "grade_items", "past_courses", "day_types", "schedule_blocks", "schedule_exceptions", "assignments", "emails", "health_daily", "weight_entries", "events", "tasks", "habits", "habit_logs", "goals", "goal_entries"];
const NEWS_ROWS = (now) => [
  { id: "a".repeat(32), region_key: "world", provider: "guardian", category: "world", title: "Trade summit: leaders meet in Geneva – live updates", summary: "Leaders meet for a second day.", source_name: "The Guardian", url: "https://www.theguardian.com/world/live/summit", image_url: null, published_at: new Date(now - 10 * 60_000).toISOString(), is_live: true },
  { id: "b".repeat(32), region_key: "world", provider: "rss", category: "world", title: "Leaders meet for second day of trade summit in Geneva", summary: "Talks continue on trade.", source_name: "BBC News", url: "https://www.bbc.co.uk/news/articles/summit", image_url: null, published_at: new Date(now - 20 * 60_000).toISOString(), is_live: false },
  { id: "c".repeat(32), region_key: "world", provider: "guardian", category: "technology", title: "New chip announced by chipmaker", summary: null, source_name: "The Guardian", url: "https://www.theguardian.com/technology/chip", image_url: null, published_at: new Date(now - 3 * 3_600_000).toISOString(), is_live: false },
];
async function cloudChecks() {
  const USER = { id: "8b0f7a52-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "remy@example.com", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const calls = [];
  const tables = {};
  const integrations = [];
  const healthKeys = [];
  const aiCalls = [];
  let tick = 0;
  let row = {
    id: USER.id,
    display_name: "From Cloud",
    timezone: "UTC",
    theme: "dark",
    nav_pins: ["news", "health"],
    dashboard_layout: [{ id: "important", visible: true }],
    demo_mode: false,
    prefs_updated_at: "2026-11-01T00:00:00Z",
  };
  const ctx = await browser.newContext({ ...devices["iPhone 15"], serviceWorkers: "block" });
  await ctx.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const u = new globalThis.URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()) : undefined;
    calls.push({ method: req.method(), path: u.pathname + u.search, body, auth: req.headers()["authorization"], apikey: req.headers()["apikey"] });
    const json = (status, data, headers = {}) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: data === undefined ? "" : JSON.stringify(data) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (u.pathname === "/auth/v1/otp") return json(200, {});
    if (u.pathname === "/auth/v1/verify") {
      if (body?.token !== "123456") return json(403, { code: "otp_expired", error_code: "otp_expired", msg: "Token has expired or is invalid" });
      const now = Math.floor(Date.now() / 1000);
      return json(200, { access_token: "test-access", token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "test-refresh", user: USER });
    }
    if (u.pathname === "/auth/v1/user") return json(200, USER);
    if (u.pathname === "/auth/v1/logout") return json(204);
    if (u.pathname === "/rest/v1/profiles" && req.method() === "GET") {
      const wantsObject = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      return json(200, wantsObject ? row : [row]);
    }
    if (u.pathname === "/rest/v1/profiles" && req.method() === "PATCH") {
      row = { ...row, ...body };
      return json(204);
    }
    if (u.pathname === "/rest/v1/rpc/delete_my_account") return json(204);
    if (u.pathname === "/rest/v1/integrations" && req.method() === "GET") {
      const provider = u.searchParams.get("provider")?.replace(/^eq\./, "");
      const rows = provider ? integrations.filter((r) => r.provider === provider) : integrations;
      if ((req.headers()["accept"] || "").includes("vnd.pgrst.object")) return rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" });
      return json(200, rows);
    }
    if (u.pathname === "/rest/v1/health_ingest_tokens" && req.method() === "GET") {
      if ((req.headers()["accept"] || "").includes("vnd.pgrst.object")) return healthKeys.length ? json(200, healthKeys[0]) : json(406, { code: "PGRST116", message: "no rows" });
      return json(200, healthKeys);
    }
    if (u.pathname === "/functions/v1/health-token") {
      if (body?.revoke) return (healthKeys.length = 0), json(200, { ok: true, revoked: true });
      healthKeys.splice(0, healthKeys.length, { id: "hk1", created_at: new Date().toISOString(), last_used_at: null });
      return json(200, { ok: true, key: "lth_TESTKEY0000000000000000000000000000000000000", url: "https://test.supabase.co/functions/v1/health-ingest" });
    }
    if (u.pathname === "/functions/v1/google-auth" && body?.service === "calendar") return json(200, { url: `http://localhost:${CLOUD_PORT}/#/calendar?gcal=connected` });
    if (u.pathname === "/functions/v1/calendar-sync") return json(200, { ok: true, calendars: 1, upserted: 1, removed: 0 });
    if (u.pathname === "/functions/v1/ai-chat") {
      aiCalls.push(body);
      const nd = (events) => route.fulfill({ status: 200, contentType: "application/x-ndjson", headers: { "access-control-allow-origin": "*" }, body: events.map((e) => JSON.stringify(e)).join("\n") + "\n" });
      const last = body.messages.at(-1);
      const result = Array.isArray(last.content) ? last.content.find((b) => b.type === "tool_result") : null;
      if (!result) {
        const content = [{ type: "thinking", thinking: "", signature: "sig-1" }, { type: "text", text: "Let me check your email." }, { type: "tool_use", id: "toolu_1", name: "get_email_summaries", input: { days: 2, category: "all" } }];
        return nd([{ t: "text", d: "Let me check your email." }, { t: "tool", name: "get_email_summaries" }, { t: "done", content, stop_reason: "tool_use", model: "claude-opus-5-5" }]);
      }
      if (result.is_error) return nd([{ t: "text", d: `I can't look that up: ${result.content}` }, { t: "done", content: [{ type: "text", text: `I can't look that up: ${result.content}` }], stop_reason: "end_turn", model: "claude-opus-5-5" }]);
      const found = JSON.parse(result.content);
      const important = Array.isArray(found) ? found.filter((e) => e.category === "important") : [];
      const text = important.length ? `You have **${important.length} important email**:\n\n- **${important[0].subject}** from ${important[0].from}: ${important[0].summary}` : "No important emails.";
      return nd([{ t: "text", d: text }, { t: "done", content: [{ type: "text", text }], stop_reason: "end_turn", model: "claude-opus-5-5" }]);
    }
    if (u.pathname === "/rest/v1/push_subscriptions") return json(200, [], { "content-range": "*/0" });
    if (u.pathname === "/rest/v1/scheduled_notifications") return req.method() === "GET" ? json(200, []) : json(204);
    if (u.pathname === "/functions/v1/news-refresh") return json(200, { ok: true, results: [{ region: "world", status: "refreshed", saved: 3, problems: [] }] });
    if (u.pathname === "/rest/v1/news_articles") return json(200, NEWS_ROWS(Date.now()));
    if (u.pathname === "/rest/v1/news_regions") return json(200, [{ region_key: "world", label: "World", last_refreshed_at: new Date().toISOString(), last_error: "NPR: HTTP 503" }]);
    if (u.pathname === "/functions/v1/email-sync") return json(200, { ok: true, added: 0, updated: 0, expired: 0 });
    if (u.pathname === "/functions/v1/email-summarize")
      return json(200, { analysis: { category: "school", summary: "Coach moved practice to 4 PM Thursday.", hasDeadline: false, deadlineOn: null, needsReply: false, isSchool: true, importance: 2, source: "ai" } });
    if (u.pathname === "/rest/v1/integrations" && req.method() === "PATCH") {
      integrations.forEach((r) => Object.assign(r, body));
      return json(204);
    }
    if (u.pathname === "/functions/v1/school-connect-canvas") {
      if (!body?.baseUrl || !body?.token) return json(400, { error: "Enter your school's Canvas address and the access token." });
      integrations.push({ id: "int-canvas", provider: "canvas", status: "connected", account_label: "Remy · school.instructure.com", last_sync_at: new Date().toISOString(), last_error: null });
      return json(200, { ok: true, changed: 9 });
    }
    if (u.pathname === "/functions/v1/school-sync") return json(200, { results: { canvas: { ok: true, changed: 0 } } });
    // Synced tables (courses, grade_items, …): upsert + "changed since" reads, with newest-edit-wins.
    const table = u.pathname.replace("/rest/v1/", "");
    if (SYNC_TABLES.includes(table)) {
      const t = (tables[table] ??= new Map());
      if (req.method() === "POST") {
        for (const r of Array.isArray(body) ? body : [body]) {
          const cur = t.get(r.id);
          if (cur && Date.parse(r.client_updated_at) < Date.parse(cur.client_updated_at)) continue;
          t.set(r.id, { ...r, updated_at: new Date(Date.now() + ++tick).toISOString() });
        }
        return json(201);
      }
      if (req.method() === "GET") {
        const since = u.searchParams.get("updated_at")?.replace(/^gt\./, "");
        const rows = [...t.values()].filter((r) => (since ? Date.parse(r.updated_at) > Date.parse(since) : !r.deleted)).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at));
        return json(200, rows);
      }
    }
    return json(404, { message: "not mocked" });
  });

  const c = await ctx.newPage();
  watch(c, "cloud");
  const CURL = `http://localhost:${CLOUD_PORT}/`;
  await c.goto(`${CURL}#/settings`);
  await settle(c);
  await c.fill("#name", "Local Remy");
  await c.getByRole("button", { name: "Save", exact: true }).click(); // local change made after the cloud copy → local should win
  await c.getByRole("button", { name: /Not signed in/ }).click();
  await settle(c, 300);
  await c.getByRole("textbox", { name: "Email" }).fill("not-an-email");
  await c.getByRole("button", { name: "Email me a code" }).click();
  ok(await c.getByText("Enter a valid email address.").isVisible(), "rejects an invalid email before calling the server");
  await c.getByRole("textbox", { name: "Email" }).fill("Remy@Example.com");
  await c.getByRole("button", { name: "Email me a code" }).click();
  await c.getByRole("textbox", { name: "Code" }).waitFor({ timeout: 3000 });
  const otp = calls.find((x) => x.path.startsWith("/auth/v1/otp"));
  ok(otp?.body?.email === "remy@example.com" && otp?.apikey === "test-anon-key", "sends a sign-in code to the normalized email with the public key");
  await c.getByRole("textbox", { name: "Code" }).fill("000000");
  await c.getByRole("button", { name: "Verify and sign in" }).click();
  ok(await c.getByText(/wrong or has expired/).waitFor({ timeout: 3000 }).then(() => true, () => false), "wrong code shows a helpful error");
  await c.getByRole("textbox", { name: "Code" }).fill("123456");
  await c.getByRole("button", { name: "Verify and sign in" }).click();
  await c.waitForURL(/#\/$/, { timeout: 4000 }).catch(() => {});
  await settle(c, 1500);
  ok(c.url().endsWith("#/"), "verified code signs in and returns Home");
  const patch1 = calls.find((x) => x.method === "PATCH");
  ok(patch1?.body?.display_name === "Local Remy" && patch1?.auth === "Bearer test-access", "newer device settings are pushed to the profile (authorized as the user)");
  ok(patch1?.path.includes(`id=eq.${USER.id}`), "update targets only the user's own row");

  await c.goto(`${CURL}#/settings`);
  await settle(c, 500);
  await c.getByRole("radio", { name: "Light" }).click();
  await c.waitForTimeout(1500);
  ok(row.theme === "light" && Date.parse(row.prefs_updated_at) > Date.parse("2026-11-02"), "changing a setting syncs it to the cloud");

  // Another device changed things more recently → this device takes the cloud copy.
  row = { ...row, display_name: "Changed Elsewhere", theme: "dark", prefs_updated_at: new Date(Date.now() + 60_000).toISOString() };
  await c.reload();
  await settle(c, 1500);
  ok((await c.inputValue("#name")) === "Changed Elsewhere", "newer cloud settings replace older device settings");
  ok(await c.evaluate(() => document.documentElement.classList.contains("dark")), "theme from the cloud copy applied");

  await c.goto(`${CURL}#/academics`);
  await settle(c, 500);
  await c.getByRole("button", { name: "Add a class" }).click();
  await c.getByRole("textbox", { name: "Class name" }).fill("Synced Physics");
  await c.getByRole("dialog").getByRole("button", { name: "Add class" }).click();
  await settle(c, 3000);
  const up = calls.find((x) => x.method === "POST" && x.path.startsWith("/rest/v1/courses"));
  ok(up?.body?.[0]?.name === "Synced Physics" && up?.body?.[0]?.user_id === USER.id && up?.auth === "Bearer test-access", "a new class uploads to the account (as the user)");
  {
    // A second device signed in to the same account downloads it.
    const c2 = await ctx.newPage();
    await c2.goto(`${CURL}#/academics`);
    await settle(c2, 2500);
    ok(await c2.getByText("Synced Physics").first().isVisible(), "the class appears on another signed-in device");
    await c2.close();
  }

  await c.goto(`${CURL}#/settings`);
  await settle(c, 800);
  const school = c.getByRole("region", { name: "School connections" });
  await school.getByRole("button", { name: "Connect" }).nth(1).click(); // Canvas
  const canvasSheet = c.getByRole("dialog", { name: "Connect Canvas" });
  await canvasSheet.getByRole("button", { name: "Connect Canvas" }).click();
  ok(await canvasSheet.getByText(/Enter your school's Canvas address/).isVisible(), "Canvas form asks for the address and token");
  await canvasSheet.getByRole("textbox", { name: "Canvas address" }).fill("school.instructure.com");
  await canvasSheet.getByLabel("Access token").fill("1234~abcdefghijklmnopqrstuvwxyz");
  await canvasSheet.getByRole("button", { name: "Connect Canvas" }).click();
  await settle(c, 1000);
  const connectCall = calls.find((x) => x.path === "/functions/v1/school-connect-canvas");
  ok(connectCall?.body?.baseUrl === "school.instructure.com" && connectCall?.auth === "Bearer test-access", "token is sent to the server function (as the user), not stored in the app");
  ok(await c.getByText("Canvas connected").isVisible(), "Canvas connection confirmed");
  ok((await school.innerText()).includes("Remy · school.instructure.com"), "connection shows its account and status");
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/phone-school-connected.png` });
  await school.getByRole("button", { name: "Sync now" }).click();
  await settle(c, 800);
  ok(await c.getByText("School data synced").isVisible(), "Sync now runs a school sync");
  await school.getByRole("button", { name: "Disconnect" }).click();
  await settle(c, 800);
  ok(calls.some((x) => x.method === "PATCH" && x.path.startsWith("/rest/v1/integrations") && x.body?.status === "disconnected"), "Disconnect switches the connection off");

  // Email, with Gmail connected (rows as the email-sync function writes them).
  const yest = new Date(Date.now() - 86_400_000);
  yest.setHours(10, 0, 0, 0);
  integrations.push({ id: "int-gmail", provider: "gmail", status: "connected", account_label: "remy@district.org", last_sync_at: new Date().toISOString(), last_error: null });
  const er = (id, o) => ({ id, user_id: USER.id, client_updated_at: new Date().toISOString(), updated_at: new Date(Date.now() + ++tick).toISOString(), deleted: false, source: "gmail", external_id: id, thread_id: null, from_name: "", from_email: "", subject: "", snippet: "", received_at: yest.toISOString(), labels: [], unread: true, category: "other", summary: "", summary_source: "ai", has_deadline: false, deadline_on: null, needs_reply: false, is_school: false, importance: 0, web_url: `https://mail.google.com/mail/?authuser=remy%40district.org#all/${id}`, dismissed: false, ...o });
  tables.emails = new Map([
    ["9a1b0000-0000-4000-8000-000000000001", er("9a1b0000-0000-4000-8000-000000000001", { from_name: "Ms. Rivera", subject: "Field trip form", category: "important", summary: "Return the signed field-trip form by Friday.", has_deadline: true, deadline_on: "2026-12-04", is_school: true, importance: 3 })],
    ["9a1b0000-0000-4000-8000-000000000002", er("9a1b0000-0000-4000-8000-000000000002", { from_name: "Store", subject: "Sale", category: "notifications", summary: "A store sale this week." })],
  ]);
  await c.goto(`${CURL}#/email`);
  await settle(c, 2500);
  const emailMain = await c.locator("main").innerText();
  ok(emailMain.includes("remy@district.org") && emailMain.includes("Connected"), "Email shows the connected Gmail account");
  ok(emailMain.includes("You got 2 emails yesterday — 1 important, 1 with a deadline."), "daily recap summarizes yesterday");
  await c.getByRole("button", { name: /Field trip form/ }).first().click();
  ok(await c.getByRole("dialog").getByText("AI summary").isVisible(), "AI summaries are labeled as AI");
  ok((await c.getByRole("link", { name: /Open in Gmail/ }).getAttribute("href")).startsWith("https://mail.google.com/"), "opens the original in Gmail");
  await c.keyboard.press("Escape");
  await c.getByRole("button", { name: "Check for new email" }).click();
  await settle(c, 800);
  ok(calls.some((x) => x.path === "/functions/v1/email-sync" && x.auth === "Bearer test-access"), "Check now runs an email sync as the user");
  await c.getByRole("button", { name: "Paste", exact: true }).click();
  await c.getByLabel("Email text").fill("Practice is moved to 4pm on Thursday because of the field.");
  await c.getByRole("button", { name: "Summarize" }).click();
  await settle(c, 800);
  ok(await c.getByRole("dialog").getByText("Coach moved practice to 4 PM Thursday.").isVisible(), "signed in: pasted emails get the server's AI summary");
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/phone-email-cloud.png` });
  await c.keyboard.press("Escape");

  // Health: make a Shortcut key, then rows arrive as the health-ingest function writes them.
  await c.goto(`${CURL}#/health`);
  await settle(c, 1200);
  await c.getByRole("button", { name: "Connect Apple Health" }).click();
  const hd = c.getByRole("dialog");
  await hd.getByRole("button", { name: "Make my key" }).click();
  await settle(c, 600);
  ok(calls.some((x) => x.path === "/functions/v1/health-token" && x.auth === "Bearer test-access"), "Health: key is made by the server for the signed-in user");
  ok((await hd.innerText()).includes("Bearer lth_TESTKEY") && (await hd.innerText()).includes("/functions/v1/health-ingest"), "Health: key and address are shown once to copy into the Shortcut");
  ok((await hd.innerText()).includes("Run Immediately"), "Health: guide explains the daily automation");
  const hv = await axe(c);
  ok(hv.length === 0, `Health connect sheet passes axe${hv.length ? ": " + hv.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
  await c.keyboard.press("Escape");
  const localDay = (n) => { const d = new Date(Date.now() - n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const hr = (n, o) => ({ id: `7c1d0000-0000-4000-8000-00000000000${n}`, user_id: USER.id, client_updated_at: new Date().toISOString(), updated_at: new Date(Date.now() + ++tick).toISOString(), deleted: false, source: "shortcut", external_id: `shortcut:${localDay(n)}`, day: localDay(n), steps: null, distance_km: null, active_energy_kcal: null, exercise_minutes: null, ...o });
  tables.health_daily = new Map([hr(0, { steps: 9120, distance_km: "6.437", active_energy_kcal: "410.5", exercise_minutes: 32 }), hr(1, { steps: 4300 })].map((r) => [r.id, r]));
  healthKeys[0].last_used_at = new Date().toISOString();
  await c.reload();
  await settle(c, 2500);
  const hm = await c.locator("main").innerText();
  ok(hm.includes("Receiving") && hm.includes("9,120") && hm.includes("From Apple Health"), "Health: Shortcut data appears with its source");
  ok(hm.includes("4.0 mi") && hm.includes("411 kcal") && hm.includes("32 min"), "Health: distance in miles, energy and exercise shown");
  ok((await c.locator("figure[role=img]").count()) >= 1, "Health: steps chart renders");
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/phone-health-cloud.png`, fullPage: true });
  await c.goto(CURL);
  await settle(c, 1000);
  ok((await c.locator("main").innerText()).includes("9,120"), "Home: steps today from Apple Health");

  // Calendar, signed in: connect Google Calendar (read-only), its events appear, can't be edited here.
  await c.goto(`${CURL}#/calendar`);
  await settle(c, 1000);
  await c.getByRole("button", { name: "Calendar settings" }).click();
  await c.getByRole("dialog").getByRole("button", { name: "Connect Google Calendar" }).click();
  await settle(c, 800);
  ok(calls.some((x) => x.path === "/functions/v1/google-auth" && x.body?.service === "calendar"), "Calendar: Google sign-in asks for the calendar service");
  ok(await c.getByText("Google Calendar connected (read-only).").isVisible(), "Calendar: says Google Calendar connected (read-only)");
  integrations.push({ id: "int-gcal", provider: "google_calendar", status: "connected", account_label: "Google Calendar", last_sync_at: new Date().toISOString(), last_error: null, settings: { calendars: ["remy@example.com"] } });
  const gStart = new Date(); gStart.setHours(15, 45, 0, 0);
  tables.events = new Map([["6e000000-0000-4000-8000-000000000001", { id: "6e000000-0000-4000-8000-000000000001", user_id: USER.id, client_updated_at: new Date().toISOString(), updated_at: new Date(Date.now() + ++tick).toISOString(), deleted: false, source: "google_calendar", external_id: "gcal:remy@example.com:abc", title: "Dentist appointment", starts_at: gStart.toISOString(), ends_at: new Date(gStart.getTime() + 45 * 60_000).toISOString(), all_day: false, location: "Main St", notes: null, calendar_name: "remy@example.com", url: "https://www.google.com/calendar/event?eid=abc", repeat: "none", repeat_until: null, reminder_minutes: null }]]);
  await c.reload();
  await settle(c, 2500);
  await c.getByRole("button", { name: /Dentist appointment/ }).first().click();
  const gd = await c.getByRole("dialog").innerText();
  ok(gd.includes("Life Tracker can only read it") && !gd.includes("Save"), "Calendar: Google events open read-only with a link to Google Calendar");
  await c.keyboard.press("Escape");

  // AI, signed in: the app runs the tool on the device and sends the result back.
  await c.goto(`${CURL}#/ai`);
  await settle(c, 1000);
  await c.getByRole("button", { name: "Summarize my emails from yesterday." }).click();
  await c.getByText(/You have 1 important email/).waitFor({ timeout: 8000 }).catch(() => {});
  const aiText = await c.locator("main").innerText();
  ok(aiText.includes("Field trip form") && aiText.includes("You have 1 important email"), "AI: answers from the user's own email summaries, looked up on the device");
  ok(aiCalls.length === 2 && aiCalls[0].messages[0].content[0].text.startsWith("<app_context>"), "AI: each question carries the app context (date, sections, statuses)");
  ok(aiCalls[0].sections.includes("email") && !aiCalls[0].sections.includes("health"), "AI: health is off by default; allowed sections are sent");
  ok(JSON.stringify(aiCalls[1].messages[1]).includes("sig-1") && aiCalls[1].messages[2].content[0].tool_use_id === "toolu_1", "AI: the previous turn is sent back unchanged with the tool result");
  ok(!JSON.stringify(aiCalls[1].messages[2]).includes("snippet"), "AI: email tool sends summaries, not email text");
  const av = await axe(c);
  ok(av.length === 0, `AI page passes axe${av.length ? ": " + av.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
  if (av.length) for (const x of av) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/phone-ai-cloud.png`, fullPage: true });
  await c.getByRole("button", { name: "AI access" }).click();
  await c.getByRole("dialog").getByRole("switch", { name: "Email summaries" }).click();
  await c.keyboard.press("Escape");
  await c.getByLabel("Message Life Tracker AI").fill("Any emails?");
  await c.getByRole("button", { name: "Send" }).click();
  await settle(c, 1500);
  const q2 = aiCalls.at(-2); // the request carrying the new question (the last one carries the tool result)
  ok(!q2.sections.includes("email") && JSON.stringify(q2.messages.at(-1)).includes("Email summaries: TURNED OFF"), "AI: turning a section off removes it immediately and tells the AI");
  ok((await c.locator("main").innerText()).includes("Email summaries is turned off for the AI in AI settings"), "AI: a lookup in a turned-off section is refused on the device");
  ok(JSON.parse(await c.evaluate(() => localStorage.getItem("lt.ai.history"))).length >= 4, "AI: the conversation is kept on this device");

  // News, signed in: refresh is requested, stories grouped and labeled, every card links out.
  await c.goto(`${CURL}#/news`);
  await settle(c, 2000);
  ok(calls.some((x) => x.path === "/functions/v1/news-refresh" && x.auth === "Bearer test-access"), "News: opening asks the server to refresh (as the user)");
  const nm = await c.locator("main").innerText();
  ok(nm.includes("Reported by 2 outlets") && nm.includes("Breaking"), "News: same story from two outlets is grouped; live + 2 outlets in the hour = Breaking");
  ok(nm.includes("Some sources didn't answer: NPR: HTTP 503"), "News: says when a source didn't answer");
  const links = await c.locator("main article a[href^='https://'], main li a[href^='https://']").evaluateAll((els) => els.map((e) => [e.getAttribute("href"), e.getAttribute("target"), e.getAttribute("rel")]));
  ok(links.length >= 3 && links.every(([, t, r]) => t === "_blank" && r?.includes("noopener")), "News: every story links to its original, opening safely in a new tab");
  await c.getByRole("button", { name: "Technology" }).click();
  ok((await c.locator("main").innerText()).includes("New chip announced") && !(await c.locator("main").innerText()).includes("Geneva"), "News: section filter");
  await c.getByRole("button", { name: "Top stories" }).click();
  await c.getByRole("button", { name: "Hide The Guardian" }).first().click();
  await settle(c, 300);
  ok(!(await c.locator("main").innerText()).includes("Reported by 2 outlets"), "News: hiding an outlet removes its stories");
  ok((await c.locator("main").innerText()).includes("Leaders meet for second day"), "News: the other outlet's version of the story stays");
  ok(!(await c.locator("main").innerText()).includes("Breaking"), "News: labels are recalculated from the outlets still shown");
  const nv = await axe(c);
  ok(nv.length === 0, `News page passes axe${nv.length ? ": " + nv.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
  if (nv.length) for (const x of nv) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/phone-news-cloud.png`, fullPage: true });

  await c.goto(`${CURL}#/account`);
  await settle(c, 500);
  ok(await c.getByText("remy@example.com").isVisible(), "account page shows the signed-in email");
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/phone-account-signed-in.png` });
  await c.getByRole("button", { name: "Delete account" }).click();
  await c.getByLabel('Type "DELETE" to confirm').fill("DELETE");
  await c.getByRole("dialog").getByRole("button", { name: "Delete account" }).click();
  await c.waitForTimeout(1500);
  ok(calls.some((x) => x.path === "/rest/v1/rpc/delete_my_account" && x.method === "POST" && x.auth === "Bearer test-access"), "delete account calls delete_my_account as the user");
  await settle(c, 800);
  // Only the reminder checker's "last checked" timestamp may remain: no settings, classes, grades, schedule or assignments.
  ok(await c.evaluate(() => !Object.keys(localStorage).some((k) => k === "lt.prefs" || k.startsWith("lt.c."))), "device data cleared after deleting the account");
  await ctx.close();
}

await waitForServer();
await waitForServer(`http://localhost:${CLOUD_PORT}/`);
const browser = await chromium.launch();
const errors = [];
const watch = (page, tag) => {
  page.on("pageerror", (e) => errors.push(`${tag}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${tag}: ${m.text()}`));
};

try {
  for (const scheme of ["light", "dark"]) {
    console.log(`\nPhone (${scheme})`);
    const ctx = await browser.newContext({ ...devices["iPhone 15"], colorScheme: scheme });
    const p = await ctx.newPage();
    watch(p, `phone-${scheme}`);
    for (const r of ROUTES) {
      await p.goto(`${URL}#/${r}`);
      await settle(p, 900);
      const h1 = (await p.locator("h1").first().innerText()).split("\n")[0];
      // Compare with the physical screen: an overflowing page also widens innerWidth on phones.
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.screen.width || window.innerWidth > window.screen.width);
      const v = await axe(p);
      ok(!!h1 && !overflow && v.length === 0, `/${r} → "${h1}"${overflow ? " HORIZONTAL SCROLL" : ""}${v.length ? " a11y: " + v.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
      if (v.length) for (const x of v) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
      if (SHOTS && ["", "settings", "design", "academics"].includes(r))
        await p.screenshot({ path: `${SHOTS}/phone-${scheme}-${r || "home"}.png`, fullPage: r !== "design" });
    }
    await ctx.close();
  }

  console.log("\nPhone interactions");
  const ctx = await browser.newContext({ ...devices["iPhone 15"], colorScheme: "light" });
  const p = await ctx.newPage();
  watch(p, "phone");
  await p.goto(URL);
  await settle(p);
  await p.getByRole("button", { name: /Current GPA/ }).click();
  await settle(p, 300);
  ok(p.url().endsWith("#/academics"), "stat card opens Academics");
  await p.getByRole("navigation", { name: "Main" }).getByText("Assignments").click();
  await settle(p, 300);
  ok(p.url().endsWith("#/assignments"), "tab bar opens Assignments");
  await p.getByRole("button", { name: "More" }).click();
  await p.waitForTimeout(500);
  ok(await p.getByRole("dialog", { name: "All sections" }).isVisible(), "More sheet opens");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/phone-more.png` });
  await p.keyboard.press("Escape");
  ok(await p.getByRole("dialog").waitFor({ state: "detached", timeout: 1000 }).then(() => true, () => false), "Escape closes the sheet");
  await p.getByRole("button", { name: "More" }).click();
  await p.waitForTimeout(400);
  await p.getByRole("dialog").getByText("Settings").click();
  await settle(p, 300);
  ok(p.url().endsWith("#/settings"), "More → Settings");
  await p.fill("#name", "Remy");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForTimeout(300);
  ok(await p.getByText("Nice to meet you, Remy!").isVisible(), "save shows a toast");
  await p.getByRole("radio", { name: "Dark" }).click();
  await p.getByRole("button", { name: "AI", pressed: true }).click();
  await p.getByRole("button", { name: "Health", pressed: false }).click();
  await p.reload();
  await settle(p, 300);
  ok(await p.evaluate(() => document.documentElement.classList.contains("dark")), "theme persists after reload");
  ok((await p.inputValue("#name")) === "Remy", "name persists after reload");
  ok((await p.getByRole("navigation", { name: "Main" }).innerText()).includes("Health"), "pinned tab appears in tab bar");
  await p.goto(URL);
  await settle(p);
  ok((await p.locator("h1").first().innerText()).includes("Remy"), "greeting uses saved name");
  await ctx.close();

  console.log("\nDesktop");
  const d = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" })).newPage();
  watch(d, "desktop");
  await d.goto(URL);
  await settle(d);
  if (SHOTS) await d.screenshot({ path: `${SHOTS}/desktop-home.png` });
  await d.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Health" }).click();
  await settle(d, 300);
  ok(d.url().endsWith("#/health"), "sidebar opens Health");
  await d.goto(`${URL}#/design`);
  await settle(d, 1200);
  if (SHOTS) await d.screenshot({ path: `${SHOTS}/desktop-design.png`, fullPage: true });
  ok((await d.locator("figure[role=img]").count()) >= 4, "design page renders 4 charts");
  await d.getByRole("button", { name: "Open dialog" }).click();
  await d.waitForTimeout(400);
  const dlg = d.getByRole("dialog", { name: "Disconnect Gmail?" });
  ok(await dlg.isVisible(), "dialog opens");
  ok(await d.evaluate(() => !!document.activeElement?.closest("[role=dialog]")), "focus moves into dialog");
  for (let i = 0; i < 5; i++) await d.keyboard.press("Tab");
  ok(await d.evaluate(() => !!document.activeElement?.closest("[role=dialog]")), "Tab stays inside dialog");
  await d.keyboard.press("Escape");
  ok(await dlg.waitFor({ state: "detached", timeout: 1000 }).then(() => true, () => false), "Escape closes dialog");
  ok(await d.evaluate(() => document.activeElement?.textContent === "Open dialog"), "focus returns to the opener");
  await d.getByRole("button", { name: "Show notification" }).click();
  await d.waitForTimeout(400);
  ok(await d.getByText("Biology lab due tomorrow").isVisible(), "notification toast appears");

  console.log("\nHome: demo mode, schedule, briefing, customize (clock fixed to Wed 25 Nov 2026, 8:25 AM)");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const h = await ctx.newPage();
    watch(h, "home");
    await h.clock.setFixedTime(new Date(2026, 10, 25, 8, 25));
    await h.goto(URL);
    await settle(h);
    ok(await h.getByText("Nothing connected yet.").isVisible(), "live mode says nothing is connected");
    ok(await h.getByText(/Not included \(not connected\)/).isVisible(), "live briefing lists unavailable sources");
    await h.getByRole("button", { name: "Try demo data" }).click();
    await settle(h, 900);
    ok(await h.getByText("Everything below is sample data — not yours.").isVisible(), "demo banner shown");
    ok((await h.getByText("Demo", { exact: true }).count()) >= 7, "every stat card carries a Demo badge");
    ok(await h.getByText("Happening now").isVisible(), "current class indicator");
    ok(await h.locator("li[aria-current=time]").innerText().then((t) => t.includes("Biology")), "Biology highlighted as current class");
    ok(await h.getByText(/Next: Algebra II at 9:00/).isVisible(), "next class shown");
    ok(await h.getByRole("progressbar", { name: "Biology progress" }).getAttribute("aria-valuenow").then((v) => v === "50"), "class progress is 50%");
    ok(await h.getByRole("region", { name: "Important" }).getByRole("button", { name: /Chapter 12 reading questions/ }).innerText().then((t) => t.includes("Overdue")), "overdue assignment listed first in Important");
    ok(await h.getByText(/You have 6 classes today, starting with Biology at 8:00/).isVisible(), "briefing summary uses demo data");
    const v = await axe(h);
    ok(v.length === 0, `demo Home passes axe${v.length ? ": " + v.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (v.length) for (const x of v) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await h.screenshot({ path: `${SHOTS}/phone-home-demo.png`, fullPage: true });
    await h.getByRole("button", { name: /Read full briefing/ }).click();
    await h.waitForTimeout(600);
    const sheet = h.getByRole("dialog", { name: "Daily briefing" });
    ok(await sheet.getByText("Suggested priorities").isVisible(), "full briefing opens with priorities");
    ok(!(await sheet.getByText("Unavailable data").count()), "demo briefing has no unavailable sources");
    if (SHOTS) await h.screenshot({ path: `${SHOTS}/phone-briefing.png` });
    await h.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached", timeout: 1500 }).catch(() => {});
    await h.getByRole("button", { name: "Customize Home" }).click();
    await h.waitForTimeout(500);
    for (let i = 0; i < 3; i++) await h.getByRole("button", { name: "Move Important up" }).click();
    await h.getByRole("switch", { name: "At a glance" }).click();
    if (SHOTS) await h.screenshot({ path: `${SHOTS}/phone-customize.png` });
    await h.keyboard.press("Escape");
    await h.reload();
    await settle(h, 700);
    const order = await h.locator("main section[aria-label], main section[aria-labelledby]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("aria-label") || e.querySelector("h2")?.textContent),
    );
    const firstCard = order.find((x) => x !== "Greeting" && x !== "Install Life Tracker");
    ok(firstCard === "Important", `custom order persists after reload (first: ${firstCard})`);
    ok(!order.includes("At a glance"), "hidden section stays hidden");
    await h.getByRole("button", { name: "Turn off" }).click();
    await settle(h, 300);
    ok(await h.getByText("Nothing connected yet.").isVisible(), "demo mode turns off");
    await ctx.close();
  }

  console.log("\nAcademics: classes, grades, categories, what-if, import, GPA");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const g = await ctx.newPage();
    watch(g, "academics");
    await g.goto(`${URL}#/academics`);
    await settle(g);
    ok(await g.getByText("Add your classes").isVisible(), "empty state explains how to start");
    // Class 1: points
    await g.getByRole("button", { name: "Add a class" }).click();
    await g.getByRole("dialog").getByRole("button", { name: "Add class" }).click();
    ok(await g.getByText("Enter the class name.").isVisible(), "class form requires a name");
    await g.getByRole("textbox", { name: "Class name" }).fill("Biology");
    await g.getByRole("combobox", { name: /Level/ }).selectOption("honors");
    await g.getByRole("dialog").getByRole("button", { name: "Add class" }).click();
    await settle(g, 600);
    ok(/#\/academics\/[0-9a-f-]{36}$/.test(g.url()), "new class opens its page");
    const addGrade = async (title, earned, possible, extra) => {
      await g.getByRole("button", { name: "Add grade" }).first().click();
      await g.getByRole("dialog").getByRole("textbox", { name: "Assignment", exact: true }).fill(title);
      await g.getByRole("dialog").getByRole("textbox", { name: "Score", exact: true }).fill(earned);
      await g.getByRole("dialog").getByRole("textbox", { name: "Out of", exact: true }).fill(possible);
      if (extra) await extra();
      await g.getByRole("dialog").getByRole("button", { name: "Add grade" }).click();
      await g.getByRole("dialog").waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    };
    await addGrade("Quiz 1", "18", "20");
    await addGrade("Test 1", "45", "50");
    ok(await g.getByText("90.0%").first().isVisible(), "points grade: (18+45)/(20+50) = 90.0%");
    await addGrade("Lab 1", "", "10", () => g.getByRole("button", { name: "Missing (counts as 0)" }).click());
    ok(await g.getByText("78.8%").first().isVisible(), "missing work counts as zero: 63/80 = 78.8%");
    ok(await g.getByText("1 missing").isVisible(), "missing badge shown");
    // What do I need
    await g.getByRole("combobox", { name: "To end with at least" }).selectOption("90");
    ok(await g.getByRole("status").filter({ hasText: "You need" }).innerText().then((t) => /99 out of 100/.test(t)), "what-do-I-need: (63 + x) / 180 = 90% → 99 out of 100");
    // What-if
    await g.getByRole("switch", { name: "What-if mode" }).click();
    await g.getByRole("button", { name: "Add a what-if grade" }).click();
    await g.getByRole("dialog").getByRole("textbox", { name: "Assignment", exact: true }).fill("Final");
    await g.getByRole("dialog").getByRole("textbox", { name: "Score", exact: true }).fill("100");
    await g.getByRole("dialog").getByRole("textbox", { name: "Out of", exact: true }).fill("100");
    await g.getByRole("dialog").getByRole("button", { name: "Add what-if grade" }).click();
    await settle(g, 400);
    ok(await g.getByText(/Projected grade: 90\.6%/).isVisible(), "what-if projects (63 + 100) / 180 = 90.6%");
    if (SHOTS) await g.screenshot({ path: `${SHOTS}/phone-course.png`, fullPage: true });
    const v1 = await axe(g);
    ok(v1.length === 0, `class page passes axe${v1.length ? ": " + v1.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (v1.length) for (const x of v1) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    await g.getByRole("switch", { name: "What-if mode" }).click();
    ok(!(await g.getByText(/Projected grade/).count()), "turning what-if off discards pretend grades");

    // Class 2: weighted categories via import + categories
    await g.goto(`${URL}#/academics/import`);
    await settle(g);
    await g.getByRole("textbox", { name: "Grade table" }).fill("Course\tAssignment\tCategory\tScore\tOut of\tDate\nChemistry\tUnit test\tTests\t80\t100\t11/20/2026\nChemistry\tHW 1\tHomework\t10\t10\t11/21/2026\nChemistry\tbad row\tHomework\tgreat\t10\t11/21/2026");
    await settle(g, 300);
    ok(await g.getByText("2 new grades").isVisible() && await g.getByText("1 row can't be read").isVisible(), "import preview counts new and unreadable rows");
    const v2 = await axe(g);
    ok(v2.length === 0, `import page passes axe${v2.length ? ": " + v2.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (SHOTS) await g.screenshot({ path: `${SHOTS}/phone-import.png`, fullPage: true });
    await g.getByRole("button", { name: "Import 2 grades" }).click();
    await settle(g, 500);
    ok(g.url().endsWith("#/academics"), "import returns to Academics");
    await g.goto(`${URL}#/academics/import`);
    await settle(g);
    await g.getByRole("textbox", { name: "Grade table" }).fill("Course\tAssignment\tCategory\tScore\tOut of\tDate\nChemistry\tUnit test\tTests\t80\t100\t11/20/2026");
    await settle(g, 300);
    ok(await g.getByText("1 already imported (skipped)").isVisible(), "importing the same grades again skips duplicates");
    await g.goto(`${URL}#/academics`);
    await settle(g, 600);
    await g.getByRole("button", { name: /Chemistry/ }).click();
    await settle(g, 500);
    ok(await g.getByText("81.8%").first().isVisible(), "imported class: 90/110 = 81.8% by points");
    await g.getByRole("button", { name: "Edit class" }).click();
    await g.getByRole("radio", { name: "Categories" }).click();
    await g.getByRole("dialog").getByRole("button", { name: "Save class" }).click();
    await settle(g, 500);
    await g.getByRole("button", { name: "Edit", exact: true }).click();
    await g.locator("#cat-weight-0").fill("60");
    await g.locator("#cat-weight-1").fill("40");
    await g.getByRole("button", { name: "Save categories" }).click();
    await settle(g, 500);
    ok(await g.getByText("88.0%").first().isVisible(), "weighted: 0.6×80 + 0.4×100 = 88.0%");

    // Overview, past class, GPA settings
    await g.goto(`${URL}#/academics`);
    await settle(g, 1500);
    await g.getByRole("button", { name: "Add", exact: true }).click();
    await g.getByRole("textbox", { name: "Term", exact: true }).fill("Spring 2026");
    await g.getByRole("textbox", { name: "Class", exact: true }).fill("Art");
    await g.getByRole("combobox", { name: "Final grade" }).selectOption("C");
    await g.getByRole("button", { name: "Add past class" }).click();
    await g.keyboard.press("Escape");
    await settle(g, 1500);
    // Biology 78.75 → C+ 2.3 (honors), Chemistry 88 → B+ 3.3 → term (2.3+3.3)/2 = 2.80; weighted (2.8+3.3)/2 = 3.05
    const tiles = await g.locator("section[aria-label=Summary]").innerText();
    ok(tiles.includes("2.80") && tiles.includes("3.05"), `GPA tiles: unweighted 2.80, weighted 3.05 (honors +0.5)`);
    ok(tiles.includes("2.53"), "cumulative GPA includes past class: (2.3+3.3+2.0)/3 = 2.53");
    const v3 = await axe(g);
    ok(v3.length === 0, `Academics overview passes axe${v3.length ? ": " + v3.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (v3.length) for (const x of v3) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await g.screenshot({ path: `${SHOTS}/phone-academics.png`, fullPage: true });
    await g.getByRole("button", { name: "GPA settings" }).click();
    await g.getByRole("combobox", { name: "Default grading scale" }).selectOption({ label: "Letters only · A = 90–100" });
    await g.getByRole("button", { name: "Save GPA settings" }).click();
    await settle(g, 1500);
    // Biology 78.75 → C (2), Chemistry 88 → B (3) → 2.50
    ok((await g.locator("section[aria-label=Summary]").innerText()).includes("2.50"), "changing the grading scale recalculates GPA (2.50)");
    await g.reload();
    await settle(g, 1500);
    ok((await g.locator("section[aria-label=Summary]").innerText()).includes("2.50"), "classes, grades and settings persist after reload");
    await g.goto(URL);
    await settle(g, 1500);
    await g.getByRole("heading", { name: "At a glance" }).scrollIntoViewIfNeeded();
    await g.waitForTimeout(1200);
    ok((await g.getByRole("button", { name: /Current GPA/ }).innerText()).includes("2.50"), "Home shows the real GPA");
    await ctx.close();
  }

  console.log("\nSchedule (modified block) and assignments — clock: Wed 25 Nov 2026, 8:25 AM");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const p = await ctx.newPage();
    watch(p, "schedule");
    await p.clock.setSystemTime(new Date(2026, 10, 25, 8, 25));
    await p.goto(`${URL}#/schedule`);
    await settle(p);
    await p.getByRole("button", { name: /Modified block/ }).click();
    await settle(p, 500);
    ok(await p.getByText(/Check: today \(Wednesday\) is/).isVisible(), "modified-block setup asks to confirm which day today is");
    const addBlock = async (dayType, name, start, end) => {
      await p.getByRole("region", { name: dayType }).getByRole("button", { name: "Add class" }).click();
      const d = p.getByRole("dialog");
      await d.getByRole("textbox", { name: "Name" }).fill(name);
      await d.getByLabel("Starts").fill(start);
      await d.getByLabel("Ends").fill(end);
      await d.getByRole("button", { name: "Add class" }).click();
      await d.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    };
    await addBlock("All classes", "Biology", "08:00", "08:45");
    await addBlock("A day", "Biology", "08:00", "09:30");
    await addBlock("A day", "English", "09:40", "11:10");
    await addBlock("B day", "Chemistry", "08:00", "09:30");
    await p.getByRole("region", { name: "A day" }).getByRole("button", { name: "Add class" }).click();
    let d = p.getByRole("dialog");
    await d.getByRole("textbox", { name: "Name" }).fill("Assembly");
    await d.getByLabel("Starts").fill("09:00");
    await d.getByLabel("Ends").fill("10:00");
    ok(await d.getByText(/Overlaps with Biology/).isVisible(), "warns when class times overlap");
    await p.keyboard.press("Escape");
    await d.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    ok(await p.getByText(/Check: today \(Wednesday\) is A day/).isVisible(), "today starts as an A day");
    const vs = await axe(p);
    ok(vs.length === 0, `schedule setup passes axe${vs.length ? ": " + vs.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (vs.length) for (const x of vs) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);

    await p.getByRole("radio", { name: "Month" }).click();
    await settle(p, 400);
    await p.getByRole("gridcell", { name: /Thursday, November 26/ }).click();
    d = p.getByRole("dialog");
    await d.getByRole("radio", { name: /No school/ }).click();
    await d.getByRole("textbox", { name: /Note/ }).fill("Thanksgiving");
    await d.getByRole("button", { name: "Save" }).click();
    await d.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    ok(await p.getByRole("gridcell", { name: "Thursday, November 26: Thanksgiving" }).isVisible(), "a day can be marked no school");
    ok(await p.getByRole("gridcell", { name: "Friday, November 27: B day" }).isVisible(), "rotation skips the day off (Fri is B)");
    ok(await p.getByRole("gridcell", { name: "Monday, November 30: All classes" }).isVisible(), "Monday is all classes");
    ok(await p.getByRole("gridcell", { name: "Tuesday, December 1: A day" }).isVisible(), "rotation continues across the weekend (Tue is A)");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/phone-schedule-month.png` });

    await p.getByRole("radio", { name: "Today" }).click();
    await settle(p, 400);
    ok(await p.getByText("Happening now").isVisible() && (await p.locator("li[aria-current=time]").innerText()).includes("Biology"), "Today: Biology happening now on an A day");
    ok(await p.getByText(/Next: English at 9:40/).isVisible(), "Today: next class English");
    const vt = await axe(p);
    ok(vt.length === 0, `schedule Today passes axe${vt.length ? ": " + vt.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/phone-schedule-today.png`, fullPage: true });
    await p.getByRole("radio", { name: "Week" }).click();
    await settle(p, 400);
    ok((await p.locator("main").innerText()).includes("Thanksgiving"), "Week view shows the day off");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/phone-schedule-week.png`, fullPage: true });

    // Assignments
    await p.goto(`${URL}#/assignments`);
    await settle(p);
    const addAssignment = async (title, date, time, extra) => {
      await p.getByRole("button", { name: /Add (an )?assignment/ }).first().click();
      const f = p.getByRole("dialog");
      await f.getByRole("textbox", { name: "Assignment" }).fill(title);
      if (date) await f.getByLabel("Due date").fill(date);
      if (time) await f.getByLabel("Time (optional)").fill(time);
      if (extra) await extra(f);
      await f.getByRole("button", { name: "Add assignment" }).click();
      await f.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    };
    await addAssignment("Lab report", "2026-11-26", "23:59", async (f) => {
      await f.getByRole("radio", { name: "High" }).click();
      await f.getByRole("combobox", { name: "Reminder" }).selectOption({ label: "1 day before" });
    });
    await addAssignment("Read chapter 5", "", "");
    await addAssignment("Essay draft", "2026-11-24", "");
    const main = p.locator("main");
    ok(await main.getByRole("heading", { name: /^Overdue/ }).isVisible(), "overdue group");
    ok(await main.getByRole("heading", { name: /^Due tomorrow/ }).isVisible(), "due-tomorrow group");
    ok(await main.getByRole("heading", { name: /^No due date/ }).isVisible(), "no-due-date group");
    ok((await main.innerText()).includes("High"), "high priority shown");
    await p.getByRole("checkbox", { name: "Mark Read chapter 5 done" }).click();
    await settle(p, 600);
    ok(await p.getByText("Marked done").isVisible(), "checking off confirms with undo");
    ok(await p.getByRole("button", { name: /^Done/ }).isVisible(), "done items move to Done");
    const va = await axe(p);
    ok(va.length === 0, `Assignments passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (va.length) for (const x of va) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/phone-assignments.png`, fullPage: true });

    // Home uses the real schedule and assignments
    await p.goto(URL);
    await settle(p, 1000);
    const home = await p.locator("main").innerText();
    ok(home.includes("A day · 2 classes"), "Home: today's schedule shows the day type");
    ok(/It's an A day: you have 2 classes today/.test(home), "briefing names the day type");
    ok(home.includes("Essay draft"), "Home: overdue assignment in Important");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/phone-home-schedule.png`, fullPage: true });

    // In-app reminder: Lab report (due Thu 11:59 PM) reminds 1 day before = Wed 11:59 PM.
    await p.clock.setSystemTime(new Date(2026, 10, 25, 23, 59, 20));
    await p.waitForTimeout(35_000);
    // 11:59 PM is inside the default quiet hours (10 PM–7 AM): it goes quietly to the notification list.
    ok(!(await p.getByText("Due tomorrow: Lab report").first().isVisible().catch(() => false)), "quiet hours: no pop-up at 11:59 PM");
    await p.goto(`${URL}#/notifications`);
    await p.getByRole("heading", { name: "Notifications", level: 1 }).waitFor({ timeout: 8000 });
    await settle(p, 500);
    const nl = await p.locator("main").innerText();
    ok(nl.includes("Due tomorrow: Lab report") && nl.includes("delivered quietly"), "assignment reminder lands in the notification list, delivered quietly");
    await ctx.close();
  }

  console.log("\nEmail (no cloud): paste, quick summary, add deadline to assignments");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const m = await ctx.newPage();
    watch(m, "email");
    await m.goto(`${URL}#/email`);
    await settle(m);
    ok(await m.getByText("Get your email recap").isVisible() && (await m.getByRole("button", { name: "Set up cloud sync to connect Gmail" }).isVisible()), "explains Gmail needs cloud sync, offers paste");
    await m.getByRole("button", { name: "Paste an email" }).click();
    const d = m.getByRole("dialog");
    await d.getByRole("button", { name: "Summarize" }).click();
    ok(await d.getByText("Paste the email's text first.").isVisible(), "paste needs text");
    await d.getByLabel("From (optional)").fill("Ms. Rivera <rivera@district.org>");
    await d.getByLabel("Subject (optional)").fill("Field trip form");
    await d.getByLabel("Email text").fill("Hi class,\nPlease return the signed permission form by Friday. Let me know if you have questions.\nThanks");
    await d.getByRole("button", { name: "Summarize" }).click();
    await m.waitForTimeout(400);
    const res = await d.innerText();
    ok(res.includes("Quick summary (built-in)") && res.includes("Please return the signed permission form by Friday."), "quick summary works on the device, clearly labeled");
    ok(res.includes("Needs a reply") && res.includes("School") && /Deadline \w+, \w+ \d+/.test(res), "finds the deadline, reply request and school email");
    const va = await axe(m);
    ok(va.length === 0, `paste sheet passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    await d.getByRole("button", { name: "Save to Email" }).click();
    await settle(m, 500);
    await m.getByRole("button", { name: /Ms\. Rivera/ }).first().click();
    await m.getByRole("dialog").getByRole("button", { name: "Add to Assignments" }).click();
    await m.waitForTimeout(400);
    ok(await m.getByText("Added to Assignments").isVisible(), "an email deadline becomes an assignment");
    await m.keyboard.press("Escape");
    const ve = await axe(m);
    ok(ve.length === 0, `Email page passes axe${ve.length ? ": " + ve.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (ve.length) for (const x of ve) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/phone-email.png`, fullPage: true });
    await m.goto(`${URL}#/assignments`);
    await settle(m, 500);
    ok((await m.locator("main").innerText()).includes("Field trip form"), "assignment created from the email");
    await m.goto(URL);
    await settle(m, 800);
    ok((await m.getByRole("region", { name: "Important" }).innerText()).includes("Field trip form"), "Home: important email in Important");
    await ctx.close();
  }

  console.log("\nHealth (no cloud): manual entry, charts, settings");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const m = await ctx.newPage();
    watch(m, "health");
    await m.goto(`${URL}#/health`);
    await settle(m);
    ok(await m.getByText("Bring in your activity").isVisible() && (await m.getByRole("button", { name: "Set up cloud sync to connect Apple Health" }).isVisible()), "explains the Shortcut needs cloud sync, offers manual entry");
    await m.getByRole("button", { name: "Enter by hand" }).click();
    const d = m.getByRole("dialog");
    await d.getByRole("button", { name: "Save" }).click();
    ok(await d.getByText("Enter at least one number.").isVisible(), "empty entry is refused");
    await d.getByLabel("Steps").fill("250000");
    await d.getByRole("button", { name: "Save" }).click();
    ok(await d.getByText("Steps doesn't look right. Check the number.").isVisible(), "impossible values are refused");
    await d.getByLabel("Steps").fill("6,400");
    await d.getByLabel("Distance (mi)").fill("2.5");
    await d.getByLabel("Exercise (min)").fill("25");
    const va = await axe(m);
    ok(va.length === 0, `entry sheet passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    await d.getByRole("button", { name: "Save" }).click();
    await settle(m, 600);
    const main = await m.locator("main").innerText();
    ok(main.includes("6,400") && main.includes("Entered by hand") && main.includes("2.5 mi") && main.includes("25 min"), "typed numbers show on the dashboard, labeled as typed");
    ok(main.includes("Last 7 days") && (await m.locator("figure[role=img]").count()) >= 1, "weekly chart renders");
    await m.getByRole("radio", { name: "Month" }).click();
    await m.getByRole("button", { name: "Exercise" }).click();
    await settle(m, 400);
    ok((await m.locator("main").innerText()).includes("Last 30 days") && (await m.locator("main").innerText()).includes("Exercise: 25 min total"), "month view and metric switch");
    ok(!(await m.locator("main").innerText()).includes("Weight"), "weight is hidden unless turned on");
    await m.getByRole("button", { name: "Health settings" }).click();
    await m.getByRole("dialog").getByRole("switch", { name: "Show weight" }).click();
    await m.keyboard.press("Escape");
    await settle(m, 300);
    ok((await m.locator("main").innerText()).includes("No weight entries yet"), "weight appears only after opting in");
    const ve = await axe(m);
    ok(ve.length === 0, `Health page passes axe${ve.length ? ": " + ve.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (ve.length) for (const x of ve) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/phone-health.png`, fullPage: true });
    await m.goto(URL);
    await settle(m, 800);
    ok((await m.locator("main").innerText()).includes("6,400"), "Home: steps today from typed entry");
    await ctx.close();
  }

  console.log("\nCalendar (no cloud): events, repeats, reminders, .ics import");
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const m = await ctx.newPage();
    watch(m, "calendar");
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const today = new Date();
    await m.goto(`${URL}#/calendar`);
    await settle(m);
    ok((await m.getByRole("grid", { name: "Month" }).count()) === 1, "month grid shows");
    await m.getByRole("button", { name: "Add", exact: true }).first().click();
    const d = m.getByRole("dialog");
    await d.getByRole("button", { name: "Save" }).click();
    ok(await d.getByText("Give the event a name.").isVisible(), "event needs a name");
    await d.getByLabel("Name").fill("Soccer practice");
    await d.getByLabel("Date").fill(iso(today));
    await d.getByLabel("Starts").fill("08:15");
    await d.getByLabel("Ends").fill("09:30");
    await d.getByLabel("Repeat").selectOption("weekly");
    await d.getByLabel("Reminder").selectOption("60");
    const va = await axe(m);
    ok(va.length === 0, `event editor passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    await d.getByRole("button", { name: "Save" }).click();
    await settle(m, 400);
    ok((await m.locator("main").innerText()).includes("Soccer practice"), "new event shows on its day");
    await m.getByRole("radio", { name: "Day" }).click();
    await settle(m, 200);
    ok((await m.locator("main").innerText()).includes("Soccer practice"), "Day view includes morning events");
    await m.getByRole("radio", { name: "Month" }).click();
    await m.getByRole("button", { name: "Next month" }).click();
    await settle(m, 200);
    ok((await m.getByRole("region", { name: /^Today/ }).or(m.locator("section", { hasText: "Today ·" })).first().innerText()).includes("Soccer practice"), "selected day's list still works after paging to another month");
    await m.getByRole("button", { name: "Today", exact: true }).click();
    await m.getByRole("radio", { name: "Week" }).click();
    await m.getByRole("button", { name: "Next week" }).click();
    await settle(m, 300);
    ok((await m.locator("main").innerText()).includes("Soccer practice"), "weekly event repeats next week");
    // Import a calendar file (dates relative to today).
    const ymd = (n) => iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n)).replace(/-/g, "");
    const ics = ["BEGIN:VCALENDAR", "X-WR-CALNAME:School Events", "BEGIN:VEVENT", "UID:g1", "SUMMARY:Basketball game", `DTSTART:${ymd(2)}T190000`, `DTEND:${ymd(2)}T210000`, "LOCATION:Main Gym", "END:VEVENT", "BEGIN:VEVENT", "UID:b1", "SUMMARY:Winter Break", `DTSTART;VALUE=DATE:${ymd(3)}`, `DTEND;VALUE=DATE:${ymd(6)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    await m.getByRole("button", { name: "Calendar settings" }).click();
    await m.getByRole("dialog").getByRole("button", { name: "Import a .ics file" }).click();
    await m.locator('input[type="file"]').setInputFiles({ name: "school.ics", mimeType: "text/calendar", buffer: Buffer.from(ics) });
    await settle(m, 300);
    ok((await m.getByRole("dialog").innerText()).includes("2 events found"), "calendar file is read and previewed");
    await m.getByRole("button", { name: "Import 2 events" }).click();
    await settle(m, 400);
    await m.getByRole("radio", { name: "Week" }).click();
    await m.getByRole("button", { name: "Today", exact: true }).click();
    await settle(m, 300);
    const wk = await m.locator("main").innerText();
    ok(wk.includes("Basketball game") || (await m.getByRole("button", { name: "Next week" }).click().then(async () => (await m.locator("main").innerText()).includes("Basketball game"))), "imported events show on the calendar");
    await m.getByRole("radio", { name: "Month" }).click();
    await settle(m, 300);
    const vm = await axe(m);
    ok(vm.length === 0, `Calendar passes axe${vm.length ? ": " + vm.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (vm.length) for (const x of vm) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/desktop-calendar.png`, fullPage: true });
    await ctx.close();
  }

  console.log("\nProductivity (no cloud): tasks, habits, goals");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const m = await ctx.newPage();
    watch(m, "productivity");
    await m.goto(`${URL}#/productivity`);
    await settle(m);
    await m.getByLabel("New task").fill("Buy poster board");
    await m.getByRole("button", { name: "Add", exact: true }).click();
    await m.getByLabel("New task").fill("Call coach");
    await m.getByRole("button", { name: "Add", exact: true }).click();
    await settle(m, 300);
    ok((await m.locator("main").innerText()).includes("Today: 0 of 2 done."), "tasks due today are counted");
    await m.getByRole("checkbox", { name: "Mark done: Buy poster board" }).click();
    await settle(m, 300);
    ok((await m.locator("main").innerText()).includes("Today: 1 of 2 done."), "checking a task off counts it");
    ok((await m.locator("figure[role=img]").count()) >= 1, "tasks-per-week chart renders");
    await m.getByRole("radio", { name: "Habits" }).click();
    await m.getByRole("button", { name: "New habit" }).click();
    await m.getByRole("dialog").getByLabel("Habit").fill("Read 20 minutes");
    await m.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await settle(m, 300);
    await m.getByRole("button", { name: "Mark done" }).click();
    await settle(m, 400);
    const hb = await m.locator("main").innerText();
    ok(hb.includes("Done today") && /1\s*day streak/.test(hb), "habit check-in starts a streak");
    await m.getByRole("radio", { name: "Goals" }).click();
    await m.getByRole("button", { name: "New goal" }).click();
    const g = m.getByRole("dialog");
    await g.getByLabel("Goal").fill("Read 12 books");
    await g.getByLabel("Target").fill("12");
    await g.getByLabel("Unit (optional)").fill("books");
    await g.getByRole("button", { name: "Save" }).click();
    await settle(m, 300);
    await m.getByRole("button", { name: "Add progress" }).click();
    await m.getByRole("dialog").getByLabel("Amount (books)").fill("3");
    await m.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
    await settle(m, 400);
    ok((await m.locator("main").innerText()).includes("3 of 12 books"), "goal progress adds up");
    const vp = await axe(m);
    ok(vp.length === 0, `Productivity passes axe${vp.length ? ": " + vp.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (vp.length) for (const x of vp) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/phone-productivity.png`, fullPage: true });
    await m.goto(URL);
    await settle(m, 800);
    const home = await m.locator("main").innerText();
    ok(/Tasks done\s*1\s[\s\S]{0,6}of 2/.test(home), "Home: tasks done today (1 of 2)");
    ok(home.includes("Call coach"), "Home: open tasks in the briefing");
    await ctx.close();
  }

  console.log("\nNotifications & briefing (no cloud): reminders, center, settings, weekly recap");
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const m = await ctx.newPage();
    watch(m, "notify");
    await m.clock.setSystemTime(new Date(2026, 11, 1, 14, 0)); // Tue 1 Dec, 2 PM (outside quiet hours)
    await m.goto(`${URL}#/calendar`);
    await settle(m);
    await m.getByRole("button", { name: "Add", exact: true }).first().click();
    const d = m.getByRole("dialog");
    await d.getByLabel("Name").fill("Study group");
    await d.getByLabel("Date").fill("2026-12-01");
    await d.getByLabel("Starts").fill("14:20");
    await d.getByLabel("Ends").fill("15:00");
    await d.getByLabel("Reminder").selectOption("15");
    await d.getByRole("button", { name: "Save" }).click();
    await settle(m, 300);
    await m.clock.setSystemTime(new Date(2026, 11, 1, 14, 5, 10));
    await m.waitForTimeout(32_000);
    ok(await m.getByText("Starts today at 2:20 PM").first().isVisible(), "event reminder pops up at its time while the app is open");
    ok((await m.getByRole("link", { name: /Notifications\s*, 1 unread/ }).count()) >= 1, "unread count shows on the bell");
    await m.goto(`${URL}#/notifications`);
    // This walkthrough moves the test browser's clock by hand, which freezes fade-in animations
    // in the test browser only; reloading shows the screen in its final state.
    await m.reload();
    await m.getByRole("heading", { name: "Notifications", level: 1 }).waitFor({ timeout: 8000 });
    await settle(m, 400);
    ok((await m.locator("main").innerText()).includes("Study group"), "notification list shows it");
    const vn = await axe(m);
    ok(vn.length === 0, `Notifications page passes axe${vn.length ? ": " + vn.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (vn.length) for (const x of vn) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.html.slice(0, 200)}`);
    await m.getByRole("button", { name: "Mark all read" }).click();
    ok((await m.getByRole("link", { name: "Notifications", exact: true }).count()) >= 1, "mark all read clears the count");
    await m.goto(`${URL}#/settings#notifications`);
    await m.reload();
    await m.locator("#notifications").waitFor({ timeout: 8000 });
    await settle(m, 300);
    const st = await m.locator("#notifications").innerText();
    ok(st.includes("Phone notifications need cloud sync."), "settings explain phone notifications need cloud sync");
    await m.getByRole("switch", { name: "Quiet hours", exact: true }).click();
    ok((await m.getByLabel("From").isDisabled()) && (await m.getByRole("switch", { name: "Quiet hours", exact: true }).getAttribute("aria-checked")) === "false", "quiet hours can be turned off");
    const vs = await axe(m);
    ok(vs.length === 0, `Notification settings pass axe${vs.length ? ": " + vs.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (vs.length) for (const x of vs) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    await m.goto(`${URL}#/briefing?view=week`);
    await m.reload();
    await m.getByRole("heading", { name: "Briefing", level: 1 }).waitFor({ timeout: 8000 });
    await settle(m, 300);
    const wk = await m.locator("main").innerText();
    ok(wk.includes("Weekly recap") && wk.includes("Unavailable data") && wk.includes("Grades"), "weekly recap lists what isn't set up instead of inventing numbers");
    await m.getByRole("radio", { name: "Today" }).click();
    await settle(m, 300);
    ok((await m.locator("main").innerText()).includes("Daily briefing"), "full daily briefing page");
    const vb = await axe(m);
    ok(vb.length === 0, `Briefing page passes axe${vb.length ? ": " + vb.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/desktop-briefing.png`, fullPage: true });
    await ctx.close();
  }

  console.log("\nAI (no cloud): explains what it needs; access settings");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const m = await ctx.newPage();
    watch(m, "ai");
    await m.goto(`${URL}#/ai`);
    await settle(m);
    ok(await m.getByText("Set up Life Tracker AI").isVisible() && (await m.getByRole("button", { name: "Set up cloud sync to use the AI" }).isVisible()), "explains the AI needs cloud sync and sign-in");
    await m.getByRole("button", { name: "AI access" }).click();
    const d = m.getByRole("dialog");
    ok((await d.getByRole("switch", { name: "Health & activity" }).getAttribute("aria-checked")) === "false" && (await d.getByRole("switch", { name: "Grades & GPA" }).getAttribute("aria-checked")) === "true", "AI access: health off by default, others on");
    await d.getByRole("switch", { name: "Health & activity" }).click();
    ok((await d.getByRole("switch", { name: "Health & activity" }).getAttribute("aria-checked")) === "true", "AI access: switches work");
    const va = await axe(m);
    ok(va.length === 0, `AI access sheet passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    await ctx.close();
  }

  console.log("\nNews (no cloud): city, weather, alerts");
  {
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    const wcalls = await mockWeather(ctx);
    const m = await ctx.newPage();
    watch(m, "news");
    await m.goto(`${URL}#/news`);
    await settle(m);
    ok(await m.getByText("Choose your city").first().isVisible() && (await m.getByRole("button", { name: "Set up cloud sync to see headlines" }).isVisible()), "asks for a city; explains headlines need cloud sync");
    await m.getByRole("textbox", { name: "City" }).fill("Grand Junction");
    await m.getByRole("button", { name: "Search" }).click();
    await settle(m, 400);
    await m.getByRole("button", { name: "Grand Junction, Colorado" }).click();
    await settle(m, 1200);
    const main = await m.locator("main").innerText();
    ok(main.includes("Grand Junction, Colorado") && main.includes("39°") && main.includes("Partly cloudy") && main.includes("Feels like 33°"), "weather for the chosen city in °F");
    ok(main.includes("Winter Storm Warning") && main.includes("National Weather Service"), "official weather alert shown with its source");
    ok(wcalls.some((u) => u.includes("api.weather.gov/alerts/active?point=39.0639,-108.5506")), "alerts are looked up for the city's location");
    await m.getByRole("button", { name: "Details" }).click();
    ok(await m.getByText("Travel could be very difficult.").isVisible(), "alert details and instructions");
    const va = await axe(m);
    ok(va.length === 0, `News (weather) passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    if (va.length) for (const x of va) for (const n of x.nodes.slice(0, 3)) console.log(`      ${x.id}: ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim()}`);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/phone-news.png`, fullPage: true });
    await m.getByRole("button", { name: "News settings" }).click();
    await m.getByRole("dialog").getByRole("radio", { name: "°C" }).click();
    await m.keyboard.press("Escape");
    await settle(m, 1000);
    ok(wcalls.some((u) => u.includes("temperature_unit=celsius")), "switching to °C reloads the forecast in Celsius");
    await m.goto(URL);
    await settle(m, 1200);
    const home = await m.locator("main").innerText();
    ok(home.includes("Winter Storm Warning") && home.includes("Weather warning"), "Home: weather warning at the top of Important");
    ok(/Grand Junction: \d+°/.test(home), "Home: briefing starts with the weather");
    await ctx.close();
  }

  console.log("\nSecurity policy, errors and unknown pages");
  {
    // Serve the app with the production Content-Security-Policy (public/_headers) and record any violation.
    const csp = readFileSync(new globalThis.URL("../public/_headers", import.meta.url), "utf8").match(/Content-Security-Policy: (.+)/)[1];
    const ctx = await browser.newContext({ ...devices["iPhone 15"] });
    await ctx.route(`${URL}`, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": csp } });
    });
    await ctx.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const m = await ctx.newPage();
    await m.goto(URL);
    await settle(m, 800);
    ok((await m.evaluate(() => document.documentElement.outerHTML.length)) > 0 && (await m.getByRole("region", { name: "Greeting" }).isVisible()), "app runs under the production security policy");
    for (const r of ROUTES) {
      await m.goto(`${URL}#/${r}`);
      await settle(m, 350);
    }
    const v = await m.evaluate(() => window.__cspViolations);
    ok(v.length === 0, `no security-policy violations on any screen${v.length ? ": " + [...new Set(v)].join(", ") : ""}`);
    await m.goto(`${URL}#/no-such-page`);
    await settle(m, 300);
    const nf = await m.getByRole("heading", { name: "Page not found" }).waitFor({ timeout: 6000 }).then(() => true, () => false);
    ok(nf, "unknown address shows Page not found");
    await ctx.close();

    // A screen whose file can't be loaded (e.g. an old copy open after an update) shows a helpful message.
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await c2.route(/\/assets\/NotificationsPage-[^/]+\.js$/, (route) => route.abort());
    const e = await c2.newPage();
    await e.goto(`${URL}#/notifications`);
    await settle(e, 800);
    ok(await e.getByText("Life Tracker was updated").isVisible(), "a screen that fails to load shows 'Life Tracker was updated' with Reload");
    ok(await e.getByRole("navigation", { name: "Sections" }).isVisible(), "navigation still works when one screen fails");
    const va = await axe(e);
    ok(va.length === 0, `error screen passes axe${va.length ? ": " + va.map((x) => `${x.id} (${x.nodes.length})`).join(", ") : ""}`);
    await c2.close();
  }

  console.log("\nAccount (cloud sync not configured)");
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const a = await ctx.newPage();
    watch(a, "account");
    await a.goto(`${URL}#/settings`);
    await settle(a);
    const sc = a.getByRole("region", { name: "School connections" });
    ok((await sc.innerText()).includes("Needs sign-in"), "school connections explain they need sign-in");
    await sc.getByRole("button", { name: /StudentVUE/ }).click();
    await settle(a, 300);
    ok(a.url().endsWith("#/academics/import"), "StudentVUE/PowerSchool/Infinite Campus point to Import");
    await a.goto(`${URL}#/settings`);
    await settle(a);
    await a.fill("#name", "Remy");
    await a.getByRole("button", { name: "Save", exact: true }).click();
    await a.getByRole("button", { name: /Cloud sync not set up yet/ }).click();
    await settle(a, 300);
    ok(a.url().endsWith("#/account"), "Settings → Account");
    ok(await a.getByText("Cloud sync isn't set up yet").waitFor({ timeout: 4000 }).then(() => true, () => false), "explains cloud sync is waiting for setup");
    const [dl] = await Promise.all([a.waitForEvent("download"), a.getByRole("button", { name: "Export my data" }).click()]);
    const json = JSON.parse(readFileSync(await dl.path(), "utf8"));
    ok(json.app === "Life Tracker" && json.preferences.name === "Remy", "export downloads a JSON copy of your data");
    await a.getByRole("button", { name: "Clear data on this device" }).click();
    await a.waitForTimeout(400);
    const del = a.getByRole("dialog");
    ok(await del.getByRole("button", { name: "Clear data" }).isDisabled(), "delete stays disabled until DELETE is typed");
    await del.getByLabel('Type "DELETE" to confirm').fill("DELETE");
    await del.getByRole("button", { name: "Clear data" }).click();
    await a.waitForURL(/#\/$/, { timeout: 4000 }).catch(() => {});
    await settle(a, 500);
    ok(!(await a.locator("h1").first().innerText()).includes("Remy"), "device data cleared");
    await ctx.close();
  }

  console.log("\nCloud sync against a simulated Supabase API");
  await cloudChecks();

  console.log("\nOffline");
  const octx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const o = await octx.newPage();
  watch(o, "offline");
  await o.goto(URL);
  await o.evaluate(() => navigator.serviceWorker.ready);
  await o.reload(); // now controlled by the service worker
  await settle(o, 500);
  ok(await o.evaluate(() => !!navigator.serviceWorker.controller), "service worker controls the page");
  await octx.setOffline(true);
  await o.reload();
  await settle(o, 500);
  ok((await o.locator("h1").first().innerText()).length > 0, "app opens with no network");
  await o.goto(`${URL}#/settings`);
  await settle(o, 300);
  ok((await o.locator("h1").first().innerText()) === "Settings", "navigation works offline");
  await octx.close();

  // Expected: the simulated server rejecting the deliberately wrong sign-in code.
  const real = errors.filter((e) => !(e.startsWith("cloud:") && /status of 403/.test(e)));
  console.log("");
  ok(real.length === 0, `no console errors${real.length ? ":\n    " + real.join("\n    ") : ""}`);
} finally {
  await browser.close();
  stop();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
