/**
 * An installed copy cannot be pointed somewhere else, so no installer is built without saying which server it is for.
 * The session token travels in a header: anything but this PC itself must be reached over HTTPS.
 */
const given = process.env.HETAL_SERVER_URL ?? "";
let url = null;
try {
  url = new URL(given);
} catch {
  // Reported below.
}
const local = url && ["localhost", "127.0.0.1"].includes(url.hostname);
if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && local))) {
  console.error(
    `Set HETAL_SERVER_URL to the server these installers will use, for example https://erp.example.com\n` +
      `(http://localhost:3000 to try one on the PC that runs the server). Given: ${given || "nothing"}`,
  );
  process.exit(1);
}
