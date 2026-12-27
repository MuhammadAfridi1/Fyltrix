"""Image conversion, resizing and compression, built on Pillow."""
import io
import os
import shutil

import pillow_heif
from PIL import Image, ImageCms, ImageColor, ImageOps, UnidentifiedImageError

from ..config import settings
from ..errors import UserError
from ..names import stem_of

pillow_heif.register_heif_opener()
Image.MAX_IMAGE_PIXELS = None  # checked in open_image, with a clearer message

READABLE = ("JPEG", "PNG", "WEBP", "BMP", "TIFF", "HEIF")  # MPO photos open through JPEG
KEYS = {"JPEG": "jpg", "MPO": "jpg", "PNG": "png", "WEBP": "webp", "BMP": "bmp", "TIFF": "tiff", "HEIF": "heic"}
SAVE = {"jpg": "JPEG", "png": "PNG", "webp": "WEBP", "bmp": "BMP", "tiff": "TIFF"}
QUALITY = {"high": 92, "balanced": 80, "small": 60}
MAX_SIDE = {"jpg": 65500, "webp": 16383}


def open_image(path: str) -> Image.Image:
    try:
        im = Image.open(path, formats=READABLE)
    except UnidentifiedImageError:
        raise UserError("This isn’t an image Fyltrix can read. Use JPG, PNG, WebP, BMP, TIFF or HEIC.", "unsupported")
    except (OSError, ValueError, SyntaxError, EOFError):
        raise UserError("This image is damaged and can’t be opened.", "damaged")
    check_size(*im.size)
    return im


def check_size(w: int, h: int) -> None:
    if w * h > settings.max_megapixels * 1_000_000:
        raise UserError(f"This image would be {w} × {h} pixels. The limit is {settings.max_megapixels} megapixels.", "too_large")


def load_pixels(im: Image.Image) -> None:
    try:
        im.load()
    except (OSError, ValueError, SyntaxError, EOFError, RuntimeError):
        raise UserError("This image is damaged or incomplete.", "damaged")


def has_alpha(im: Image.Image) -> bool:
    return im.mode in ("RGBA", "LA", "PA", "RGBa", "La") or "transparency" in im.info


def frame_count(im: Image.Image) -> int:
    return 1 if im.format in ("MPO", "HEIF") else getattr(im, "n_frames", 1)


def _to_srgb(im: Image.Image, ctx) -> Image.Image:
    """CMYK and Lab become ordinary RGB, using the image's own colour profile when it has one."""
    profile = im.info.get("icc_profile")
    if profile:
        try:
            out = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(profile)), ImageCms.createProfile("sRGB"), outputMode="RGB")
            out.info.pop("icc_profile", None)
            return out
        except (ImageCms.PyCMSError, OSError, ValueError):
            pass
    if ctx:
        ctx.warn("This image uses print colours without a usable colour profile, so colours may shift slightly.")
    out = im.convert("RGB")
    out.info.pop("icc_profile", None)
    return out


def _is_deep(im) -> bool:
    """True when the file stores 16 bits per colour. Pillow names the stored layout, such as "RGB;16B", in the tile's arguments."""
    for tile in getattr(im, "tile", None) or []:
        args = tile[3] if isinstance(tile[3], (tuple, list)) else (tile[3],)
        if any(isinstance(a, str) and ";16" in a for a in args):
            return True
    return False


def normalise(im: Image.Image, ctx=None, keep_deep: bool = False) -> Image.Image:
    """Upright pixels in L, LA, RGB or RGBA (or I;16 when keep_deep is set)."""
    deep = _is_deep(im)  # read before load(), which clears it
    load_pixels(im)
    im = ImageOps.exif_transpose(im)
    if im.mode in ("CMYK", "YCbCr", "LAB", "HSV"):
        return _to_srgb(im, ctx) if im.mode in ("CMYK", "LAB") else im.convert("RGB")
    if im.mode.startswith("I;16") or im.mode == "I":
        if keep_deep and im.mode == "I;16":
            return im
        wide = im.convert("I")
        out = wide.point(lambda v: v * (1 / 256)).convert("L")
        out.info = dict(im.info)
        if ctx:
            ctx.warn("This 16-bit image was saved with 8 bits per colour.")
        return out
    if im.mode == "F":
        raise UserError("This is a scientific floating-point image, which Fyltrix can’t convert.", "unsupported")
    if has_alpha(im):
        info = dict(im.info)
        im = im.convert("LA" if im.mode in ("LA", "La", "L") and "transparency" not in info else "RGBA")
        info.pop("transparency", None)
        im.info = info
    elif im.mode not in ("L", "RGB"):
        im = im.convert("L" if im.mode == "1" else "RGB")
    if deep and ctx:
        ctx.warn("This 16-bit image was saved with 8 bits per colour.")
    return im


def flatten(im: Image.Image, background: str) -> Image.Image:
    if im.mode not in ("RGBA", "LA"):
        return im
    rgba = im.convert("RGBA")
    base = Image.new("RGB", im.size, colour(background))
    base.paste(rgba, mask=rgba.getchannel("A"))
    if "icc_profile" in im.info:
        base.info["icc_profile"] = im.info["icc_profile"]
    return base


def colour(value: str) -> tuple:
    try:
        return ImageColor.getrgb(value)[:3]
    except (ValueError, AttributeError):
        raise UserError("That background colour isn’t valid.", "options")


def to_pixels(value: float, unit: str, dpi: int) -> int:
    per_inch = {"px": None, "in": 1, "cm": 2.54, "mm": 25.4}
    if unit not in per_inch:
        raise UserError("Unknown unit of measurement.", "options")
    return round(value) if unit == "px" else round(value / per_inch[unit] * dpi)


def resize(im: Image.Image, opt: dict, background: str, ctx) -> Image.Image:
    dpi = int(opt.get("dpi") or 300)
    unit = opt.get("unit", "px")
    w = to_pixels(float(opt["width"]), unit, dpi) if opt.get("width") else None
    h = to_pixels(float(opt["height"]), unit, dpi) if opt.get("height") else None
    if not w and not h:
        raise UserError("Enter a width or a height.", "options")
    w = w or max(1, round(im.width * h / im.height))
    h = h or max(1, round(im.height * w / im.width))
    if w < 1 or h < 1:
        raise UserError("The new size is too small.", "options")
    check_size(w, h)
    fit = opt.get("fit", "contain")
    lanczos = Image.Resampling.LANCZOS
    info = dict(im.info)
    source = im.size
    if fit == "stretch":
        out, scale = _scale(im, (w, h)), max(w / im.width, h / im.height)
    elif fit == "crop":
        out, scale = _premultiplied(im, lambda i: ImageOps.fit(i, (w, h), lanczos)), max(w / im.width, h / im.height)
    elif fit in ("contain", "pad"):
        scale = min(w / im.width, h / im.height)
        out = _scale(im, (max(1, round(im.width * scale)), max(1, round(im.height * scale))))
        if fit == "pad":
            canvas = Image.new("RGB", (w, h), colour(background))
            part = out.convert("RGBA")
            canvas.paste(part, ((w - out.width) // 2, (h - out.height) // 2), part)
            out = canvas
    else:
        raise UserError("Unknown way to fit the image.", "options")
    if scale > 1.05:
        ctx.warn(f"The original is only {source[0]} × {source[1]} pixels, so the enlarged image may look soft.")
    out.info = info
    if unit != "px":
        out.info["dpi"] = (dpi, dpi)
    return out


def _premultiplied(im, work):
    # Resizing plain RGBA lets hidden colours bleed into soft edges.
    if im.mode == "RGBA":
        return work(im.convert("RGBa")).convert("RGBA")
    if im.mode == "LA":
        return work(im.convert("RGBA").convert("RGBa")).convert("RGBA")
    return work(im)


def _scale(im, size):
    return _premultiplied(im, lambda i: i.resize(size, Image.Resampling.LANCZOS))


def _metadata(im: Image.Image, target: str, strip: bool) -> dict:
    """Colour profile and print size always stay. Camera, location and other private data only when asked."""
    out = {}
    info = im.info
    if info.get("icc_profile") and target != "bmp":
        out["icc_profile"] = info["icc_profile"]
    dpi = info.get("dpi")
    if dpi and target != "webp":
        try:
            if all(1 <= float(v) <= 10000 for v in dpi):
                out["dpi"] = tuple(float(v) for v in dpi)
        except (TypeError, ValueError):
            pass
    if not strip and target in ("jpg", "png", "webp"):
        exif = im.getexif()
        exif.pop(0x0112, None)  # the pixels are already upright
        if len(exif):
            out["exif"] = exif.tobytes()
    return out


def save_image(im: Image.Image, path: str, target: str, quality: str, strip: bool, lossy_png: bool = False) -> None:
    limit = MAX_SIDE.get(target)
    if limit and max(im.size) > limit:
        raise UserError(f"{target.upper()} images can’t be wider or taller than {limit} pixels. Choose PNG or a smaller size.", "too_large")
    extra = _metadata(im, target, strip)
    # A bare copy of the pixels, so nothing private travels along by accident.
    clean = Image.new(im.mode, im.size)
    clean.paste(im)
    q = QUALITY.get(quality)
    if q is None:
        raise UserError("Unknown quality setting.", "options")
    if target == "jpg":
        extra |= {"quality": q, "optimize": True, "progressive": True, "subsampling": 0 if quality == "high" else 2}
    elif target == "webp":
        extra |= {"quality": q, "method": 4}
    elif target == "png":
        if lossy_png and quality != "high":
            clean = clean.quantize(256 if quality == "balanced" else 64, method=Image.Quantize.FASTOCTREE)
        extra["optimize"] = True
    elif target == "tiff":
        extra["compression"] = "tiff_lzw"
    try:
        clean.save(path, SAVE[target], **extra)
    except (OSError, ValueError) as e:
        if "exif" not in extra:
            raise
        extra.pop("exif")  # some cameras write EXIF that is too big or malformed to copy
        clean.save(path, SAVE[target], **extra)
    with Image.open(path, formats=[SAVE[target]]) as check:
        check.load()
        if check.size != im.size:
            raise RuntimeError("saved image has the wrong size")


def preview(im: Image.Image, path: str, side: int = 900) -> None:
    small = im.copy()
    if small.mode not in ("RGB", "RGBA", "L", "LA"):
        small = normalise(small)
    small = _premultiplied(small, lambda i: (i.thumbnail((side, side)), i)[1])
    small.info = {k: v for k, v in small.info.items() if k == "icc_profile"}
    small.save(path, "WEBP", quality=82, **({"icc_profile": small.info["icc_profile"]} if "icc_profile" in small.info else {}))


def convert(ctx, inputs, options):
    source = inputs[0]
    im = open_image(source["path"])
    original = KEYS[im.format]
    frames = frame_count(im)
    if frames > 1:
        ctx.warn(f"This file has {frames} pages or frames. Only the first was converted.")
    target = options.get("format", "jpg")
    compress = options.get("mode") == "compress"
    if target == "same":
        target = original
        if original in ("heic", "bmp"):
            target = "jpg"
            ctx.warn(f"{original.upper()} files can’t be saved smaller, so this one became a JPG.")
    if target not in SAVE:
        raise UserError("Choose JPG, PNG, WebP, BMP or TIFF.", "options")
    background = options.get("background", "#ffffff")
    strip = options.get("stripMetadata", True)
    resizing = options.get("resize")
    pixels = normalise(im, ctx, keep_deep=target in ("png", "tiff") and not resizing)
    if not strip and target in ("tiff", "bmp"):
        ctx.warn(f"Camera data isn’t kept in {target.upper()} files.")
    before = pixels.size
    if resizing:
        pixels = resize(pixels, resizing, background, ctx)
    if target in ("jpg", "bmp"):
        pixels = flatten(pixels, background)
    if target == "webp" and pixels.mode == "LA":
        info = pixels.info
        pixels = pixels.convert("RGBA")
        pixels.info = info
    stem = stem_of(source["name"])
    out = ctx.new_output(f"{stem}.{target}")
    save_image(pixels, out, target, options.get("quality", "high"), strip, lossy_png=compress)
    if compress and os.path.getsize(out) >= os.path.getsize(source["path"]):
        if target == original and not strip and frames == 1:
            shutil.copyfile(source["path"], out)
        ctx.warn("This image is already compact, so it couldn’t be made smaller.")
    preview(pixels, os.path.join(ctx.out_dir, "preview.webp"))
    return {"width": pixels.width, "height": pixels.height, "before": list(before), "preview": True}
