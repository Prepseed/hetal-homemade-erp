/**
 * Two kinds of picture in S3. Gift box photographs are private: uploaded through the API and read back through
 * short-lived signed links. Item pictures are meant to be seen: the browser sends them straight to S3 with a
 * presigned POST, and they are read from CloudFront, which serves the `products/` folder and nothing else.
 */
import crypto from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { FILE_MAX_BYTES, PHOTO_MAX_BYTES, fileExtension, fileTypeOf, type PHOTO_TYPES, type PhotoUpload } from "@hetal/core";
import { env } from "../env";
import { AppError } from "../http/errors";

let client: S3Client | undefined;

function s3(): { client: S3Client; bucket: string } {
  const e = env();
  if (!e.AWS_REGION || !e.AWS_ACCESS_KEY_ID || !e.AWS_SECRET_ACCESS_KEY || !e.AWS_S3_BUCKET) {
    throw new AppError(503, "STORAGE_NOT_CONFIGURED", "Photo storage is not set up yet");
  }
  // A name lookup or a connection can fail for a moment: more tries than the usual three, spread further apart.
  client ??= new S3Client({ region: e.AWS_REGION, maxAttempts: 6, credentials: { accessKeyId: e.AWS_ACCESS_KEY_ID, secretAccessKey: e.AWS_SECRET_ACCESS_KEY } });
  return { client, bucket: e.AWS_S3_BUCKET };
}

const prefix = () => `${env().AWS_S3_KEY_PREFIX.replace(/^\/+|\/+$/g, "")}/`;
const EXTENSION = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
const MAGIC = { "image/jpeg": "ffd8ff", "image/png": "89504e47", "image/webp": "52494646" } as const;

export async function uploadPhoto(contentType: keyof typeof EXTENSION, base64: string): Promise<{ key: string; url: string }> {
  const body = Buffer.from(base64, "base64");
  if (body.length > 4 * 1024 * 1024) throw new AppError(413, "TOO_LARGE", "Photos must be under 4 MB");
  if (!body.subarray(0, 4).toString("hex").startsWith(MAGIC[contentType])) throw new AppError(422, "INVALID", "That file is not a photo");
  const s = s3();
  const key = `${prefix()}photos/${crypto.randomUUID()}.${EXTENSION[contentType]}`;
  await s.client.send(new PutObjectCommand({ Bucket: s.bucket, Key: key, Body: body, ContentType: contentType }));
  return { key, url: (await photoUrl(key)) ?? "" };
}

/**
 * A presigned POST for one picture, at one key chosen here, good for a minute. S3 itself holds the upload to the size
 * and type given: the browser cannot send anything else with it.
 */
export async function itemPictureUpload(contentType: (typeof PHOTO_TYPES)[number], name: string): Promise<PhotoUpload> {
  const s = s3();
  const domain = env().AWS_CLOUDFRONT_DOMAIN?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!domain) throw new AppError(503, "STORAGE_NOT_CONFIGURED", "Photo uploads are not set up yet: the CloudFront address is missing");
  const extension = EXTENSION[contentType];
  const key = `${prefix()}products/${crypto.randomUUID()}.${extension}`;
  const fileName = name.replace(/[^A-Za-z0-9 ._-]+/g, " ").trim().slice(0, 80) || "photo";
  const fields = {
    "Content-Type": contentType,
    // Every upload has a new address, so a copy can be kept for good.
    "Cache-Control": "public, max-age=31536000, immutable",
    // A download saves it under the item's name. As a picture on a page it shows all the same.
    "Content-Disposition": `attachment; filename="${fileName}.${extension}"`,
  };
  const post = await createPresignedPost(s.client, {
    Bucket: s.bucket,
    Key: key,
    Fields: { ...fields },
    Conditions: [["content-length-range", 1, PHOTO_MAX_BYTES], ...Object.entries(fields).map(([field, value]) => ["eq", `$${field}`, value] as ["eq", string, string])],
    Expires: 60,
  });
  return { url: post.url, fields: post.fields, publicUrl: `https://${domain}/${key.split("/").map(encodeURIComponent).join("/")}` };
}

/**
 * A presigned POST for one order file, at one key chosen here. Private: nothing serves it but a signed link, and it
 * is always handed over as a download, so nothing in it runs in a browser.
 */
export async function privateFileUpload(name: string): Promise<{ url: string; fields: Record<string, string>; key: string; contentType: string }> {
  const s = s3();
  const contentType = fileTypeOf(name);
  const key = `${prefix()}files/${crypto.randomUUID()}.${fileExtension(name)}`;
  // Header values are ASCII: the real name travels in the second form (RFC 5987).
  const plain = name.replace(/[^A-Za-z0-9 ._()-]+/g, "_").slice(-100);
  const fields = {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
  };
  const post = await createPresignedPost(s.client, {
    Bucket: s.bucket,
    Key: key,
    Fields: { ...fields },
    Conditions: [["content-length-range", 1, FILE_MAX_BYTES], ...Object.entries(fields).map(([field, value]) => ["eq", `$${field}`, value] as ["eq", string, string])],
    // A large file on a slow line takes a while to start and finish.
    Expires: 300,
  });
  return { url: post.url, fields: post.fields, key, contentType };
}

/** The size of what was actually uploaded, or null when nothing is there. */
export async function storedSize(key: string): Promise<number | null> {
  const s = s3();
  try {
    return (await s.client.send(new HeadObjectCommand({ Bucket: s.bucket, Key: key }))).ContentLength ?? null;
  } catch (err) {
    if (err instanceof Error && (err.name === "NotFound" || err.name === "NoSuchKey")) return null;
    const { $metadata: sent, cause } = err as { $metadata?: { httpStatusCode?: number; attempts?: number }; cause?: { code?: string } };
    console.error("Storage check failed:", err instanceof Error ? err.name : "unknown", sent?.httpStatusCode ?? "", cause?.code ?? (err as { code?: string }).code ?? "", `attempts ${sent?.attempts ?? "?"}`);
    throw new AppError(503, "STORAGE_UNAVAILABLE", "Storage could not be reached. Try again.");
  }
}

/** Best effort: the record is already gone, and an access key without delete rights must not undo that. */
export async function removeStored(key: string): Promise<void> {
  if (!key.startsWith(prefix())) return;
  try {
    const s = s3();
    await s.client.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: key }));
  } catch (err) {
    console.error("A removed file could not be deleted from storage:", err instanceof Error ? err.name : "unknown");
  }
}

/** Only keys under this app's prefix are ever signed: the bucket may be shared. */
export async function photoUrl(key: string, seconds = 3600): Promise<string | null> {
  if (!key.startsWith(prefix())) return null;
  try {
    const s = s3();
    return await getSignedUrl(s.client, new GetObjectCommand({ Bucket: s.bucket, Key: key }), { expiresIn: seconds });
  } catch {
    return null;
  }
}
