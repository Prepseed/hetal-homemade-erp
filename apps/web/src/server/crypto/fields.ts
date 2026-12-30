/**
 * Field encryption policy. The Drizzle column types in `../db/columns.ts` call these, so services never do.
 *
 *   searchableText  deterministic, lower-cased   e-mail (equality lookup, unique index)
 *   phoneText       deterministic, 10 digits     mobile numbers (find a customer by number)
 *   sealedName      deterministic, as typed      sweet and box names (unique, looked up by name)
 *   encryptedText   AES-256-GCM, random IV       address, notes, payment references, message text
 *   sealedText/Int  AES-256-GCM, random IV       catalogue details, prices, amounts, customer names, reply text
 *   encryptedJson   AES-256-GCM over JSON        history snapshots, invoice snapshots
 *   sealedJson      AES-256-GCM over JSON        order items, settings, lists
 *
 * Plain on purpose, because the database must filter, join or count on them: ids, statuses, dates and times, categories,
 * box sizes and counts, document numbers, the last four digits of a mobile, and staff names on history. The website's
 * own pages are public already. Searching a customer's name, and every money total, happens in the server, not in SQL.
 * Anyone holding AES_DB_KEY can read all of it: keep the production key off development machines.
 */
import { normalisePhone } from "@hetal/core";
import { aesDecrypt, aesEncrypt } from "./aes";
import { deterministicDecrypt, deterministicEncrypt } from "./deterministic";
import { getKeys } from "./keys";

const det = (value: string) => deterministicEncrypt(value, getKeys().dbDetEnc, getKeys().dbDetMac);

export const encryptSearchable = (value: string) => det(value.trim().toLowerCase());
export const encryptPhone = (value: string) => det(normalisePhone(value));
export const encryptName = (value: string) => det(value.trim());
export const decryptDeterministic = (value: string) => deterministicDecrypt(value, getKeys().dbDetEnc, getKeys().dbDetMac);
export const encryptDisplay = (value: string) => aesEncrypt(value, getKeys().dbNormal);
export const decryptDisplay = (value: string) => aesDecrypt(value, getKeys().dbNormal);
