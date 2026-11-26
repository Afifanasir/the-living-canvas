# Evens out the light along each side of the carved frame (public/frames/frame-source.webp), keeping all carving detail.
# The frame is drawn as a 9-slice border that repeats its side runs along long paintings; with the original side-light,
# each repeat ended darker or lighter than the next began, which showed as a two-tone break.
# Each side is corrected along its own length (rows for the left and right sides, columns for the top and bottom),
# smoothly, so ornaments keep their own light and shade. Output: public/frames/frame-source-v2.webp.
# Run: python3 scripts/even-frame.py (numpy, Pillow)
import json
import numpy as np
from PIL import Image

a = np.asarray(Image.open("raw/frames/frame-source-original.webp").convert("RGBA")).astype(float)
H, W = a.shape[:2]
g = json.load(open("lib/frame-geometry.json"))
T, B, L, R = g["rail"]["t"], g["rail"]["b"], g["rail"]["l"], g["rail"]["r"]
lum = a[..., :3] @ [0.299, 0.587, 0.114]
solid = a[..., 3] > 230

def smooth(v, sigma):
    k = np.exp(-0.5 * (np.arange(-3 * sigma, 3 * sigma + 1) / sigma) ** 2); k /= k.sum()
    p = np.pad(v, 3 * sigma, mode="edge")
    return np.convolve(p, k, mode="valid")

def profile(band, axis):  # mean brightness of the carving along one side
    m = np.where(solid[band], lum[band], np.nan)
    return np.nan_to_num(np.nanmean(m, axis=axis), nan=np.nanmean(m))

target = lum[solid].mean()
S = 90  # wider than a single ornament
gL = target / smooth(profile(np.s_[:, :L], 1), S)        # per row
gR = target / smooth(profile(np.s_[:, W - R:], 1), S)
gT = target / smooth(profile(np.s_[:T, :], 0), S)        # per column
gB = target / smooth(profile(np.s_[H - B:, :], 0), S)

gain = np.ones((H, W))
ys, xs = np.mgrid[0:H, 0:W]
# Blend the four sides' corrections by nearness, so corners (which belong to two sides) take both.
wl, wr = np.clip(1 - xs / L, 0, 1) + 1e-6, np.clip(1 - (W - 1 - xs) / R, 0, 1) + 1e-6
wt, wb = np.clip(1 - ys / T, 0, 1) + 1e-6, np.clip(1 - (H - 1 - ys) / B, 0, 1) + 1e-6
num = wl * np.log(gL)[:, None] + wr * np.log(gR)[:, None] + wt * np.log(gT)[None, :] + wb * np.log(gB)[None, :]
gain = np.exp(num / (wl + wr + wt + wb))
gain = np.clip(gain, 0.7, 1.45)
out = a.copy()
out[..., :3] = np.clip(a[..., :3] * gain[..., None], 0, 255)
Image.fromarray(out.round().astype(np.uint8), "RGBA").save("public/frames/frame-source-v2.webp", quality=92)

for name, im in (("before", a), ("after", out)):
    Lm = im[..., :3] @ [0.299, 0.587, 0.114]; s = im[..., 3] > 230
    side = [Lm[y0:y0 + 80, 20:140][s[y0:y0 + 80, 20:140]].mean() for y0 in range(240, 1000, 120)]
    top = [Lm[20:140, x0:x0 + 80][s[20:140, x0:x0 + 80]].mean() for x0 in range(240, 900, 110)]
    print(f"{name:6s} left side top→bottom {[round(v) for v in side]}   top side left→right {[round(v) for v in top]}")
