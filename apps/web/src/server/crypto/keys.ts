/**
 * Three separate secrets, so one leak never opens everything:
 *   AES_DB_KEY         stored data (expanded with HKDF into independent sub-keys)
 *   AES_QUERY_KEY      encrypted ids / filters inside web page addresses
 *   AES_TRANSPORT_KEY  seals the per-client request/response key into its ticket
 */
import crypto from "node:crypto";
import { env } from "../env";

export interface CryptoKeys {
  queryEnc: Buffer;
  queryMac: Buffer;
  transport: Buffer;
  dbNormal: Buffer;
  dbDetEnc: Buffer;
  dbDetMac: Buffer;
}

const decode = (value: string) => Buffer.from(value, "base64");
const hkdf = (master: Buffer, info: string) => Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), Buffer.from(info), 32));

let cached: CryptoKeys | undefined;

export function getKeys(): CryptoKeys {
  if (cached) return cached;
  const e = env();
  const master = decode(e.AES_DB_KEY);
  cached = {
    queryEnc: hkdf(decode(e.AES_QUERY_KEY), "hetal-erp:query:enc:v1"),
    queryMac: hkdf(decode(e.AES_QUERY_KEY), "hetal-erp:query:mac:v1"),
    transport: decode(e.AES_TRANSPORT_KEY),
    dbNormal: hkdf(master, "hetal-erp:db:normal:v1"),
    dbDetEnc: hkdf(master, "hetal-erp:db:deterministic-enc:v1"),
    dbDetMac: hkdf(master, "hetal-erp:db:deterministic-mac:v1"),
  };
  return cached;
}
