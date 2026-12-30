/**
 * Run from source, the app is Electron's own program, so Windows shows Electron's name and icon on the taskbar and in
 * notifications. This gives this project's copy of it Hetal's. The installed app does not need it: the installer build
 * makes its own program.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { rcedit } from "rcedit";

export async function brandDevElectron(electron, icon) {
  if (process.platform !== "win32") return;
  const name = "Hetal Homemade's ERP (dev)";
  const done = join(dirname(electron), "hetal-brand.txt");
  const wanted = createHash("sha256").update(name).update(readFileSync(icon)).digest("hex");
  try {
    if (readFileSync(done, "utf8") === wanted) return;
  } catch {
    /* not branded yet */
  }
  try {
    await rcedit(electron, { icon, "version-string": { ProductName: name, FileDescription: name } });
    writeFileSync(done, wanted);
  } catch (err) {
    // Another copy is running, most likely. It starts all the same, with Electron's icon.
    console.warn("Could not give the development copy Hetal's icon (is one already running?):", err.message);
  }
}
