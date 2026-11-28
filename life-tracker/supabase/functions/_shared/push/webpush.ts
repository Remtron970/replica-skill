/**
 * Web Push with no third-party code: message encryption (RFC 8291, aes128gcm)
 * and VAPID sender identity (RFC 8292), using Web Crypto. Works in Deno and Node.
 */

type Bytes = Uint8Array<ArrayBuffer>;

export const b64url = {
  encode(bytes: Bytes): string {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  decode(s: string): Bytes {
    const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  },
};

const enc = new TextEncoder();
const concat = (...parts: Bytes[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** A P-256 key from its raw public point (65 bytes) and, optionally, private scalar d (32 bytes). */
function jwk(publicRaw: Bytes, d?: Bytes): JsonWebKey {
  return { kty: "EC", crv: "P-256", x: b64url.encode(publicRaw.slice(1, 33)), y: b64url.encode(publicRaw.slice(33, 65)), ...(d ? { d: b64url.encode(d) } : {}), ext: true };
}

export interface Subscription {
  endpoint: string;
  /** Browser's public key (base64url, 65-byte uncompressed point). */
  p256dh: string;
  /** Browser's auth secret (base64url, 16 bytes). */
  auth: string;
}

/** Encrypts a payload for one subscription. `fixed` is only for tests (RFC 8291 example). */
export async function encrypt(plaintext: Bytes, sub: Pick<Subscription, "p256dh" | "auth">, fixed?: { salt: Bytes; serverPublic: Bytes; serverPrivate: Bytes }): Promise<Bytes> {
  const uaPublic = b64url.decode(sub.p256dh);
  const authSecret = b64url.decode(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("Bad subscription keys");
  let asPublic: Bytes;
  let asPrivate: CryptoKey;
  if (fixed) {
    asPublic = fixed.serverPublic;
    asPrivate = await crypto.subtle.importKey("jwk", jwk(fixed.serverPublic, fixed.serverPrivate), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  } else {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    asPrivate = pair.privateKey;
  }
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // One record: the payload followed by the 0x02 "last record" delimiter.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  new DataView(header.buffer).setUint32(16, 4096);
  header.set(salt, 0);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

export interface Vapid {
  /** base64url raw public key (65 bytes) — the same key the app subscribes with. */
  publicKey: string;
  /** base64url private scalar d (32 bytes). */
  privateKey: string;
  /** "mailto:you@example.com" or an https URL, so push services can reach the sender. */
  subject: string;
}

/** The VAPID Authorization header for a push endpoint. */
export async function vapidHeader(endpoint: string, v: Vapid, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", jwk(b64url.decode(v.publicKey), b64url.decode(v.privateKey)), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url.encode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url.encode(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64url.encode(sig)}, k=${v.publicKey}`;
}

export interface PushMessage {
  title: string;
  body: string;
  /** In-app route, e.g. "/assignments". */
  url: string;
  key: string;
}

export interface SendResult {
  status: number;
  /** The subscription no longer exists and should be deleted. */
  gone: boolean;
  ok: boolean;
}

/** Sends one notification. Only https endpoints are allowed. */
export async function sendPush(sub: Subscription, msg: PushMessage, v: Vapid, f: typeof fetch, opts: { ttlSeconds?: number; urgency?: "low" | "normal" | "high" } = {}): Promise<SendResult> {
  const url = new URL(sub.endpoint);
  if (url.protocol !== "https:") return { status: 0, gone: true, ok: false };
  const body = await encrypt(enc.encode(JSON.stringify(msg)), sub);
  const res = await f(sub.endpoint, {
    method: "POST",
    headers: { Authorization: await vapidHeader(sub.endpoint, v), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(opts.ttlSeconds ?? 3600), Urgency: opts.urgency ?? "normal" },
    body,
  });
  return { status: res.status, gone: res.status === 404 || res.status === 410, ok: res.status >= 200 && res.status < 300 };
}
