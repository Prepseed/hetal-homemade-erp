/** Time-based one-time codes (RFC 6238), what authenticator apps show: HMAC-SHA1, 6 digits, 30 seconds. */
import crypto from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Buffer): string {
  const bits = Array.from(bytes, (b) => b.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((five) => ALPHABET[parseInt(five.padEnd(5, "0"), 2)]).join("");
}

function fromBase32(text: string): Buffer {
  const bits = Array.from(text, (c) => ALPHABET.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((eight) => parseInt(eight, 2)));
}

export const newSecret = (): string => base32(crypto.randomBytes(20));
export const stepAt = (time = Date.now()): number => Math.floor(time / 30_000);

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const value = mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, "0");
}

/**
 * The step a six-digit code belongs to, allowing a clock half a minute out either way. Null when it is not a code of
 * this secret, or is one from a step already used: a code read over someone's shoulder cannot be typed again.
 */
export function matchStep(secret: string, code: string, usedUpTo: number | null, time = Date.now()): number | null {
  const now = stepAt(time);
  for (const step of [now, now - 1, now + 1]) {
    if (usedUpTo !== null && step <= usedUpTo) continue;
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}
