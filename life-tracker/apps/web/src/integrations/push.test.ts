import { describe, expect, it } from "vitest";
import { b64url, encrypt, sendPush, vapidHeader } from "../../../../supabase/functions/_shared/push/webpush.ts";

describe("Web Push encryption (RFC 8291)", () => {
  it("reproduces the RFC 8291 Appendix A example exactly", async () => {
    const out = await encrypt(new TextEncoder().encode("When I grow up, I want to be a watermelon"), { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, {
      salt: b64url.decode("DGv6ra1nlYgDCS1FRnbzlw"),
      serverPublic: b64url.decode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
      serverPrivate: b64url.decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    });
    expect(b64url.encode(out)).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });

  it("rejects malformed subscription keys", async () => {
    await expect(encrypt(new Uint8Array([1]), { p256dh: "AAAA", auth: "AAAA" })).rejects.toThrow(/Bad subscription/);
  });
});

async function keyPair() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const j = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey: b64url.encode(raw), privateKey: j.d!, verify: pair.publicKey };
}

describe("VAPID (RFC 8292)", () => {
  it("signs a short-lived token for the push service's origin that verifies with the public key", async () => {
    const k = await keyPair();
    const h = await vapidHeader("https://web.push.apple.com/abc/def", { ...k, subject: "mailto:me@example.com" }, Date.UTC(2026, 11, 1));
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
    expect(m[4]).toBe(k.publicKey);
    expect(JSON.parse(new TextDecoder().decode(b64url.decode(m[1])))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(b64url.decode(m[2])))).toEqual({ aud: "https://web.push.apple.com", exp: Date.UTC(2026, 11, 1) / 1000 + 43200, sub: "mailto:me@example.com" });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k.verify, b64url.decode(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
});

describe("sending", () => {
  it("posts an encrypted body with the right headers; 410 means the subscription is gone", async () => {
    const k = await keyPair();
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/xyz", p256dh: b64url.encode(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey))), auth: b64url.encode(crypto.getRandomValues(new Uint8Array(16))) };
    let seen: { url: string; init: RequestInit } | null = null;
    const f = (async (url: string, init: RequestInit) => ((seen = { url, init }), new Response(null, { status: 201 }))) as unknown as typeof fetch;
    const r = await sendPush(sub, { title: "Due tomorrow: Lab report", body: "Chemistry", url: "/assignments", key: "due:a1" }, { ...k, subject: "mailto:me@example.com" }, f, { ttlSeconds: 600 });
    expect(r).toEqual({ status: 201, gone: false, ok: true });
    const h = seen!.init.headers as Record<string, string>;
    expect(h).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "600", Urgency: "normal" });
    expect(h.Authorization).toMatch(/^vapid t=.+, k=/);
    expect(new TextDecoder().decode(seen!.init.body as Uint8Array)).not.toContain("Lab report"); // encrypted
    const gone = (async () => new Response(null, { status: 410 })) as unknown as typeof fetch;
    expect((await sendPush(sub, { title: "x", body: "", url: "/", key: "k" }, { ...k, subject: "mailto:x@y.z" }, gone)).gone).toBe(true);
    expect((await sendPush({ ...sub, endpoint: "http://insecure.example/x" }, { title: "x", body: "", url: "/", key: "k" }, { ...k, subject: "mailto:x@y.z" }, gone)).ok).toBe(false);
  });
});
