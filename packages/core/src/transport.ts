/**
 * Request / response / query encryption, on top of HTTPS. One implementation for browser, Electron and Node (WebCrypto).
 *
 * No key is ever shipped inside an app. Each client runs an ECDH (P-256) handshake and derives its own AES-256-GCM key:
 *   client -> server  its public key
 *   server -> client  its public key + a "ticket" (the derived key, sealed with a server-only key)
 * The client sends the ticket with every call, so the server keeps no state and any instance can serve any request.
 * Each ciphertext is bound (GCM additional data) to direction, method and path, so it cannot be replayed elsewhere.
 *
 * What this does: keeps payloads and filters out of proxy logs, server access logs and casual inspection.
 * What it does not do: replace TLS (server authenticity comes from HTTPS), or hide a signed-in user's own data from them.
 */

export const TICKET_HEADER = "x-key-ticket";
export const ENCRYPTED_HEADER = "x-enc";
const HKDF_INFO = "hetal:transport:v1";
const IV_LENGTH = 12;

type Bytes = Uint8Array<ArrayBuffer>;

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("Encryption needs a secure page (https or localhost)");
  return s;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Bytes {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function createKeyPair(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const raw = await subtle().exportKey("raw", pair.publicKey);
  return { privateKey: pair.privateKey, publicKey: toBase64Url(new Uint8Array(raw)) };
}

/** 32 bytes both sides arrive at without ever sending them. */
export async function deriveKeyBytes(privateKey: CryptoKey, peerPublic: string, clientPublic: string, serverPublic: string): Promise<Bytes> {
  const peer = await subtle().importKey("raw", fromBase64Url(peerPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await subtle().deriveBits({ name: "ECDH", public: peer }, privateKey, 256);
  const material = await subtle().importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const salt = new TextEncoder().encode(`${clientPublic}.${serverPublic}`);
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(HKDF_INFO) }, material, 256);
  return new Uint8Array(bits);
}

export function importAesKey(raw: Bytes): Promise<CryptoKey> {
  return subtle().importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function additionalData(direction: "req" | "res" | "qry", method: string, path: string): string {
  return `${direction}:${method.toUpperCase()}:${path}`;
}

export async function seal(key: CryptoKey, value: unknown, aad: string): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const plain = new TextEncoder().encode(JSON.stringify(value ?? null));
  const cipher = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, key, plain));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv, 0);
  out.set(cipher, iv.length);
  return toBase64Url(out);
}

export async function open<T = unknown>(key: CryptoKey, data: string, aad: string): Promise<T> {
  const bytes = fromBase64Url(data);
  if (bytes.length <= IV_LENGTH) throw new Error("Malformed encrypted payload");
  const plain = await subtle().decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, IV_LENGTH), additionalData: new TextEncoder().encode(aad) },
    key,
    bytes.subarray(IV_LENGTH),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
