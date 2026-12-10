#!/usr/bin/env python3
"""A shop's dish photo -> the transparent art layer the QR poster template lays on its blue.

One command per shop, and the same command again when the owner sends a better photo:

    python3 scripts/poster-dish.py --photo public/categories/hero-platter.jpg \
        --out public/images/poster/<shop>-dish.png

What it does, in order:
  1. cuts the studio background off the photo (threshold, close, flood fill from the frame,
     keep the biggest blob, feather the edge) - no black backdrop, no speckles;
  2. lays a warm amber glow under the dish and a soft contact shadow cast by the dish's own
     silhouette, both as alpha, so they blend with whatever the poster puts behind them;
  3. writes one RGBA PNG the size of the poster's own art board, transparent everywhere
     except the dish, its glow and its shadow. The poster draws it at 0,0 and needs to know
     nothing about it.

The placement width is the only number that changes the look; the poster prints it at
250 ppi and up to 1265 px wide on A4 at 300 ppi before it starts to soften.
"""
from PIL import Image, ImageDraw, ImageFilter
import numpy as np
from collections import deque
import argparse

ART_W, ART_H = 2480, 3508
DISH_W = 1260
CX, CY = ART_W // 2, 930
AMBER = (242, 163, 60)


def cutout(path: str) -> Image.Image:
    im = Image.open(path).convert('RGB')
    a = np.asarray(im).astype(np.float32)
    lum = a.max(axis=2) / 255.0
    h, w = lum.shape

    m = (lum > 0.30).astype(np.uint8) * 255
    m = np.asarray(Image.fromarray(m, 'L').filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))) > 127

    bg = np.zeros((h, w), bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if not m[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if not m[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not m[ny, nx] and not bg[ny, nx]:
                bg[ny, nx] = True
                q.append((ny, nx))
    fg = ~bg

    seen = np.zeros((h, w), bool)
    best, best_n = None, 0
    for y in range(0, h, 3):
        for x in range(0, w, 3):
            if fg[y, x] and not seen[y, x]:
                comp, q = [], deque([(y, x)])
                seen[y, x] = True
                while q:
                    cy, cx = q.popleft()
                    comp.append((cy, cx))
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and fg[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True
                            q.append((ny, nx))
                if len(comp) > best_n:
                    best_n, best = len(comp), comp
    keep = np.zeros((h, w), bool)
    for cy, cx in best:
        keep[cy, cx] = True

    alpha = Image.fromarray((keep * 255).astype(np.uint8), 'L')
    alpha = alpha.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.4))
    out = im.convert('RGBA')
    out.putalpha(alpha)
    return out.crop(out.getbbox())


def art_layer(photo: str, width: int = DISH_W) -> Image.Image:
    dish = cutout(photo)
    dh = int(width * dish.size[1] / dish.size[0])
    dish = dish.resize((width, dh), Image.LANCZOS)
    box = (CX - width // 2, CY - dh // 2)

    layer = Image.new('RGBA', (ART_W, ART_H), (0, 0, 0, 0))

    glow = Image.new('RGBA', (ART_W, ART_H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for r in range(int(width * 0.85), int(width * 0.25), -40):
        gd.ellipse([CX - r, CY - int(r * 0.72), CX + r, CY + int(r * 0.72)], fill=AMBER + (6,))
    layer = Image.alpha_composite(layer, glow.filter(ImageFilter.GaussianBlur(80)))

    sil = Image.new('RGBA', (ART_W, ART_H), (0, 0, 0, 0))
    sil.paste(Image.new('RGBA', dish.size, (0, 0, 40, 255)), box, dish)
    sil = sil.filter(ImageFilter.GaussianBlur(40))
    shadow = Image.new('RGBA', (ART_W, ART_H), (0, 0, 0, 0))
    shadow.paste(sil, (0, 46), sil)
    layer = Image.alpha_composite(layer, shadow)

    layer.paste(dish, box, dish)
    return layer


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--photo', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--width', type=int, default=DISH_W)
    args = ap.parse_args()
    layer = art_layer(args.photo, args.width)
    # the layer is transparent everywhere the glow and the shadow do not reach, so it is
    # cropped to its own ink; the poster draws it back at the offset printed here
    box = layer.getbbox()
    layer = layer.crop(box)
    layer.save(args.out, optimize=True)
    print(f'{args.out} {layer.size[0]}x{layer.size[1]} at x={box[0]} y={box[1]} placed {args.width}px wide, centre ({CX},{CY})')


if __name__ == '__main__':
    main()
