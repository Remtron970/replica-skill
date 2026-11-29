// Fails if anything that looks like a server secret ended up in the built app.
// Usage: node scripts/secrets-scan.mjs [dir ...]   (default: dist)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const PATTERNS = [
  [/sk-ant-[A-Za-z0-9_-]{10,}/, "Anthropic API key"],
  [/service_role/, "Supabase service_role key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/GOCSPX-[A-Za-z0-9_-]{10,}/, "Google OAuth client secret"],
  [/VAPID_PRIVATE_KEY|TOKEN_ENCRYPTION_KEY|CRON_SECRET|GOOGLE_CLIENT_SECRET/, "server secret name"],
  [/"d":"[A-Za-z0-9_-]{43}"/, "private JWK"],
];
const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ["dist"];
let bad = 0;
let files = 0;
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|html|css|json|webmanifest|map|txt)$/.test(n)) {
      files++;
      const t = readFileSync(p, "utf8");
      for (const [re, what] of PATTERNS) if (re.test(t)) (bad++, console.error(`✗ ${what} in ${p}`));
    }
  }
};
dirs.forEach(walk);
console.log(bad ? `${bad} problem(s) in ${files} files` : `✓ no secrets found in ${files} built files`);
process.exit(bad ? 1 : 0);
