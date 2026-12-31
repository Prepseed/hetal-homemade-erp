import { IMPORT_KINDS, IMPORT_MAX_BYTES, importSchema, type ImportKind, type ImportRequest } from "@hetal/core";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { importTemplate, runImport } from "@/server/services/imports";

function kindOf(value: string | undefined): ImportKind {
  if (!IMPORT_KINDS.includes(value as ImportKind)) throw notFound("That list");
  return value as ImportKind;
}

/** The template to fill in. */
export const GET = route(async ({ params }) => importTemplate(kindOf(params.kind)), { permission: "import" });

/** A filled template: the preview, or with `confirm` the import itself. The file is not kept. */
export const POST = route<ImportRequest>(async ({ params, body, user }) => runImport(kindOf(params.kind), body, user), {
  permission: "import",
  body: importSchema,
  // The bytes as base64, sealed and base64 again.
  maxBytes: IMPORT_MAX_BYTES * 2.5,
});
