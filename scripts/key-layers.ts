// Cuts the foyer's generated elements out of their chroma-green backgrounds.
// Run: node scripts/key-layers.ts   (reads raw/foyer/layer-*.png, writes public/foyer/layers/*.webp)
import { mkdirSync } from "node:fs";
import sharp from "sharp";

const OUT = "public/foyer/layers";
mkdirSync(OUT, { recursive: true });

// "Green" = how much greener a pixel is than its red/blue. Pure key green scores ~255.
const ramp = (x: number, lo: number, hi: number) => (x <= lo ? 0 : x >= hi ? 1 : ((x - lo) / (hi - lo)) ** 2 * (3 - (2 * (x - lo)) / (hi - lo)));
// Inside the painting, painted olive leaves stay well below this and are kept.
const CORE = [60, 140] as const;
// Near a cut edge (fine curls, feather tips, the holes between them) pixels are part key green,
// so a much lower bar applies there and any remaining green is pulled out.
const EDGE = [18, 80] as const;
const BAND = 7; // px from transparency that count as "near a cut edge"
const HAIR = [196, 128, 66]; // the cherub's mid-tone gold-brown curls
const HAIR_LUMA = 0.3 * HAIR[0] + 0.59 * HAIR[1] + 0.11 * HAIR[2];
const IVORY = [242, 234, 222]; // feathers, marble and pearls
const IVORY_LUMA = 0.3 * IVORY[0] + 0.59 * IVORY[1] + 0.11 * IVORY[2];

/** Marks every pixel within `r` px of a transparent one (separable square dilation). */
function nearTransparent(alpha: Uint8Array, w: number, h: number, r: number) {
  const row = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r) && !hit; k++) hit = alpha[y * w + k] < 128 ? 1 : 0;
      row[y * w + x] = hit;
    }
  for (let x = 0; x < w; x++)
    for (let y = 0; y < h; y++) {
      let hit = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r) && !hit; k++) hit = row[k * w + x];
      out[y * w + x] = hit;
    }
  return out;
}

// ---- Colour matching -------------------------------------------------------------------------------------------
// The middle-depth layers were painted later and came out hazier (lifted shadows, less contrast and saturation)
// than the cherub and side clusters. Each is matched to those three in Lab: the mean and spread of lightness and of
// both colour axes, measured over solid pixels only.
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
const finv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
function toLab(r8: number, g8: number, b8: number): [number, number, number] {
  const [R, G, B] = [lin(r8 / 255), lin(g8 / 255), lin(b8 / 255)];
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function fromLab(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const X = 0.95047 * finv(fy + a / 500), Y = finv(fy), Z = 1.08883 * finv(fy - b / 200);
  const rgb = [3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z];
  return rgb.map((c) => Math.max(0, Math.min(255, Math.round(255 * gam(Math.max(0, c)))))) as [number, number, number];
}
type Moments = { n: number; sum: number[]; sq: number[] };
const moments = (): Moments => ({ n: 0, sum: [0, 0, 0], sq: [0, 0, 0] });
function addMoments(m: Moments, data: Buffer, w: number, h: number) {
  for (let p = 0; p < w * h; p++) {
    if (data[p * 4 + 3] < 230) continue;
    const lab = toLab(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
    m.n++;
    for (let c = 0; c < 3; c++) (m.sum[c] += lab[c]), (m.sq[c] += lab[c] ** 2);
  }
}
const meanSd = (m: Moments) => m.sum.map((s, c) => [s / m.n, Math.sqrt(m.sq[c] / m.n - (s / m.n) ** 2)]);
const reference = moments(); // filled from the three original layers as they are processed
const MATCH = new Set(["bank", "midleft", "midright", "nearleft", "nearright"]);

// ---- The mirror's glass ------------------------------------------------------------------------------------
// The mirror in the right-hand cluster was painted with its own hot orange sunset, unlike the scene's sky, so it never
// read as a reflection. Its glass is cut out (made transparent) and the page shows the real, drifting sky behind it
// (app/page.tsx, "the mirror"), so the reflection always matches the sky and moves with its clouds. The glass: an
// oval left of the bust's profile (traced by hand: the lit face is too close to the clouds' colour to separate by
// colour), the foliage in front of it kept (traced by hand too). Coordinates are in the source image (raw/foyer/layer-right.png); the page uses the same oval.
export const MIRROR = { cx: 499, cy: 372, rx: 124, ry: 232 };
// The bust's outline as [y, x] in the source image: hair, brow, nose, lips, chin, the neck, then the drape.
const PROFILE: [number, number][] = [[0, 603], [158, 603], [170, 583], [185, 563], [200, 548], [215, 542], [240, 539], [300, 537], [330, 530], [352, 525], [365, 541], [380, 547], [405, 554], [418, 563], [428, 598], [435, 621], [510, 627], [525, 630], [545, 603], [575, 573], [600, 543], [620, 528], [700, 528]];
const profileX = (y: number) => {
  for (let i = 1; i < PROFILE.length; i++) {
    const [y0, x0] = PROFILE[i - 1], [y1, x1] = PROFILE[i];
    if (y <= y1) return x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
  }
  return PROFILE[PROFILE.length - 1][1];
};
// Foliage in front of the glass, traced by hand as [x, y] polygons in the source image (kept, not cut away).
const FOLIAGE: [number, number][][] = [
  [[565, 452], [598, 428], [635, 425], [639, 527], [588, 516], [573, 486]] /* neck foliage */,
  [[526, 572], [541, 535], [583, 511], [611, 518], [627, 530], [575, 561], [543, 578]] /* large leaf */,
  [[424, 603], [436, 558], [479, 546], [483, 576], [465, 605]] /* leaves at the bottom left */,
  [[484, 607], [491, 576], [513, 578], [513, 608]] /* rose bud */,
];
const inside = (x: number, y: number, poly: [number, number][]) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
const CLEAR = 0.5; // share of the painted reflection cleared away
async function clearGlass(data: Buffer, w: number, h: number) {
  const mask = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x, i = p * 4;
      // The glass is only partly cleared: about half of the painted reflection stays, so the mirror keeps its glow
      // and the drifting sky behind shows through it softly. Toward the frame it returns to the painting over the last
      // ~8 px, so the painted opening (not a perfect oval) never shaves the frame's inner gold rim.
      const e = Math.sqrt(((x - MIRROR.cx) / MIRROR.rx) ** 2 + ((y - MIRROR.cy) / MIRROR.ry) ** 2);
      const fade = Math.min(1, Math.max(0, (0.97 - e) / 0.05));
      const inOval = fade > 0;
      // Within the traced foliage, only the leaves stay: bright orange or pink is the painted sky between them.
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const skyish = r > g * 1.28 && 0.3 * r + 0.59 * g + 0.11 * b > 95;
      const foliage = FOLIAGE.some((f) => inside(x, y, f)) && !skyish;
      // Along the bust's outline (up to 10 px past the traced line), pixels clearly in the colours of the old painted
      // sunset hugging the face (much redder than the marble's warm shadows, or bluer) are cleared too, so no warm halo
      // shows against the new sky. The marble, lit or shaded, is never touched.
      const sunset = g < r * 0.71 || b > g * 1.02;
      const glass = x < profileX(y) - 2 || (x < profileX(y) + 10 && sunset);
      if (inOval && glass && !foliage && data[i + 3] > 0) mask[p] = Math.round(255 * CLEAR * fade * fade * (3 - 2 * fade));
    }
  const soft = await sharp(mask, { raw: { width: w, height: h, channels: 1 } }).blur(1.5).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < w * h; p++) data[p * 4 + 3] = Math.round(data[p * 4 + 3] * (1 - soft[p] / 255));
}

/** Removes pieces of a cut-out that stand more than `gap` px clear of its largest piece. */
function dropFloaters(data: Buffer, w: number, h: number, gap: number) {
  const label = new Int32Array(w * h), sizes = [0];
  for (let p0 = 0; p0 < w * h; p0++) {
    if (label[p0] || data[p0 * 4 + 3] < 128) continue;
    const id = sizes.length; let n = 0; const stack = [p0]; label[p0] = id;
    while (stack.length) {
      const p = stack.pop()!; n++;
      const x = p % w, y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
        if (q >= 0 && !label[q] && data[q * 4 + 3] >= 128) { label[q] = id; stack.push(q); }
    }
    sizes.push(n);
  }
  const main = sizes.indexOf(Math.max(...sizes.slice(1)));
  const notMain = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) notMain[p] = label[p] === main ? 0 : 255;
  const nearMain = nearTransparent(notMain, w, h, gap); // within `gap` px of the main piece
  const keep = new Set<number>([main]);
  for (let p = 0; p < w * h; p++) if (label[p] && nearMain[p]) keep.add(label[p]);
  for (let p = 0; p < w * h; p++) if (data[p * 4 + 3] && !keep.has(label[p]) && label[p]) data[p * 4 + 3] = 0;
  // faint edge pixels left around a dropped piece
  for (let p = 0; p < w * h; p++) if (!label[p] && data[p * 4 + 3] && !nearMain[p]) data[p * 4 + 3] = 0;
}

// [name, source, destination]
const JOBS: [string, string, string][] = [
  ["left", "raw/foyer/layer-left.png", `${OUT}/left.webp`],
  ["right", "raw/foyer/layer-right.png", `${OUT}/right.webp`],
  ["cherub", "raw/foyer/layer-cherub.png", `${OUT}/cherub.webp`],
  // Middle depth, behind the three above: a low flower bank and two taller flower cascades at the sides.
  ["bank", "raw/foyer/layer-bank.png", `${OUT}/bank.webp`],
  ["midleft", "raw/foyer/layer-midleft.png", `${OUT}/midleft.webp`],
  ["midright", "raw/foyer/layer-midright.png", `${OUT}/midright.webp`],
  // Closest to the camera: two small flower sprigs at the left and right edges, shown slightly out of focus.
  ["nearleft", "raw/foyer/layer-nearleft.png", `${OUT}/nearleft.webp`],
  ["nearright", "raw/foyer/layer-nearright.png", `${OUT}/nearright.webp`],
];
for (const [name, source, dest] of JOBS) {
  const { data, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const green = (i: number) => data[i + 1] - Math.max(data[i], data[i + 2]);

  const alpha = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) alpha[p] = Math.round(255 * (1 - ramp(green(p * 4), ...CORE)));
  // Seed the edge band from any noticeably green pixel, not just fully keyed ones: the gaps inside the curls are only part green.
  const seed = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) seed[p] = green(p * 4) > 25 ? 0 : 255;
  const edge = nearTransparent(seed, w, h, BAND);
  const hairBand = name === "cherub" ? nearTransparent(seed, w, h, 14) : edge; // curls carry green cast deeper in

  // The actual key colour, sampled from the corner (generators never paint exactly #00FF00).
  const K = [data[0], data[1], data[2]];
  const keyGreen = K[1] - Math.max(K[0], K[2]);

  for (let p = 0; p < w * h; p++) {
    const i = p * 4, g = green(i);
    let a = alpha[p] / 255;
    if (edge[p] && g > 0) {
      // Near a cut edge: the more green a pixel carries, the more transparent it becomes; wisps that are mostly
      // green disappear. Its remaining green is pulled down to the average of red and blue, which turns spill on
      // gold hair brown and on ivory feathers back to ivory, without pushing either toward orange.
      a = Math.min(a, 1 - Math.min(1, g / keyGreen) * 1.15, 1 - ramp(g, ...EDGE) * 0.6);
      if (a < 0.2) a = 0;
      const [r0, g0, b0] = [data[i], data[i + 1], data[i + 2]];
      const sat0 = (Math.max(r0, g0, b0) - Math.min(r0, g0, b0)) / Math.max(r0, g0, b0, 1);
      const luma0 = 0.3 * r0 + 0.59 * g0 + 0.11 * b0;
      // Bright pixels whose green is at or above their red are feathers in green-tinted light; gold hair is always redder.
      if (sat0 < 0.35 || (g0 >= r0 && luma0 > 150)) {
        // Near-neutral (ivory feathers, marble, pearls) with a green cast: back to ivory at the same brightness,
        // rather than letting the green removal leave them tan or peach.
        const k = luma0 / IVORY_LUMA;
        for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round(IVORY[c] * k));
      } else data[i + 1] = Math.min(g0, Math.round((r0 + b0) / 2));
    } else if (g > 30) data[i + 1] = Math.max(data[i], data[i + 2]);
    // Edge band: strands painted with a green cast (olive loops in the curls) are warmed back toward gold.
    {
      const [r, gg, b] = [data[i], data[i + 1], data[i + 2]];
      const sat = (Math.max(r, gg, b) - Math.min(r, gg, b)) / Math.max(r, gg, b, 1);
      if (edge[p] && gg > 0.85 * r && gg > b && sat > 0.32) data[i + 1] = Math.round(0.85 * r); // ivory is left alone
    }
    // Cherub's hair (top of that layer): edge strands that came out olive or khaki are recoloured onto the
    // hair's own gold-brown at the same brightness. Nothing is deleted here, so no holes open up in the edge.
    if (name === "cherub" && hairBand[p] && p / w < h * 0.45) {
      const [r, gg, b] = [data[i], data[i + 1], data[i + 2]];
      // Only olive / yellow-green tones (green close to or above red, both above blue). Ivory and pink feathers
      // have blue at or above green and are left exactly as painted.
      const sat = (Math.max(r, gg, b) - Math.min(r, gg, b)) / Math.max(r, gg, b, 1);
      const offTone = gg > 0.78 * r && gg > b * 1.08 && sat > 0.5; // olive strands are strongly saturated; peach-ivory feathers are not
      if (offTone) {
        const k = (0.3 * r + 0.59 * gg + 0.11 * b) / HAIR_LUMA;
        for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round(0.15 * data[i + c] + 0.85 * HAIR[c] * k));
      }
    }
    data[i + 3] = Math.round(a * 255);
  }
  // Feather: soften the cut edge inward (never outward, which would bring back key-coloured pixels).
  // Fine hair gets the most, so curls fade into the sky instead of ending in a hard, jagged line.
  const SMOOTH = new Set(["cherub", ...MATCH]); // the cherub and every flower layer get the clean, rounded cut
  const sigma = SMOOTH.has(name) ? 1.8 : 1.1;
  const solid = Buffer.alloc(w * h);
  for (let p = 0; p < w * h; p++) solid[p] = data[p * 4 + 3];
  if (SMOOTH.has(name)) {
    // Smooth contour: blur the cut-out shape and re-trace it with a soft threshold. Curls keep their
    // rounded outline, hair-thin wisps (which read as scratchy on the sky) fall away, and the edge has no
    // stair-steps. Applied to the hair and wings, easing out across the shoulders.
    const blurred = await sharp(solid, { raw: { width: w, height: h, channels: 1 } }).blur(2.6).extractChannel(0).raw().toBuffer();
    for (let p = 0; p < w * h; p++) {
      // The cherub: only its hair and wings (the top), easing out across the shoulders. Flowers: everywhere.
      const weight = name === "cherub" ? 1 - ramp(p / w / h, 0.4, 0.5) : 1;
      if (weight <= 0) break;
      const contour = 255 * ramp(blurred[p] / 255, 0.42, 0.72);
      solid[p] = Math.min(solid[p], Math.round(255 - weight * (255 - contour)));
    }
  }
  const soft = await sharp(solid, { raw: { width: w, height: h, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < w * h; p++) data[p * 4 + 3] = Math.min(solid[p], soft[p]);

  if (!MATCH.has(name)) addMoments(reference, data, w, h);
  else {
    const own = moments();
    addMoments(own, data, w, h);
    const [src, ref] = [meanSd(own), meanSd(reference)];
    for (let p = 0; p < w * h; p++) {
      if (!data[p * 4 + 3]) continue;
      const lab = toLab(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
      const out = fromLab(...(lab.map((v, c) => (v - src[c][0]) * (ref[c][1] / src[c][1]) + ref[c][0]) as [number, number, number]));
      for (let c = 0; c < 3; c++) data[p * 4 + c] = out[c];
    }
  }
  // The flower bank: a few blossom heads came out detached and floating in the sky; any fragment standing clear of
  // the bank's body (more than 20 px away) is dropped. (The sprig layers keep theirs: loose blossoms belong there.)
  if (name === "bank") dropFloaters(data, w, h, 20);
  // After its colours were counted into the reference, so the flower layers still match the painting as it was.
  if (name === "right") await clearGlass(data, w, h);
  await sharp(data, { raw: info }).trim({ threshold: 1 }).webp({ quality: 88, alphaQuality: 100 }).toFile(dest);
  const meta = await sharp(dest).metadata();
  console.log(name, `${meta.width}x${meta.height}`);
}

await sharp("raw/foyer/layer-sky.png").webp({ quality: 86 }).toFile(`${OUT}/sky.webp`);
console.log("sky done");
