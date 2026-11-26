// Pre-blurred copies of the foyer layers that go out of focus (app/page.tsx), so scrolling fades between still
// images instead of the browser blurring huge layers live every frame (which dropped frames on a 120 Hz screen).
// Blur strengths match the page's old CSS blur at a 1440 × 900 screen, in source pixels. Each copy has a transparent
// margin (PAD) so the blur can spread past the cut-out's edge. Run after scripts/key-layers.ts: node scripts/soft-layers.mjs
import sharp from "sharp";

const DIR = "public/foyer/layers";
// [layer, [suffix, sigma (source px), colour]...]; colour: darker near flowers, lighter hazier background flowers
const HAZE = { brightness: 1.14, saturation: 0.82, contrast: 0.92 };
const NEAR = { brightness: 0.8 };
const JOBS = [
  ["left", [["blur", 16]]],
  ["right", [["blur", 16]]],
  ["cherub", [["blur", 16]]],
  ["bank", [["soft", 1.4, HAZE], ["blur", 4.6, HAZE]]],
  ["midleft", [["soft", 2.2, HAZE], ["blur", 7.6, HAZE]]],
  ["midright", [["soft", 2.2, HAZE], ["blur", 7.6, HAZE]]],
  ["nearleft", [["soft", 5, NEAR], ["blur", 20, NEAR]]],
  ["nearright", [["soft", 5, NEAR], ["blur", 20, NEAR]]],
];
export const PAD = 48;

for (const [name, variants] of JOBS) {
  for (const [suffix, sigma, colour] of variants) {
    let img = sharp(`${DIR}/${name}.webp`).ensureAlpha();
    if (colour) {
      img = sharp(await img.modulate({ brightness: colour.brightness, saturation: colour.saturation ?? 1 }).toBuffer());
      if (colour.contrast) img = sharp(await img.linear(colour.contrast, 128 * (1 - colour.contrast)).toBuffer());
    }
    const { data, info } = await img.extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
    // sharp premultiplies alpha itself while blurring, so cut-out edges soften into transparency with no fringe.
    // (Premultiplying here as well, as before, doubled it: edges blurred out to near-white, a pale "sticker" rim.)
    const b = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).blur(sigma).raw().toBuffer();
    // The background flowers' heavily blurred copies are stored at half size: a blur that strong loses nothing visible,
    // and a quarter of the pixels keeps Chrome smooth while it fades them in during the scroll.
    const half = suffix === "blur" && ["bank", "midleft", "midright"].includes(name);
    let out = sharp(b, { raw: { width: info.width, height: info.height, channels: 4 } });
    if (half) out = sharp(await out.resize(Math.round(info.width / 2), Math.round(info.height / 2)).png().toBuffer());
    await out.webp({ quality: 82, alphaQuality: 90 }).toFile(`${DIR}/${name}-${suffix}.webp`);
    console.log(`${name}-${suffix}.webp`, info.width, "x", info.height);
  }
}

// The drifting clouds (app/page.tsx): the sky with everything below the clouds faded out in the image itself, so the
// page needs no live CSS mask (Chrome re-rendered that mask every frame while scrolling, drawing parts of the scene black).
{
  const { data, info } = await sharp(`${DIR}/sky.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < info.height; y++) {
    const t = y / info.height, a = t <= 0.46 ? 1 : t >= 0.6 ? 0 : 1 - (t - 0.46) / 0.14;
    for (let x = 0; x < info.width; x++) data[(y * info.width + x) * 4 + 3] = Math.round(255 * a * a * (3 - 2 * a));
  }
  await sharp(data, { raw: info }).webp({ quality: 84, alphaQuality: 90 }).toFile(`${DIR}/sky-clouds.webp`);
  console.log("sky-clouds.webp", info.width, "x", info.height);
}

// The background flowers' one steady image (app/page.tsx, FocusLayer "still"): the cut-out with a slight baked layer
// blur and a light haze, shown unchanged for the whole scroll (no cross-fade, so nothing for Chrome to redraw). The
// cut-out's edge is pulled in one pixel first so no pale rim of the old green key survives the blur.
const MILD = { brightness: 1.05, saturation: 0.9 };
for (const [name, sigma] of [["bank", 1.8], ["midleft", 2.4], ["midright", 2.4]]) {
  const src = await sharp(`${DIR}/${name}.webp`).ensureAlpha().modulate(MILD).extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
  const { data, info } = src, W = info.width, H = info.height, n = W * H, raw = { raw: { width: W, height: H, channels: 4 } };
  const al = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = 255;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = Math.min(H - 1, Math.max(0, y + dy)), xx = Math.min(W - 1, Math.max(0, x + dx));
      m = Math.min(m, data[(yy * W + xx) * 4 + 3]);
    }
    al[y * W + x] = m;
  }
  for (let p = 0; p < n; p++) data[p * 4 + 3] = al[p];
  const b = await sharp(data, raw).blur(sigma).raw().toBuffer();
  await sharp(b, raw).webp({ quality: 86, alphaQuality: 92 }).toFile(`${DIR}/${name}-still.webp`);
  console.log(`${name}-still.webp`, W, "x", H);
}
