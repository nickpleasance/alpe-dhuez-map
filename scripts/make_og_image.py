"""Compose public/og-image.jpg (1200x630 WhatsApp link preview) from a map capture.

The capture is a 1200x630-CSS-pixel screenshot of the map canvas (any device
pixel ratio). HTML pins aren't part of the WebGL canvas, so the apartment pin
is drawn here at its projected screen position.

    python scripts/make_og_image.py CAPTURE.png HOME_X HOME_Y

HOME_X / HOME_Y: map.project(home) in CSS pixels at capture time.
Uses Windows' Segoe UI fonts (Segoe UI Emoji for the pin emoji).
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "og-image.jpg"
W, H = 1200, 630
FONTS = Path("C:/Windows/Fonts")

ACCENT = (255, 176, 32)
PANEL = (43, 48, 56)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def main() -> None:
    capture, hx, hy = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
    img = Image.open(capture).convert("RGB").resize((W, H), Image.LANCZOS)

    # Soft dark band at the top for the title. Content is kept in the middle
    # 630 px too, since some chat apps crop previews to a square.
    shade = Image.new("L", (W, H), 0)
    sd = ImageDraw.Draw(shade)
    for y in range(230):
        sd.line([(0, y), (W, y)], fill=int(215 * (1 - y / 230) ** 1.4))
    img = Image.composite(Image.new("RGB", (W, H), PANEL), img, shade)

    d = ImageDraw.Draw(img)
    title = "Alpe d'Huez 2027"
    sub = "Our 3D ski map · tap a run to watch it"
    ft, fs = font("segoeuib.ttf", 76), font("seguisb.ttf", 34)
    tw = d.textlength(title, font=ft)
    d.text(((W - tw) / 2, 34), title, font=ft, fill=(255, 255, 255))
    sw = d.textlength(sub, font=fs)
    d.text(((W - sw) / 2, 128), sub, font=fs, fill=(232, 235, 239))

    # Apartment pin: amber disc with 🏠, white ring, pointer tail, label above.
    r = 30
    cx, cy = hx, hy - 14 - r  # tail tip sits on the point
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse([cx - r, cy - r + 6, cx + r, cy + r + 6], fill=(0, 0, 0, 150))
    img.paste(shadow.filter(ImageFilter.GaussianBlur(6)), (0, 0), shadow.filter(ImageFilter.GaussianBlur(6)))
    d = ImageDraw.Draw(img)
    d.polygon([(cx - 10, cy + r - 4), (cx + 10, cy + r - 4), (hx, hy)], fill=(255, 255, 255))
    d.ellipse([cx - r - 4, cy - r - 4, cx + r + 4, cy + r + 4], fill=(255, 255, 255))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=ACCENT)
    emoji = font("seguiemj.ttf", 34)
    d.text((cx, cy + 2), "🏠", font=emoji, anchor="mm", embedded_color=True)

    label = "Our apartment"
    fl = font("segoeuib.ttf", 26)
    lw = d.textlength(label, font=fl)
    ly = cy - r - 50
    d.rounded_rectangle([cx - lw / 2 - 16, ly, cx + lw / 2 + 16, ly + 40], radius=20, fill=ACCENT)
    d.text((cx, ly + 20), label, font=fl, anchor="mm", fill=PANEL)

    img.save(OUT, "JPEG", quality=84, optimize=True, progressive=True)
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
