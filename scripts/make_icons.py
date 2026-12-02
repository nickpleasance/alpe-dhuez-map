"""Draw the app icon: blue sky over snowy alpine peaks.

Writes public/apple-touch-icon.png (180), public/icon-192.png, public/icon-512.png
and public/icon.svg (tab favicon), all from the same 100x100 geometry.

    python scripts/make_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public"

SKY_TOP, SKY_BOTTOM = (42, 98, 212), (134, 189, 243)
SHAPES = [  # (fill, polygon in 0..100 units), painted in order
    ("#e6edf7", [(46, 88), (70, 50), (76, 56), (82, 48), (106, 88)]),  # back range, lit
    ("#aebfd8", [(82, 48), (106, 88), (84, 88), (80, 66)]),  # back range, shadow
    ("#ffffff", [(-6, 88), (22, 52), (28, 56), (42, 30), (58, 52), (64, 48), (90, 88)]),  # main peak, lit
    ("#c6d4e7", [(42, 30), (58, 52), (64, 48), (90, 88), (54, 88), (50, 64), (46, 46)]),  # main peak, shadow
    ("#f4f7fb", [(0, 86), (100, 86), (100, 100), (0, 100)]),  # snowfield
]


def png(size: int, path: Path) -> None:
    s = 4  # supersample for smooth edges
    n = size * s
    img = Image.new("RGB", (n, n))
    d = ImageDraw.Draw(img)
    for y in range(n):
        t = y / (n - 1)
        d.line([(0, y), (n, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(SKY_TOP, SKY_BOTTOM)))
    k = n / 100
    for fill, poly in SHAPES:
        d.polygon([(x * k, y * k) for x, y in poly], fill=fill)
    img.resize((size, size), Image.LANCZOS).save(path, optimize=True)


def svg(path: Path) -> None:
    hexc = lambda c: "#%02x%02x%02x" % c
    polys = "".join(
        f'<polygon fill="{fill}" points="{" ".join(f"{x},{y}" for x, y in poly)}"/>' for fill, poly in SHAPES
    )
    path.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
        f'<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{hexc(SKY_TOP)}"/>'
        f'<stop offset="1" stop-color="{hexc(SKY_BOTTOM)}"/></linearGradient>'
        '<clipPath id="c"><rect width="100" height="100" rx="22"/></clipPath></defs>'
        f'<g clip-path="url(#c)"><rect width="100" height="100" fill="url(#g)"/>{polys}</g></svg>\n',
        encoding="utf-8",
    )


if __name__ == "__main__":
    png(180, OUT / "apple-touch-icon.png")
    png(192, OUT / "icon-192.png")
    png(512, OUT / "icon-512.png")
    svg(OUT / "icon.svg")
    print("icons written to", OUT)
