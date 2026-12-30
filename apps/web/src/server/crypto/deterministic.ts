import crypto from "node:crypto";

const ALGORITHM = "aes-256-cbc";
const IV_LENGTH = 16;
const VERSION = "v1";

function syntheticIv(plaintext: string, macKey: Buffer): Buffer {
  return crypto.createHmac("sha256", macKey).update(plaintext, "utf8").digest().subarray(0, IV_LENGTH);
}

/**
 * Deterministic encryption: the same plaintext always gives the same ciphertext under the same keys. That is what makes
 * equality lookups (`WHERE email = $1`), unique indexes and joins possible on an encrypted column.
 *
 * Construction (SIV-style): the IV is not random but HMAC-SHA256(macKey, plaintext) truncated to 16 bytes, and the plaintext is
 * encrypted with AES-256-CBC under a DIFFERENT key (encKey). On decrypt the IV is recomputed from the recovered plaintext and
 * compared in constant time, so a tampered or foreign ciphertext is rejected instead of decrypting to garbage - CBC alone
 * would be malleable.
 *
 * What it leaks (by design, and why it is only for the right fields): equal plaintexts are visibly equal. Never use it for
 * low-cardinality values (booleans, status, gender, state) - encrypting those adds nothing, an attacker infers them from
 * frequency. It supports exact-match search only, not substring/prefix/range/sort.
 *
 * Stored format:  v1:<iv b64>:<ciphertext b64>
 */
export function deterministicEncrypt(plaintext: string, encKey: Buffer, macKey: Buffer): string {
  const iv = syntheticIv(plaintext, macKey);
  const cipher = crypto.createCipheriv(ALGORITHM, encKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${VERSION}:${iv.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function deterministicDecrypt(payload: string, encKey: Buffer, macKey: Buffer): string {
  const parts = payload.split(":");
  if (parts.length !== 3 || parts[0] !== VERSION) throw new Error("Malformed deterministic AES payload");
  const [, ivB64, ctB64] = parts as [string, string, string];
  if (!ivB64 || !ctB64) throw new Error("Malformed deterministic AES payload");

  const iv = Buffer.from(ivB64, "base64");
  if (iv.length !== IV_LENGTH) throw new Error("Malformed deterministic AES payload");

  const decipher = crypto.createDecipheriv(ALGORITHM, encKey, iv);
  const plaintext = Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");

  const expected = syntheticIv(plaintext, macKey);
  if (!crypto.timingSafeEqual(expected, iv)) throw new Error("Deterministic AES payload failed integrity check");
  return plaintext;
}
