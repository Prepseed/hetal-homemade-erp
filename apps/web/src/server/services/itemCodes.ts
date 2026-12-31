/** Short item codes. A code names one thing in the shop, a catalogue item or a material, never both. */
import { eq } from "drizzle-orm";
import { db, type Executor, type Tx } from "../db/client";
import { materials, products } from "../db/schema";
import { invalid } from "../http/errors";

/** A code as it is stored: null for none; undefined (not sent) leaves what is there. */
export const storedCode = (code: string | undefined) => (code === undefined ? undefined : code || null);

/** Refuses a code another item already has. `ownId` is the item being saved. */
export async function assertCodeFree(tx: Tx, code: string | null | undefined, ownId?: string): Promise<void> {
  if (!code) return;
  // One after the other: inside a transaction there is only one connection.
  const [sweet] = await tx.select({ id: products.id, name: products.name }).from(products).where(eq(products.code, code));
  const [material] = await tx.select({ id: materials.id, name: materials.name }).from(materials).where(eq(materials.code, code));
  const taken = [sweet, material].find((row) => row && row.id !== ownId);
  if (taken) throw codeTaken(`The code ${code} is already used by ${taken.name}`);
}

export const codeTaken = (message = "That code is already used") => invalid(message, { code: "Already used" });

/** Whether a unique violation is the code's, not the name's: two people taking a code at once. */
export function isCodeViolation(err: unknown): boolean {
  const e = err as { constraint?: string; cause?: { constraint?: string } };
  return (e?.cause?.constraint ?? e?.constraint ?? "").endsWith("_code_uq");
}

/** The code of every item that has one, by id: for sheets whose rows carry ids. */
export async function codesById(executor: Executor = db()): Promise<Map<string, string>> {
  const sweets = await executor.select({ id: products.id, code: products.code }).from(products);
  const mats = await executor.select({ id: materials.id, code: materials.code }).from(materials);
  return new Map([...sweets, ...mats].flatMap((row) => (row.code ? [[row.id, row.code] as const] : [])));
}
