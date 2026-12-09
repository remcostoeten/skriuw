const RECORD_SIZE = 4_096;
const encoder = new TextEncoder();

export type PushSubscriptionKeys = {
  p256dh: string;
  auth: string;
};

type EncryptOptions = {
  senderKeys?: CryptoKeyPair;
  salt?: Uint8Array;
};

/**
 * @name toBase64Url
 * @description Encodes bytes as unpadded base64url, the form push keys and
 * payloads travel in.
 *
 * @example
 * toBase64Url(new Uint8Array([251, 255]));
 */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * @name fromBase64Url
 * @description Decodes base64url with or without padding.
 *
 * @example
 * fromBase64Url("-_8");
 */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

/**
 * @name encryptPushPayload
 * @description Encrypts a push message for one browser subscription with the
 * aes128gcm content coding of RFC 8291, so the server that forwards it never
 * reads it. The result is the complete request body, base64url encoded.
 *
 * @example
 * const body = await encryptPushPayload('{"title":"Standup"}', subscription.toJSON().keys);
 */
export async function encryptPushPayload(
  plaintext: string,
  keys: PushSubscriptionKeys,
  options: EncryptOptions = {},
): Promise<string> {
  const receiverPublic = fromBase64Url(keys.p256dh);
  const authSecret = fromBase64Url(keys.auth);
  const sender =
    options.senderKeys ??
    ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair);
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", sender.publicKey));
  const receiverKey = await crypto.subtle.importKey(
    "raw",
    receiverPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: receiverKey }, sender.privateKey, 256),
  );

  const prkKey = await hmac(authSecret, shared);
  const keyInfo = concat(
    encoder.encode("WebPush: info\0"),
    receiverPublic,
    senderPublic,
    new Uint8Array([1]),
  );
  const ikm = await hmac(prkKey, keyInfo);
  const salt = options.salt
    ? new Uint8Array(options.salt)
    : crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const contentKey = (await hmac(prk, encoder.encode("Content-Encoding: aes128gcm\0\x01"))).slice(
    0,
    16,
  );
  const nonce = (await hmac(prk, encoder.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);

  const aesKey = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  const record = concat(encoder.encode(plaintext), new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, record),
  );

  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = senderPublic.byteLength;
  return toBase64Url(concat(header, senderPublic, ciphertext));
}
