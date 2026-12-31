/**
 * Photos and documents kept with an order. A file is uploaded first, straight to storage, and then kept with the order
 * by handing back the sealed note of the upload, so nobody can attach an address of their own choosing.
 */
import { FILE_MAX_BYTES, ORDER_FILES_MAX, type FileUpload, type OrderFile } from "@hetal/core";
import { and, asc, eq } from "drizzle-orm";
import { aesDecrypt, aesEncrypt } from "../crypto/aes";
import { getKeys } from "../crypto/keys";
import { db } from "../db/client";
import { orderEvents, orderFiles, orders } from "../db/schema";
import { AppError, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, type By } from "./audit";
import { photoUrl, privateFileUpload, removeStored, storedSize } from "./files";

/** Long enough for an order left half typed over a working day or two. */
const UPLOAD_GOOD_FOR_MS = 7 * 24 * 60 * 60 * 1000;

interface Sealed {
  for: "order-file";
  file: string;
  name: string;
  type: string;
  by: string;
  until: number;
}

export async function startFileUpload(name: string, userId: string): Promise<FileUpload> {
  const { url, fields, key, contentType } = await privateFileUpload(name);
  const note: Sealed = { for: "order-file", file: key, name, type: contentType, by: userId, until: Date.now() + UPLOAD_GOOD_FOR_MS };
  return { url, fields, upload: aesEncrypt(JSON.stringify(note), getKeys().transport) };
}

function opened(upload: string, userId: string): Sealed {
  try {
    const note = JSON.parse(aesDecrypt(upload, getKeys().transport)) as Sealed;
    if (note.for === "order-file" && note.by === userId && note.until > Date.now()) return note;
  } catch {
    // Answered below, like any other note that will not do.
  }
  throw new AppError(422, "INVALID", "That upload has run out. Add the file again.");
}

/** A file that has arrived in storage, from the sealed note handed out when its upload began. */
export async function arrivedFile(upload: string, userId: string): Promise<{ key: string; name: string; contentType: string; size: number }> {
  const note = opened(upload, userId);
  const size = await storedSize(note.file);
  if (size === null || size > FILE_MAX_BYTES) throw new AppError(422, "INVALID", `${note.name} did not finish uploading. Add it again.`);
  return { key: note.file, name: note.name, contentType: note.type, size };
}

async function orderOf(orderId: string): Promise<{ id: string; orderNo: string }> {
  const [order] = await db().select({ id: orders.id, orderNo: orders.orderNo }).from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("That order");
  return order;
}

export async function listOrderFiles(orderId: string): Promise<OrderFile[]> {
  await orderOf(orderId);
  const rows = await db().select().from(orderFiles).where(eq(orderFiles.orderId, orderId)).orderBy(asc(orderFiles.createdAt));
  return Promise.all(
    rows.map(async (f) => ({ id: f.id, name: f.name, contentType: f.contentType, size: f.size, url: (await photoUrl(f.key)) ?? "", addedBy: f.addedBy, at: f.createdAt.toISOString() })),
  );
}

export async function attachOrderFiles(orderId: string, uploads: string[], by: By & { id: string }): Promise<OrderFile[]> {
  const order = await orderOf(orderId);
  // Only what really arrived in storage is kept.
  const files = await Promise.all(uploads.map((upload) => arrivedFile(upload, by.id)));
  await db().transaction(async (tx) => {
    // Held, so two people adding at once cannot go past the limit.
    await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).for("update");
    const had = await tx.select({ key: orderFiles.key }).from(orderFiles).where(eq(orderFiles.orderId, orderId));
    // Sent twice (a second click, a retry) is kept once.
    const fresh = files.filter((f, i) => !had.some((h) => h.key === f.key) && files.findIndex((o) => o.key === f.key) === i);
    if (!fresh.length) return;
    if (had.length + fresh.length > ORDER_FILES_MAX) throw new AppError(422, "INVALID", `An order takes up to ${ORDER_FILES_MAX} files`);
    await tx.insert(orderFiles).values(fresh.map((f) => ({ ...f, orderId, addedBy: by.name })));
    await tx.insert(orderEvents).values({ orderId, type: "file", text: `${fresh.length === 1 ? "File" : "Files"} added: ${fresh.map((f) => f.name).join(", ")}`, userName: by.name });
    await audit(tx, by, { module: "order", recordId: order.id, label: order.orderNo, action: "File added", changes: fresh.map((f) => ({ field: "File", from: "", to: f.name })) });
  });
  changed("orders");
  return listOrderFiles(orderId);
}

export async function removeOrderFile(orderId: string, fileId: string, by: By): Promise<OrderFile[]> {
  const order = await orderOf(orderId);
  const key = await db().transaction(async (tx) => {
    const [file] = await tx
      .delete(orderFiles)
      .where(and(eq(orderFiles.id, fileId), eq(orderFiles.orderId, orderId)))
      .returning();
    if (!file) throw notFound("That file");
    await tx.insert(orderEvents).values({ orderId, type: "file", text: `File removed: ${file.name}`, userName: by.name });
    await audit(tx, by, { module: "order", recordId: order.id, label: order.orderNo, action: "File removed", changes: [{ field: "File", from: file.name, to: "" }] });
    return file.key;
  });
  await removeStored(key);
  changed("orders");
  return listOrderFiles(orderId);
}
