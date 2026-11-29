// Makes the key pair for phone notifications (Web Push "VAPID" keys).
// Usage: node scripts/vapid-keys.mjs
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const b64url = (b) => Buffer.from(b).toString("base64url");
console.log(`App (.env.local / hosting settings):\n  VITE_VAPID_PUBLIC_KEY=${b64url(raw)}\n`);
console.log(`Supabase Edge Function secrets (keep the private key secret):\n  VAPID_PUBLIC_KEY=${b64url(raw)}\n  VAPID_PRIVATE_KEY=${jwk.d}\n  VAPID_SUBJECT=mailto:you@example.com   (use your own email)`);
