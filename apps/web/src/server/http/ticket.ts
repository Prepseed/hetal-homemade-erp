/** The key ticket: the client's derived transport key, sealed with a key only the server has. Stateless. */
import { createKeyPair, deriveKeyBytes } from "@hetal/core/transport";
import { aesDecrypt, aesEncrypt } from "../crypto/aes";
import { getKeys } from "../crypto/keys";

const TTL_MS = 12 * 60 * 60 * 1000;

export async function issueTicket(clientPublic: string): Promise<{ publicKey: string; ticket: string; expiresAt: number }> {
  const server = await createKeyPair();
  const raw = await deriveKeyBytes(server.privateKey, clientPublic, clientPublic, server.publicKey);
  const expiresAt = Date.now() + TTL_MS;
  const ticket = aesEncrypt(JSON.stringify({ k: Buffer.from(raw).toString("base64"), exp: expiresAt }), getKeys().transport);
  return { publicKey: server.publicKey, ticket, expiresAt };
}

export function openTicket(ticket: string | null): Uint8Array<ArrayBuffer> | null {
  if (!ticket) return null;
  try {
    const { k, exp } = JSON.parse(aesDecrypt(ticket, getKeys().transport)) as { k: string; exp: number };
    return exp > Date.now() ? new Uint8Array(Buffer.from(k, "base64")) : null;
  } catch {
    return null;
  }
}
