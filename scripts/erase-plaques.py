# Paints out the brass plaques baked into the wing rooms (raw/rooms/<wing>.png -> <OUT>/<wing>.png), refilling each
# with the wall beside it, light-matched and feathered. Run: python3 scripts/erase-plaques.py raw/rooms-clean (needs numpy, Pillow)
import sys, numpy as np
from PIL import Image, ImageFilter
OUT = sys.argv[1]
ROOMS = {'renaissance': ([0.432,0.244,0.132,0.292],[0.746,0.244,0.132,0.293],0.709),
         'baroque': ([0.43,0.249,0.136,0.284],[0.735,0.25,0.132,0.282],0.712),
         'romanticism': ([0.43,0.219,0.135,0.304],[0.75,0.219,0.133,0.304],0.69),
         'expressionism': ([0.425,0.231,0.145,0.303],[0.73,0.23,0.144,0.304],0.7)}
def blur(a, r): return np.asarray(Image.fromarray(np.clip(a,0,255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(float)
for wing,(f1,f2,rail) in ROOMS.items():
    src = np.asarray(Image.open(f'raw/rooms/{wing}.png').convert('RGB')).astype(float); H, W, _ = src.shape
    lum = src @ [0.299,0.587,0.114]
    out = src.copy(); report = []
    for f in (f1,f2):
        xa, xb = int((f[0]-0.03)*W), int((f[0]+f[2]+0.03)*W)
        ya, yb = int((f[1]+f[3]+0.05)*H), int((rail-0.003)*H)      # below the frame's carving, above the rail
        face = (lum[ya:yb, xa:xb] > 140)                            # the pale brass face
        rows = np.where(face.sum(1) > face.shape[1]*0.3)[0]; cols = np.where(face.sum(0) > len(rows)*0.6)[0]
        x0, x1 = xa+cols.min()-9, xa+cols.max()+10                  # + the darker brass rim
        y0, y1 = ya+rows.min()-9, ya+rows.max()+15                  # + rim and its shadow below
        w, h, mid = x1-x0, y1-y0, (x0+x1)//2
        F = 10                                                      # feather width
        def patch(dst0, dst1, sx0):
            blk = src[y0-F:y1+F, sx0-F:sx0+(dst1-dst0)+F].copy()
            # match the light: the block's smooth brightness to the wall's smooth brightness around the hole
            here = np.concatenate([lum[y0-F:y0, dst0:dst1].ravel(), lum[y1:y1+F, dst0:dst1].ravel()])
            there = np.concatenate([lum[y0-F:y0, sx0:sx0+(dst1-dst0)].ravel(), lum[y1:y1+F, sx0:sx0+(dst1-dst0)].ravel()])
            blk *= here.mean() / max(there.mean(), 1)
            # feathered alpha: full inside the hole, fading over F px outside it
            hh, ww = blk.shape[:2]
            ay = np.minimum(np.arange(hh), np.arange(hh)[::-1]); ax = np.minimum(np.arange(ww), np.arange(ww)[::-1])
            a = np.clip(np.minimum.outer(ay, ax) / F, 0, 1)[..., None]
            region = out[y0-F:y1+F, dst0-F:dst1+F]
            out[y0-F:y1+F, dst0-F:dst1+F] = region * (1-a) + blk * a
        # left half from the wall just left of the plaque, right half from just right of it; the join is mid-plaque
        half = mid - x0 + 6
        patch(x0, mid + 6, x0 - half - 2*F)
        right_src = x1 + 2*F if x1 + 2*F + (x1 - mid + 6) + F < W - 4 else x0 - (x1 - mid + 6) - 2*F
        patch(mid - 6, x1, right_src)
        report.append((x0, y0, x1, y1))
    Image.fromarray(np.clip(out,0,255).astype(np.uint8)).save(f'{OUT}/{wing}.png')
    print(wing, report)
