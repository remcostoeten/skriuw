const CHUNK = 0x8000;

/**
 * @name encodeBase64
 * @description Standard base64 of raw bytes, built in chunks so large files do
 * not overflow the argument list of `String.fromCharCode`.
 *
 * @example
 * encodeBase64(new Uint8Array([104, 105])); // "aGk="
 */
export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return btoa(binary);
}
