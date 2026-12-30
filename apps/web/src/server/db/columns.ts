/** Transparent encryption as column types: every write encrypts, every read decrypts, and `eq()` encrypts its value. */
import { customType } from "drizzle-orm/pg-core";
import { decryptDeterministic, decryptDisplay, encryptDisplay, encryptName, encryptPhone, encryptSearchable } from "../crypto/fields";

export const searchableText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => encryptSearchable(value),
  fromDriver: (value) => decryptDeterministic(value),
});

export const phoneText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => encryptPhone(value),
  fromDriver: (value) => decryptDeterministic(value),
});

export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => encryptDisplay(value),
  fromDriver: (value) => decryptDisplay(value),
});

/*
 * Business data (the catalogue, what was ordered, amounts, customer names): unreadable in the database and its backups.
 * A value written before its column was sealed is still read as it is; `db:migrate` seals those (see seal.ts).
 */
const sealed = (value: unknown): value is string => typeof value === "string" && value.startsWith("v1:");
const open = (value: unknown) => (sealed(value) ? decryptDisplay(value) : value);

/** Deterministic, so a sweet's name stays unique and can be looked up. Keeps capitals. */
export const sealedName = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => encryptName(value),
  fromDriver: (value) => (sealed(value) ? decryptDeterministic(value) : value),
});

export const sealedText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => encryptDisplay(value),
  fromDriver: (value) => String(open(value)),
});

export const sealedInt = customType<{ data: number; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => encryptDisplay(String(value)),
  fromDriver: (value) => Number(open(value)),
});

export const sealedJson = <T>() =>
  customType<{ data: T; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => encryptDisplay(JSON.stringify(value)),
    fromDriver: (value) => {
      const raw = open(value);
      return (typeof raw === "string" ? JSON.parse(raw) : raw) as T;
    },
  })();

export const encryptedJson = <T>() =>
  customType<{ data: T; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => encryptDisplay(JSON.stringify(value)),
    fromDriver: (value) => JSON.parse(decryptDisplay(value)) as T,
  })();
