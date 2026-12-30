/**
 * `electron scripts/make-icon.cjs`: the app icons from the logo.
 * `build/icon.png` (256 px) is the Windows icon; `build/icon-mac.png` (1024 px, the logo on a white rounded square with
 * the margin macOS expects) becomes the Mac's `.icns`, which electron-builder refuses to make from less than 512 px.
 */
const { app, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const SOURCE = path.join(__dirname, "../../web/src/app/icon.png");
const out = (name) => path.join(__dirname, "../build", name);

/** The logo is only 200 px: drawn large and cut back to flat shapes, its edges stay sharp instead of turning soft. */
function macIcon(logo) {
  const SIZE = 1024;
  const BIG = SIZE * 2; // drawn at twice the size, then averaged down for smooth edges
  const [left, side, radius] = [200, 1648, 370];
  const scaled = 1364; // the logo's circle then fills about three quarters of the square
  const source = logo.resize({ width: scaled, height: scaled, quality: "best" }).toBitmap(); // BGRA, premultiplied
  // The circle sits a little off the middle of the 200 px original.
  const offsetX = Math.round(BIG / 2 - (99 / 200) * scaled);
  const offsetY = Math.round(BIG / 2 - (101.5 / 200) * scaled);

  const inSquare = (x, y) => {
    if (x < left || y < left || x > left + side || y > left + side) return false;
    const dx = Math.max(left + radius - x, 0, x - (left + side - radius));
    const dy = Math.max(left + radius - y, 0, y - (left + side - radius));
    return dx * dx + dy * dy <= radius * radius;
  };
  /** BGR of the pixel at the large size, or null outside the square. */
  const colour = (x, y) => {
    if (!inSquare(x + 0.5, y + 0.5)) return null;
    const [u, v] = [x - offsetX, y - offsetY];
    if (u >= 0 && v >= 0 && u < scaled && v < scaled && source[(v * scaled + u) * 4 + 3] >= 128) return [41, 157, 249];
    return [255, 255, 255];
  };

  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < 4; i++) {
        const bgr = colour(x * 2 + (i % 2), y * 2 + Math.floor(i / 2));
        if (!bgr) continue;
        for (let c = 0; c < 3; c++) sum[c] += bgr[c];
        sum[3] += 255;
      }
      for (let c = 0; c < 4; c++) pixels[(y * SIZE + x) * 4 + c] = Math.round(sum[c] / 4);
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: SIZE, height: SIZE });
}

app.whenReady().then(() => {
  const logo = nativeImage.createFromPath(SOURCE);
  fs.writeFileSync(out("icon.png"), logo.resize({ width: 256, height: 256, quality: "best" }).toPNG());
  fs.writeFileSync(out("icon-mac.png"), macIcon(logo).toPNG());
  app.quit();
});
