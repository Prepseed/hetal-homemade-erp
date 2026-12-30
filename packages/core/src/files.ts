/** Photos and documents kept with an order: a customer's reference picture, their purchase order, a signed slip. */
import { z } from "zod";

/** By extension, not by what the browser says: Windows often reports nothing for a HEIC and Excel's type for a CSV. */
export const FILE_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
};
export const FILE_ACCEPT = Object.keys(FILE_TYPES)
  .map((extension) => `.${extension}`)
  .join(",");
export const FILE_MAX_BYTES = 15 * 1024 * 1024;
export const ORDER_FILES_MAX = 20;

export const fileExtension = (name: string): string => /\.([A-Za-z0-9]{2,4})$/.exec(name)?.[1]?.toLowerCase() ?? "";
/** "" for a kind that is not taken. */
export const fileTypeOf = (name: string): string => FILE_TYPES[fileExtension(name)] ?? "";
/** Pictures a page can show a small copy of. */
export const isPicture = (contentType: string): boolean => /^image\/(jpeg|png|webp)$/.test(contentType);

export const fileUploadSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((name) => Boolean(fileTypeOf(name)), "Photos, PDF, Word, Excel, CSV and text files can be added"),
});
/** What the upload handed back, one for each file to keep with the order. */
export const attachFilesSchema = z.object({ uploads: z.array(z.string().min(1).max(2000)).min(1).max(ORDER_FILES_MAX) });

/** Where the browser sends a file (`fields` first, then the file), and what to hand back to keep it with an order. */
export interface FileUpload {
  url: string;
  fields: Record<string, string>;
  upload: string;
}

export interface OrderFile {
  id: string;
  name: string;
  contentType: string;
  size: number;
  /** A signed link, good for an hour. */
  url: string;
  addedBy: string;
  at: string;
}
