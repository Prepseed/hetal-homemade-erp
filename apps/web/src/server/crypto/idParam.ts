/**
 * Opaque, encrypted stand-in for a record id in web page addresses (`/orders/<ref>`).
 * Deterministic on purpose: one record has ONE address, so history, bookmarks and second windows agree. Ids are
 * unique random values, so equal-in equal-out reveals nothing.
 */
import { deterministicDecrypt, deterministicEncrypt } from "./deterministic";
import { getKeys } from "./keys";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encryptId(id: string): string {
  const { queryEnc, queryMac } = getKeys();
  return Buffer.from(deterministicEncrypt(id, queryEnc, queryMac), "utf8").toString("base64url");
}

/** Accepts a plain id or a `ref` token. `null` for anything else (the caller answers 404). */
export function resolveId(value: string): string | null {
  if (UUID.test(value)) return value;
  try {
    const { queryEnc, queryMac } = getKeys();
    const id = deterministicDecrypt(Buffer.from(value, "base64url").toString("utf8"), queryEnc, queryMac);
    return UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}
