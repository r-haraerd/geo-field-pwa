"""アプリのアイコンを public/ に作る（python3 scripts/make-icons.py、Pillow が必要）。地層と孔の図柄。"""
from pathlib import Path
from PIL import Image, ImageDraw
OUT = Path(__file__).resolve().parent.parent / 'public'
OUT.mkdir(exist_ok=True)
BG, LAYERS = '#26323f', ['#c9a36a', '#a8763f', '#7d8794', '#56616e']

def draw(size: int, scale: float) -> Image.Image:
    s = 1024
    im = Image.new('RGB', (s, s), BG)
    d = ImageDraw.Draw(im)
    w = h = int(s * scale)
    x0, y0 = (s - w) // 2, (s - h) // 2
    top = y0 + int(h * 0.24)
    bounds = [0, 0.26, 0.5, 0.76, 1]
    for c, a, b in zip(LAYERS, bounds, bounds[1:]):
        d.rectangle([x0, top + int((y0 + h - top) * a), x0 + w, top + int((y0 + h - top) * b)], fill=c)
    cx, r = s // 2, int(w * 0.10)
    d.rectangle([cx - r, y0, cx + r, y0 + int(h * 0.86)], fill='#ffffff')
    d.polygon([(cx - r, y0 + int(h * 0.86)), (cx + r, y0 + int(h * 0.86)), (cx, y0 + int(h * 0.97))], fill='#ffffff')
    for i in range(1, 6):
        y = y0 + int(h * (0.24 + i * 0.105))
        d.rectangle([cx - r, y, cx + r * 0.1, y + int(h * 0.018)], fill=BG)
    return im.resize((size, size), Image.LANCZOS)

draw(192, 0.78).save(OUT / 'icon-192.png')
draw(512, 0.78).save(OUT / 'icon-512.png')
draw(512, 0.58).save(OUT / 'icon-maskable-512.png')
draw(180, 0.74).save(OUT / 'apple-touch-icon.png')
draw(48, 0.9).save(OUT / 'favicon.png')
