// Renders the site icons from the favicon's vector source (raw/icon/favicon-source.svg), crisp at every size, with
// the sky behind the monogram darkened so the letters read even at 16 px:
// app/favicon.ico (16, 32, 48 px), app/icon.png (192 px, Android home screen) and app/apple-icon.png (180 px, iPhone/iPad home screen).
// The source embeds its sky as a large picture (3.8 MB), so it is rendered here rather than served as-is.
// Run: node scripts/icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

// At tab size the cream monogram got lost in the bright sky, so a dark wash is laid over the sky only (between it
// and the letters), stronger for the smallest sizes.
const svg = readFileSync("raw/icon/favicon-source.svg", "utf8");
const sky = svg.match(/<rect width="526"[^>]*\/>/)[0];
const withWash = (opacity) => Buffer.from(svg.replace(sky, `${sky}<rect width="64" height="64" fill="#140b06" fill-opacity="${opacity}"/>`));
const render = (size) =>
  sharp(withWash(size <= 48 ? 0.62 : 0.45), { density: (72 * size * 2) / 64 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

await sharp(await render(192)).toFile("app/icon.png");
await sharp(await render(180)).toFile("app/apple-icon.png");

// favicon.ico: an ICO directory holding three PNG images (supported by every current browser).
const pngs = await Promise.all([16, 32, 48].map(render));
const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
let offset = 6 + 16 * pngs.length;
const entries = pngs.map((png, i) => {
  const size = [16, 32, 48][i], e = Buffer.alloc(16);
  e.writeUInt8(size, 0); e.writeUInt8(size, 1); e.writeUInt8(0, 2); e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(png.length, 8); e.writeUInt32LE(offset, 12);
  offset += png.length;
  return e;
});
writeFileSync("app/favicon.ico", Buffer.concat([header, ...entries, ...pngs]));
console.log("icons written: favicon.ico (16/32/48), icon.png (192), apple-icon.png (180)");
