/**
 * Generates the app icons from one drawing: a voxel cube on a dark tile.
 *
 * Run with `node scripts/generate-icons.mjs` after changing the drawing; the
 * output is committed, so this only needs to run again when the icon changes.
 * It uses `sharp` (installed by Next.js) to turn the SVG into PNGs.
 *
 * Output:
 *   public/icons/icon-192.png, icon-512.png   normal icons (rounded tile)
 *   public/icons/maskable-512.png             Android may crop this to a circle or
 *                                             squircle, so it fills the whole square and
 *                                             keeps the cube inside the central safe zone
 *   app/apple-icon.png (180)                  iOS home screen (Next adds the <link>)
 *   app/icon.svg                              browser tab icon (Next adds the <link>)
 *   app/favicon.ico (32)                      for browsers that ask for /favicon.ico
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const TILE = "#18181b"; // same dark as the HUD panels
const RED = [0xe5, 0x39, 0x35]; // palette "Red", the default colour
// Same baked lighting as the voxel mesher: top 1.0, sides 0.8 and 0.65.
const shade = (f) => `rgb(${RED.map((c) => Math.round(c * f)).join(",")})`;

/** An isometric cube centred in a 512×512 square, `s` = edge length. */
function cube(s) {
  const cx = 256;
  const cy = 256;
  const w = s * Math.cos(Math.PI / 6); // half the cube's width on screen
  const p = (x, y) => `${(cx + x).toFixed(1)},${(cy + y).toFixed(1)}`;
  const top = [p(0, -s), p(w, -s / 2), p(0, 0), p(-w, -s / 2)];
  const left = [p(-w, -s / 2), p(0, 0), p(0, s), p(-w, s / 2)];
  const right = [p(0, 0), p(w, -s / 2), p(w, s / 2), p(0, s)];
  return [
    `<polygon points="${top.join(" ")}" fill="${shade(1)}"/>`,
    `<polygon points="${left.join(" ")}" fill="${shade(0.8)}"/>`,
    `<polygon points="${right.join(" ")}" fill="${shade(0.65)}"/>`,
  ].join("");
}

/**
 * The whole icon. `rounded`: a rounded tile (normal icons) or the full square
 * (maskable/Apple, which get their own mask). The cube reaches ~150 px from the
 * centre, inside the maskable safe zone (a circle of radius 205 px).
 */
function svg({ rounded }) {
  const tile = rounded
    ? `<rect width="512" height="512" rx="112" fill="${TILE}"/>`
    : `<rect width="512" height="512" fill="${TILE}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${tile}${cube(150)}</svg>`;
}

const png = (source, size) => sharp(Buffer.from(source)).resize(size, size).png().toBuffer();

/** An .ico file holding one PNG image (supported by every current browser). */
function ico(pngData, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one image
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size, 0); // width
  entry.writeUInt8(size, 1); // height
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(pngData.length, 8);
  entry.writeUInt32LE(6 + 16, 12); // offset of the image data
  return Buffer.concat([header, entry, pngData]);
}

mkdirSync("public/icons", { recursive: true });
const rounded = svg({ rounded: true });
const square = svg({ rounded: false });

writeFileSync("public/icons/icon-192.png", await png(rounded, 192));
writeFileSync("public/icons/icon-512.png", await png(rounded, 512));
writeFileSync("public/icons/maskable-512.png", await png(square, 512));
writeFileSync("app/apple-icon.png", await png(square, 180));
writeFileSync("app/icon.svg", rounded);
writeFileSync("app/favicon.ico", ico(await png(rounded, 32), 32));
console.log("Icons written to public/icons and app/");
