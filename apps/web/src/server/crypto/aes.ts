import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // recommended IV length for GCM
const TAG_LENGTH = 16;
const VERSION = "v1";

/**
 * Standard authenticated encryption: AES-256-GCM with a random IV per call. The same input never produces the same output
 * twice, so use this for any field that is NOT searched/filtered/sorted on (phone, address, bank details, free text).
 *
 * Stored format:  v1:<iv b64>:<auth tag b64>:<ciphertext b64>
 * The version prefix lets a future key rotation / algorithm change coexist with old rows (decrypt dispatches on it).
 */
export function aesEncrypt(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(":");
}

export function aesDecrypt(payload: string, key: Buffer): string {
  // Split (not a falsiness check): GCM ciphertext is legitimately empty when the plaintext was "" (GCM has no block padding),
  // so an empty last segment is valid - only a wrong segment COUNT or version is malformed.
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("Malformed AES-GCM payload");
  const [, ivB64, tagB64, ctB64] = parts as [string, string, string, string];

  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  // `authTagLength` makes Node refuse a truncated tag (an attacker shortening the tag weakens GCM's authentication).
  if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) throw new Error("Malformed AES-GCM payload");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
}
