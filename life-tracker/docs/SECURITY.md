# Security & privacy review (Phase 12)

## How your data is protected
- **Privacy rules in the database:**
  - Every table has row-level security, so each account reads and changes only
    its own rows.
  - Signed-out visitors have no access to any table or callable function.
  - A test checks this for every table, including future ones, under Supabase's
    default "grant everything" settings (`supabase/tests/security_test.sql`).
- **Secrets stay on the server:**
  - API keys, Google client secrets, the encryption key and the push private
    key are Edge Function secrets only.
  - The built app is scanned for anything that looks like a secret on every
    build in CI (`node scripts/secrets-scan.mjs dist`).
- **School and Google tokens:**
  - Encrypted with AES-256-GCM before storage, in a table no user can read.
  - Read-only scopes: `classroom.*.readonly`, `gmail.readonly`,
    `calendar.readonly`. Life Tracker can never send, delete or change email or
    events.
- **Sign-in:** emailed one-time codes, with no passwords stored. The Google
  connection's "state" is HMAC-signed, expires in 10 minutes and names the
  user and service.
- **Shortcut and phone-notification keys:**
  - Health ingest keys are stored only as SHA-256 hashes and can only *add*
    health numbers.
  - Push device keys are registered only through a server function and can't
    be read back.
  - The scheduler's secret is compared in constant time.
- **AI:**
  - Sign-in is required and there's a daily request cap per user.
  - Tools are read-only and run on the device, limited to the sections you
    allow (health is off by default).
  - Email and news text is treated as untrusted data, never instructions.
  - Conversations are stored on the device only.
- **In the browser:**
  - A strict Content-Security-Policy: own scripts only, no inline scripts, and
    connections only to Supabase, Open-Meteo and weather.gov.
  - Also: no framing, `nosniff`, HTTPS-only (HSTS), and camera, microphone and
    location turned off.
  - All outside links are https-only and open with `noopener`.
  - No raw HTML from data is ever rendered. The AI answer formatter builds text
    and https links only.
- **Health:** private to the account, weight off by default, shown neutrally.

## What was reviewed in Phase 12
| Area | Result |
|---|---|
| Every Edge Function: method check, sign-in or key check, input limits, error messages | OK. Errors are plain-language and don't include internals. |
| Google sign-in "state" check | **Bug fixed:** Google Calendar connections were rejected at the last step (added a test for all three Google services). |
| Scheduler secret check | Hardened to a constant-time comparison. |
| Database grants under Supabase defaults | OK: no table or function is open to signed-out visitors (trigger helpers can't be called directly). |
| Built app | No secrets found (103 files). |
| Content-Security-Policy | Every screen runs under the production policy with no violations (end-to-end test). |

## Known limits
- **Your own Supabase project:** keep the dashboard login protected with 2FA.
  Anyone with the service-role key can read everything.
- **Device-only data:** without sign-in, data lives in the browser's storage on
  that device. Anyone who can unlock the device can see it. "Clear data on this
  device" removes it.
- **Anthropic:** AI requests send the data needed to answer (see
  `SETUP_AI.md`). Anthropic's API terms apply.
- **Phone notifications:** reminder titles (e.g. "Due tomorrow: Lab report") are
  stored on the server until sent, then kept as "sent".
