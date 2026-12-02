"""Compose public/og-image.jpg (1200x630 WhatsApp link preview) from a map capture.

The capture is a screenshot of the map canvas at 1200x630 CSS pixels (any
device pixel ratio), with the UI hidden. The pins are drawn by the map itself
(GPU symbol layers), so they're already in the capture.

    python scripts/make_og_image.py CAPTURE.png

Layout: a deep-blue title band fading into the map at the top, and a small
"tap a run" tag bottom right. Everything important sits in the middle
630 px as well, since some chat apps crop previews to a square.
Uses Windows' Segoe UI fonts (Segoe UI Emoji for the emoji).
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "og-image.jpg"
W, H = 1200, 630
FONTS = Path("C:/Windows/Fonts")

NAVY = (16, 36, 66)
WHITE = (255, 255, 255)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def band(img: Image.Image, top: bool, height: int, strength: int, power: float, solid: int = 0) -> Image.Image:
    """Navy over the top (or bottom) `height` px: full strength for `solid` px, then fading out."""
    mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(mask)
    for i in range(height):
        y = i if top else H - 1 - i
        t = max(0.0, (i - solid) / (height - solid))
        md.line([(0, y), (W, y)], fill=int(strength * (1 - t) ** power))
    return Image.composite(Image.new("RGB", (W, H), NAVY), img, mask)


def main() -> None:
    img = Image.open(sys.argv[1]).convert("RGB").resize((W, H), Image.LANCZOS)
    img = band(img, top=True, height=290, strength=250, power=1.6, solid=150)
    d = ImageDraw.Draw(img)

    # Title with a soft shadow, then the subtitle.
    title = "Alpe d'Huez 2027"
    ft = font("segoeuib.ttf", 88)
    tw = d.textlength(title, font=ft)
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).text(((W - tw) / 2, 30), title, font=ft, fill=(0, 0, 0, 160))
    shadow = shadow.filter(ImageFilter.GaussianBlur(8))
    img.paste(shadow, (0, 4), shadow)
    d = ImageDraw.Draw(img)
    emoji = font("seguiemj.ttf", 64)
    ex = (W - tw) / 2 - 92
    d.text((ex, 46), "⛷️", font=emoji, embedded_color=True)
    d.text(((W - tw) / 2, 30), title, font=ft, fill=WHITE)

    sub = "Our 3D ski map: every run, the bars, and videos of the best runs"
    fs = font("seguisb.ttf", 30)
    sw = d.textlength(sub, font=fs)
    d.text(((W - sw) / 2, 140), sub, font=fs, fill=(214, 228, 245))

    # Bottom-right tag (outside the square crop's centre, so it can be lost).
    fc = font("segoeuib.ttf", 26)
    tag = "Tap a run to watch it"
    tw2 = d.textlength(tag, font=fc)
    x1, y1 = W - 28, H - 28
    x0, y0 = x1 - tw2 - 30 - 34, y1 - 50
    d.rounded_rectangle([x0, y0, x1, y1], radius=25, fill=NAVY)
    cx, cy = x0 + 30, (y0 + y1) / 2
    d.ellipse([cx - 13, cy - 13, cx + 13, cy + 13], fill=(224, 58, 47))
    d.polygon([(cx - 4, cy - 7), (cx - 4, cy + 7), (cx + 7, cy)], fill=WHITE)
    d.text((cx + 22, cy), tag, font=fc, anchor="lm", fill=WHITE)

    img.save(OUT, "JPEG", quality=86, optimize=True, progressive=True)
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
