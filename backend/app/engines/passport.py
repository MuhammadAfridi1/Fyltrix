"""Passport photo cropping and print sheets."""
import io
import os

import pikepdf
from PIL import Image, ImageDraw

from ..errors import UserError
from ..names import stem_of
from .images import flatten, normalise, open_image, preview

DPI = 300
PAPER = {"a4": (210, 297), "4x6": (101.6, 152.4), "5x7": (127, 177.8), "letter": (215.9, 279.4)}
MARGIN, GAP = 6, 3


def px(mm: float) -> int:
    return round(mm / 25.4 * DPI)


def crop_photo(im: Image.Image, crop: dict, size: tuple[int, int], ctx) -> Image.Image:
    """crop holds x, y, w, h as fractions of the upright picture."""
    x, y, w, h = (float(crop[k]) for k in "xywh")
    if not (w > 0 and h > 0 and -0.001 <= x and -0.001 <= y and x + w <= 1.001 and y + h <= 1.001):
        raise UserError("The crop goes outside the photo. Adjust it and try again.", "options")
    box = (max(0, x * im.width), max(0, y * im.height), min(im.width, (x + w) * im.width), min(im.height, (y + h) * im.height))
    ratio, wanted = (box[2] - box[0]) / (box[3] - box[1]), size[0] / size[1]
    if abs(ratio / wanted - 1) > 0.02:
        raise UserError("The crop doesn’t match the photo size. Reset it and try again.", "options")
    if (box[2] - box[0]) < size[0] * 0.8:
        ctx.warn("The cropped area is small, so the photo may look soft in print. Use a larger original if you can.")
    return im.resize(size, Image.Resampling.LANCZOS, box=box)


def layout(paper: tuple[float, float], photo: tuple[float, float]) -> tuple[tuple[float, float], int, int]:
    """Picks the paper direction that fits more photos. Returns paper size in mm, columns and rows."""
    best = None
    for pw, ph in (paper, paper[::-1]):
        cols = int((pw - 2 * MARGIN + GAP) // (photo[0] + GAP))
        rows = int((ph - 2 * MARGIN + GAP) // (photo[1] + GAP))
        if best is None or cols * rows > best[1] * best[2]:
            best = ((pw, ph), cols, rows)
    return best


def sheet(ctx, inputs, options):
    im = open_image(inputs[0]["path"])
    im = flatten(normalise(im, ctx), "#ffffff").convert("RGB")
    turn = int(options.get("rotate", 0)) % 360
    if turn:
        im = im.transpose({90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}[turn])
    stem = stem_of(inputs[0]["name"])
    icc = im.info.get("icc_profile")
    save = {"quality": 95, "subsampling": 0, **({"icc_profile": icc} if icc else {})}

    pixels = options.get("pixels")
    if pixels:
        photo = crop_photo(im, options["crop"], (int(pixels[0]), int(pixels[1])), ctx)
        photo.save(ctx.new_output(f"{stem}-photo.jpg"), "JPEG", **save)
        preview(photo, os.path.join(ctx.out_dir, "preview.webp"))
        return {"count": 1, "width": photo.width, "height": photo.height, "preview": True}

    w_mm, h_mm = float(options["widthMm"]), float(options["heightMm"])
    if not (10 <= w_mm <= 200 and 10 <= h_mm <= 200):
        raise UserError("The photo must be between 10 and 200 mm on each side.", "options")
    photo = crop_photo(im, options["crop"], (px(w_mm), px(h_mm)), ctx)
    paper = options.get("paper", "a4")
    if paper == "single":
        photo.save(ctx.new_output(f"{stem}-photo.jpg"), "JPEG", dpi=(DPI, DPI), **save)
        preview(photo, os.path.join(ctx.out_dir, "preview.webp"))
        return {"count": 1, "width": photo.width, "height": photo.height, "preview": True}
    if paper not in PAPER:
        raise UserError("Unknown paper size.", "options")
    size, cols, rows = layout(PAPER[paper], (w_mm, h_mm))
    fits = cols * rows
    if not fits:
        raise UserError("This photo is too large for that paper.", "options")
    count = min(max(1, int(options.get("copies", 8))), fits)
    if count < int(options.get("copies", 8)):
        ctx.warn(f"Only {fits} photos of this size fit on the sheet.")
    page = Image.new("RGB", (px(size[0]), px(size[1])), "white")
    draw = ImageDraw.Draw(page)
    left = (size[0] - (cols * w_mm + (cols - 1) * GAP)) / 2
    for n in range(count):
        c, r = n % cols, n // cols
        x, y = px(left + c * (w_mm + GAP)), px(MARGIN + r * (h_mm + GAP))
        page.paste(photo, (x, y))
        # Thin outline just outside the photo, as a cutting guide.
        draw.rectangle((x - 1, y - 1, x + photo.width, y + photo.height), outline="#b0b0b0")
    out = ctx.new_output(f"{stem}-sheet.{'jpg' if options.get('sheetFormat') == 'jpg' else 'pdf'}")
    if options.get("sheetFormat") == "jpg":
        page.save(out, "JPEG", dpi=(DPI, DPI), **save)
    else:
        from .pdf import add_image_page
        pdf = pikepdf.new()
        points = tuple(v / 25.4 * 72 for v in size)
        add_image_page(pdf, page, points, (0, 0, *points), lossless=False)
        pdf.Root.ViewerPreferences = pikepdf.Dictionary(PrintScaling=pikepdf.Name("/None"))
        pdf.save(out)
    preview(page, os.path.join(ctx.out_dir, "preview.webp"), 1200)
    return {"count": count, "fits": fits, "columns": cols, "rows": rows, "preview": True}
