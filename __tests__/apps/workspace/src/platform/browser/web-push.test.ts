import { describe, expect, it } from "vitest";
import { encryptPushPayload, fromBase64Url, toBase64Url } from "@/platform/browser/web-push";

const RFC_8291 = {
  plaintext: "When I grow up, I want to be a watermelon",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  senderPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  receiverPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

async function senderKeys(): Promise<CryptoKeyPair> {
  const point = fromBase64Url(RFC_8291.senderPublic);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: toBase64Url(point.subarray(1, 33)),
    y: toBase64Url(point.subarray(33, 65)),
  };
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    { ...jwk, d: RFC_8291.senderPrivate },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const publicKey = await crypto.subtle.importKey(
    "raw",
    point,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
  return { privateKey, publicKey };
}

describe("encryptPushPayload", () => {
  it("matches the worked example of RFC 8291", async () => {
    const body = await encryptPushPayload(
      RFC_8291.plaintext,
      { p256dh: RFC_8291.receiverPublic, auth: RFC_8291.authSecret },
      { senderKeys: await senderKeys(), salt: fromBase64Url(RFC_8291.salt) },
    );
    expect(body).toBe(RFC_8291.body);
  });

  it("uses a fresh key and salt for every message", async () => {
    const keys = { p256dh: RFC_8291.receiverPublic, auth: RFC_8291.authSecret };
    const first = await encryptPushPayload("same", keys);
    const second = await encryptPushPayload("same", keys);
    expect(first).not.toBe(second);
    expect(fromBase64Url(first).subarray(16, 21)).toEqual(new Uint8Array([0, 0, 16, 0, 65]));
  });
});
