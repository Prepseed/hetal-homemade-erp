/** `apps/web/.env` is the only configuration file. Every problem with it is listed at once, at first use. */
import { z } from "zod";

const key = z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 random bytes, base64");
const optional = z
  .string()
  .optional()
  .transform((v) => v?.trim() || undefined);

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_URL: z.url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().default(3000),
  /** Network address to listen on. Production defaults to this machine only, so nginx is the only way in. */
  BIND_ADDRESS: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AES_DB_KEY: key,
  AES_QUERY_KEY: key,
  AES_TRANSPORT_KEY: key,
  JWT_ACCESS_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).default(60),
  REFRESH_DAYS: z.coerce.number().int().min(1).default(30),
  /** Origins of the desktop app allowed to call the API (comma separated). */
  DESKTOP_ORIGINS: z.string().default("app://hetal"),
  /** "0" switches the scheduled jobs off, for example on a second copy of the server. */
  JOBS_ENABLED: z
    .enum(["0", "1"])
    .default("1")
    .transform((v) => v === "1"),
  TRUST_PROXY: z
    .enum(["0", "1"])
    .default("0")
    .transform((v) => v === "1"),
  AWS_REGION: optional,
  AWS_ACCESS_KEY_ID: optional,
  AWS_SECRET_ACCESS_KEY: optional,
  AWS_S3_BUCKET: optional,
  AWS_S3_KEY_PREFIX: z.string().default("hetal-homemade"),
  /** The CloudFront address item pictures are read from, such as d111abc.cloudfront.net. Without it none can be uploaded. */
  AWS_CLOUDFRONT_DOMAIN: optional,
  INTERAKT_API_KEY: optional,
  INTERAKT_WEBHOOK_SECRET: optional,
  /** Text messages, through MSG91 (the same names as in PrepDesk). Unset: msg91 when the key and template are set. */
  SMS_TRANSPORT: optional.pipe(z.enum(["msg91", "log"]).optional()),
  MSG91_AUTH_KEY: optional,
  /** The id of the DLT-approved Flow template: its first variable takes the business's name, its second the code. */
  MSG91_OTP_SENDING_TEMPLATE: optional,
  MSG91_CLIENT_NAME: optional,
  /** The names of the template's two variables, `var1` and `var2` unless the template says otherwise. */
  MSG91_VAR_CLIENT: optional.pipe(z.string().regex(/^[A-Za-z0-9_]{1,30}$/).optional()),
  MSG91_VAR_OTP: optional.pipe(z.string().regex(/^[A-Za-z0-9_]{1,30}$/).optional()),
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid apps/web/.env:\n${parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  cached = parsed.data;
  return cached;
}

/** The desktop app's origins. Its Vite dev server is allowed outside production only. */
export function desktopOrigins(): Set<string> {
  const e = env();
  const list = e.DESKTOP_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
  if (e.NODE_ENV !== "production") list.push("http://localhost:5173");
  return new Set(list);
}
