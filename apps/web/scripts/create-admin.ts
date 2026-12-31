/**
 * Creates one administrator (full access). The details are given for this one run and stored nowhere else:
 *
 *   ADMIN_NAME="Full Name" ADMIN_EMAIL=you@hetalshomemade.com ADMIN_PHONE=9XXXXXXXXX ADMIN_PASSWORD='…' yarn admin:create
 *
 * In PowerShell set each with $env:ADMIN_NAME = "…" first. An account that already exists is left untouched.
 */
import "dotenv/config";
import { phoneSchema } from "@hetal/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { hashPassword } from "../src/server/auth/sessions";
import { closeDb, db } from "../src/server/db/client";
import { users } from "../src/server/db/schema";

const parsed = z
  .object({
    name: z.string("Set ADMIN_NAME").trim().min(2),
    email: z.email("Set ADMIN_EMAIL"),
    phone: z.union([z.literal(""), phoneSchema]).default(""),
    password: z.string("Set ADMIN_PASSWORD").min(8, "ADMIN_PASSWORD needs at least 8 characters").max(72),
  })
  .safeParse({ name: process.env.ADMIN_NAME, email: process.env.ADMIN_EMAIL, phone: process.env.ADMIN_PHONE, password: process.env.ADMIN_PASSWORD });
if (!parsed.success) {
  console.error(parsed.error.issues.map((i) => `- ${i.message}`).join("\n"));
  process.exit(1);
}
const { name, email, phone, password } = parsed.data;

const [existing] = await db().select({ id: users.id }).from(users).where(eq(users.email, email));
if (existing) console.log(`> ${email} already has an account: nothing changed`);
else {
  await db()
    .insert(users)
    .values({ name, email, phone: phone || null, passwordHash: await hashPassword(password), roles: ["admin"] });
  console.log(`> Administrator ${name} <${email}> created`);
}
await closeDb();
