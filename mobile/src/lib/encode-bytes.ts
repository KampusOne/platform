// Hermes doesn't expose the browser's btoa on every supported Android build.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function encodeBase64(bytes: Uint8Array) {
  const chunks: string[] = [];
  let part = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    part += alphabet[a >>> 2]! + alphabet[((a & 3) << 4) | ((b ?? 0) >>> 4)]!;
    part += b === undefined ? "=" : alphabet[((b & 15) << 2) | ((c ?? 0) >>> 6)]!;
    part += c === undefined ? "=" : alphabet[c & 63]!;
    if (part.length === 8192) { chunks.push(part); part = ""; }
  }
  return chunks.join("") + part;
}
