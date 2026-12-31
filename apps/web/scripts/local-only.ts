/**
 * The check scripts book test orders, which must never reach a real database. It is the server that writes, so it is
 * not enough for DATABASE_URL to be local: the server being signed in to must be using that same database.
 */
import "dotenv/config";
import type { ApprovalAsked } from "@hetal/core";
import type { ApiClient } from "@hetal/core/client";
import { eq } from "drizzle-orm";
import { codeAt, stepAt } from "../src/server/auth/totp";
import { closeDb, db } from "../src/server/db/client";
import { users } from "../src/server/db/schema";

export async function signInToLocal(api: ApiClient): Promise<{ email: string; password: string }> {
  if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL ?? "").hostname)) {
    throw new Error("Point DATABASE_URL at a local database: this books test orders");
  }
  const { DEMO_EMAIL: email, DEMO_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error("Set DEMO_EMAIL and DEMO_PASSWORD to an administrator of the local database");
  const user = await api.login(email, password);
  const [here] = await db().select().from(users).where(eq(users.id, user.id));
  if (!here) {
    await closeDb();
    throw new Error("The server is using a different database from DATABASE_URL: no test orders were booked");
  }
  // An administrator's second step, done the way the app does it. This local account's secret is read back from its row.
  let secret = here.mfaSecret;
  // Scripts run one after another, inside the same half minute.
  const unused = () => db().update(users).set({ mfaLastStep: null }).where(eq(users.id, user.id));
  if (user.mfa !== "ok") {
    secret = user.mfa === "setup" ? (await api.mfaSetup()).secret : here.mfaSecret!;
    await unused();
    await api.verifyMfa(codeAt(secret, stepAt()));
  }
  await closeDb();
  // What the checks price, discount or give away by hand, this administrator approves with their own code.
  api.onApprovalNeeded(async ({ challenge }) => {
    await unused();
    await closeDb();
    const { id } = await api.post<ApprovalAsked>("/api/approvals", { challenge, approverId: user.id, method: "app" });
    await api.post("/api/approvals/verify", { id, code: codeAt(secret!, stepAt()) });
    return id;
  });
  return { email, password };
}
