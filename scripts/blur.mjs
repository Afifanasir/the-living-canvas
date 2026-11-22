// Tiny blurred previews of each painting, shown in the frame until the full image arrives (never an empty frame).
// Writes lib/blur.json: { "<slug>": "data:image/webp;base64,…" }. Run after changing a painting: node scripts/blur.mjs
import { readdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const out = {};
for (const slug of readdirSync("public/exhibits").sort()) {
  const buf = await sharp(`public/exhibits/${slug}/base.webp`).resize(32).webp({ quality: 60 }).toBuffer();
  out[slug] = `data:image/webp;base64,${buf.toString("base64")}`;
}
writeFileSync("lib/blur.json", JSON.stringify(out, null, 1) + "\n");
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length} chars`).join("\n"));
