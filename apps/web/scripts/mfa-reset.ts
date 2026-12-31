/**
 * `yarn mfa:reset someone@hetalshomemade.com`: for an administrator who has lost both their phone and their recovery codes.
 * Their authenticator is removed and they set a new one up at the next request.
 */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, db } from "../src/server/db/client";
import { sessions, users } from "../src/server/db/schema";
import { audit } from "../src/server/services/audit";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Which account? yarn mfa:reset someone@hetalshomemade.com");
  process.exit(1);
}

const [user] = await db().select().from(users).where(eq(users.email, email));
if (user) {
  await db().transaction(async (tx) => {
    await tx.update(users).set({ mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecovery: null }).where(eq(users.id, user.id));
    await tx.update(sessions).set({ mfaVerifiedAt: null }).where(eq(sessions.userId, user.id));
    await audit(tx, { name: "Server console" }, { module: "account", recordId: user.id, label: user.name, action: "Authenticator reset" });
  });
  console.log(`Authenticator removed for ${user.name}. They will be asked to set it up again.`);
} else {
  console.error("No account with that e-mail");
  process.exitCode = 1;
}
await closeDb();
