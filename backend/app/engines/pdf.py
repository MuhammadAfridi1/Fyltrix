"""PDF tools. pikepdf (qpdf) edits files, PDFium draws pages."""
import io
import os
import re
import secrets
import shutil
import zlib

import pikepdf
import pypdfium2 as pdfium
from pikepdf import Name
from PIL import Image

from ..config import settings
from ..errors import UserError
from ..names import stem_of

DAMAGED = "This PDF is damaged and can’t be opened."


def open_pdf(source: dict, need: str | None = None) -> pikepdf.Pdf:
    """need: "edit" or "extract". A PDF that forbids this needs its owner password."""
    password = source.get("password") or ""
    try:
        pdf = pikepdf.open(source["path"], password=password)
    except pikepdf.PasswordError:
        raise UserError("That password isn’t right." if password else "This PDF is locked. Enter its password first.", "password")
    except (pikepdf.PdfError, OSError, ValueError):
        raise UserError(DAMAGED, "damaged")
    if len(pdf.pages) == 0:
        raise UserError("This PDF has no pages.", "damaged")
    if len(pdf.pages) > settings.max_pdf_pages:
        raise UserError(f"This PDF has {len(pdf.pages)} pages. The limit is {settings.max_pdf_pages}.", "too_large")
    if need and pdf.is_encrypted and not pdf.owner_password_matched:
        allowed = pdf.allow.extract if need == "extract" else (pdf.allow.modify_other and pdf.allow.modify_assembly)
        if not allowed:
            raise UserError("The author of this PDF has restricted it. Enter the owner password to continue.", "password")
    return pdf


def note_lost_parts(ctx, pdf: pikepdf.Pdf) -> None:
    root = pdf.Root
    if "/Outlines" in root and root.Outlines.get("/First") is not None:
        ctx.warn("Bookmarks from the original aren’t kept.")
    if "/AcroForm" in root and len(root.AcroForm.get("/Fields", [])):
        ctx.warn("Form fields may no longer be fillable in the result.")
    if pdf.is_encrypted:
        ctx.warn("The result isn’t password-protected.")


def save_pdf(pdf: pikepdf.Pdf, path: str, **extra) -> None:
    pages = len(pdf.pages)
    pdf.remove_unreferenced_resources()
    pdf.save(path, object_stream_mode=pikepdf.ObjectStreamMode.generate, **extra)
    if "encryption" not in extra:
        verify(path, pages)


def verify(path: str, pages: int | None = None, password: str | None = None) -> int:
    """Opens a finished PDF with a second, independent engine and draws its first page."""
    doc = pdfium.PdfDocument(path, password=password)
    try:
        if len(doc) == 0 or (pages is not None and len(doc) != pages):
            raise RuntimeError(f"expected {pages} pages, found {len(doc)}")
        doc[0].render(scale=0.2).close()
        return len(doc)
    finally:
        doc.close()


def parse_ranges(text: str, total: int) -> list[list[int]]:
    """"1-3, 5" becomes [[1, 2, 3], [5]]."""
    groups = []
    for part in re.split(r"[,;]", text or ""):
        part = part.strip()
        if not part:
            continue
        m = re.fullmatch(r"(\d+)(?:\s*[-–]\s*(\d+))?", part)
        if not m:
            raise UserError(f"“{part}” isn’t a page range. Use something like 1-3, 5.", "options")
        a, b = int(m[1]), int(m[2] or m[1])
        if a < 1 or b > total or a > b:
            raise UserError(f"“{part}” doesn’t fit this PDF, which has {total} pages.", "options")
        groups.append(list(range(a, b + 1)))
    if not groups:
        raise UserError("Enter the pages you want, such as 1-3, 5.", "options")
    return groups


def thumbs(ctx, inputs, options):
    open_pdf(inputs[0]).close()
    doc = pdfium.PdfDocument(inputs[0]["path"], password=inputs[0].get("password"))
    doc.init_forms()
    for i in range(len(doc)):
        page = doc[i]
        w, h = page.get_size()
        page.render(scale=min(260 / max(w, 1), 340 / max(h, 1))).to_pil().convert("RGB").save(ctx.new_output(f"{i + 1}.jpg"), "JPEG", quality=80)
        page.close()
        ctx.progress(i + 1, len(doc))
    return {"pages": len(doc)}


def merge(ctx, inputs, options):
    if len(inputs) < 2:
        raise UserError("Add at least two PDFs to merge.", "options")
    out = pikepdf.new()
    starts = []
    for n, source in enumerate(inputs):
        try:
            pdf = open_pdf(source, "edit")
        except UserError as e:
            raise UserError(f"{source['name']}: {e.message}", e.code)
        note_lost_parts(ctx, pdf)
        starts.append((stem_of(source["name"]), len(out.pages)))
        out.pages.extend(pdf.pages)
        ctx.progress(n + 1, len(inputs))
    with out.open_outline() as outline:
        outline.root.extend(pikepdf.OutlineItem(name, page) for name, page in starts)
    save_pdf(out, ctx.new_output("merged.pdf"))
    return {"pages": len(out.pages)}


def _pick(pdf: pikepdf.Pdf, chosen: list[tuple[int, int]]) -> pikepdf.Pdf:
    # Built as a new file, so removed pages are really gone from it.
    out = pikepdf.new()
    for number, turn in chosen:
        out.pages.append(pdf.pages[number - 1])
        if turn:
            out.pages[-1].rotate(turn, relative=True)
    for key in ("/Title", "/Author", "/Subject", "/Keywords"):
        if key in pdf.docinfo:
            out.docinfo[key] = str(pdf.docinfo[key])
    return out


def pages(ctx, inputs, options):
    pdf = open_pdf(inputs[0], "edit")
    chosen = []
    for p in options.get("pages") or []:
        number, turn = int(p["page"]), int(p.get("rotate", 0)) % 360
        if not 1 <= number <= len(pdf.pages) or turn % 90:
            raise UserError("The page list doesn’t match this PDF. Load it again.", "options")
        chosen.append((number, turn))
    if not chosen:
        raise UserError("Keep at least one page.", "options")
    note_lost_parts(ctx, pdf)
    save_pdf(_pick(pdf, chosen), ctx.new_output(f"{stem_of(inputs[0]['name'])}-edited.pdf"))
    return {"pages": len(chosen)}


def split(ctx, inputs, options):
    pdf = open_pdf(inputs[0], "edit")
    total = len(pdf.pages)
    mode = options.get("mode", "each")
    if mode == "each":
        groups = [[n] for n in range(1, total + 1)]
    elif mode == "every":
        step = int(options.get("every") or 0)
        if step < 1:
            raise UserError("Enter how many pages each file should have.", "options")
        groups = [list(range(a, min(a + step, total + 1))) for a in range(1, total + 1, step)]
    else:
        groups = parse_ranges(options.get("ranges", ""), total)
    if len(groups) == 1 and len(groups[0]) == total:
        raise UserError("These settings keep the PDF in one piece, so there’s nothing to split.", "options")
    note_lost_parts(ctx, pdf)
    stem, digits = stem_of(inputs[0]["name"]), len(str(total))
    for n, group in enumerate(groups):
        label = str(group[0]).zfill(digits) + (f"-{str(group[-1]).zfill(digits)}" if len(group) > 1 else "")
        save_pdf(_pick(pdf, [(p, 0) for p in group]), ctx.new_output(f"{stem}-page-{label}.pdf"))
        ctx.progress(n + 1, len(groups))
    return {"files": len(groups)}


LEVELS = {"high": (2400, 85), "balanced": (1600, 75), "small": (1100, 55)}


def _shrink(pdf, obj, side: int, quality: int) -> bool:
    if obj.get("/ImageMask") or "/Decode" in obj or isinstance(obj.get("/Mask"), pikepdf.Array):
        return False
    if int(obj.get("/BitsPerComponent", 8)) != 8 or int(obj.Width) * int(obj.Height) < 10_000:
        return False
    before = len(obj.read_raw_bytes())
    im = pikepdf.PdfImage(obj).as_pil_image()
    if im.mode not in ("RGB", "L"):
        return False
    channels = 3 if im.mode == "RGB" else 1
    im.thumbnail((side, side), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    clean = Image.new(im.mode, im.size)
    clean.paste(im)
    clean.save(buffer, "JPEG", quality=quality, optimize=True)
    if buffer.tell() >= before * 0.95:
        return False
    space = obj.get("/ColorSpace")
    obj.write(buffer.getvalue(), filter=Name.DCTDecode)
    if "/DecodeParms" in obj:
        del obj["/DecodeParms"]
    obj.Width, obj.Height, obj.BitsPerComponent = im.width, im.height, 8
    keep = isinstance(space, pikepdf.Array) and space[0] == Name.ICCBased and int(space[1].N) == channels
    if not keep:
        obj.ColorSpace = Name.DeviceRGB if channels == 3 else Name.DeviceGray
    return True


def compress(ctx, inputs, options):
    source = inputs[0]
    pdf = open_pdf(source, "edit")
    if any("/ByteRange" in o for o in pdf.objects if isinstance(o, pikepdf.Dictionary)):
        ctx.warn("This PDF was digitally signed. The signature isn’t valid in the smaller copy.")
    if pdf.is_encrypted:
        ctx.warn("The result isn’t password-protected.")
    if options.get("quality", "balanced") not in LEVELS:
        raise UserError("Unknown quality setting.", "options")
    side, quality = LEVELS[options.get("quality", "balanced")]
    images = [o for o in pdf.objects if isinstance(o, pikepdf.Stream) and o.get("/Subtype") == Name.Image]
    masks = {o.SMask.objgen for o in images if "/SMask" in o}
    for n, obj in enumerate(images):
        if obj.objgen not in masks:
            try:
                _shrink(pdf, obj, side, quality)
            except Exception:  # an unusual image stays exactly as it was
                pass
        ctx.progress(n + 1, len(images))
    out = ctx.new_output(f"{stem_of(source['name'])}-compressed.pdf")
    save_pdf(pdf, out, compress_streams=True, recompress_flate=True)
    if os.path.getsize(out) >= os.path.getsize(source["path"]) and not pdf.is_encrypted:
        shutil.copyfile(source["path"], out)
        ctx.warn("This PDF is already compact, so it couldn’t be made smaller.")
    return {"pages": len(pdf.pages)}


def protect(ctx, inputs, options):
    password = options.get("newPassword") or ""
    if len(password) < 4:
        raise UserError("Use a password with at least 4 characters.", "options")
    if len(password.encode()) > 127:
        raise UserError("That password is too long.", "options")
    pdf = open_pdf(inputs[0], "edit")
    out = ctx.new_output(f"{stem_of(inputs[0]['name'])}-protected.pdf")
    save_pdf(pdf, out, encryption=pikepdf.Encryption(user=password, owner=password, R=6))
    verify(out, len(pdf.pages), password)
    return {"pages": len(pdf.pages)}


def unlock(ctx, inputs, options):
    pdf = open_pdf(inputs[0], "edit")
    if not pdf.is_encrypted:
        raise UserError("This PDF has no password, so there’s nothing to remove.", "options")
    save_pdf(pdf, ctx.new_output(f"{stem_of(inputs[0]['name'])}-unlocked.pdf"), )
    return {"pages": len(pdf.pages)}


def to_images(ctx, inputs, options):
    pdf = open_pdf(inputs[0], "extract")
    total = len(pdf.pages)
    pdf.close()
    target = options.get("format", "jpg")
    if target not in ("jpg", "png"):
        raise UserError("Choose JPG or PNG.", "options")
    dpi = int(options.get("dpi", 200))
    if not 50 <= dpi <= 600:
        raise UserError("Choose a resolution between 50 and 600 DPI.", "options")
    chosen = [p for g in parse_ranges(options["ranges"], total) for p in g] if options.get("ranges") else range(1, total + 1)
    chosen = list(dict.fromkeys(chosen))
    doc = pdfium.PdfDocument(inputs[0]["path"], password=inputs[0].get("password"))
    doc.init_forms()
    stem, digits = stem_of(inputs[0]["name"]), len(str(total))
    for n, number in enumerate(chosen):
        page = doc[number - 1]
        w, h = page.get_size()
        scale = dpi / 72
        most = min(settings.max_megapixels, 80) * 1_000_000
        if w * h * scale * scale > most:
            scale = (most / (w * h)) ** 0.5
            ctx.warn("Very large pages were saved at a lower resolution.")
        im = page.render(scale=scale).to_pil().convert("RGB")
        page.close()
        name = f"{stem}-page-{str(number).zfill(digits)}.{target}"
        actual = round(scale * 72)
        if target == "jpg":
            im.save(ctx.new_output(name), "JPEG", quality=92, subsampling=0, dpi=(actual, actual))
        else:
            im.save(ctx.new_output(name), "PNG", dpi=(actual, actual))
        ctx.progress(n + 1, len(chosen))
    return {"files": len(chosen)}


def add_image_page(pdf, im: Image.Image, page_size, box, lossless: bool) -> None:
    """Adds a page (size in points) with the picture drawn at box = (x, y, width, height)."""
    if lossless:
        stream = pikepdf.Stream(pdf, zlib.compress(im.tobytes(), 6))
        stream.Filter = Name.FlateDecode
    else:
        buffer = io.BytesIO()
        clean = Image.new(im.mode, im.size)
        clean.paste(im)
        clean.save(buffer, "JPEG", quality=94, subsampling=0)
        stream = pikepdf.Stream(pdf, buffer.getvalue())
        stream.Filter = Name.DCTDecode
    stream.Type, stream.Subtype = Name.XObject, Name.Image
    stream.Width, stream.Height, stream.BitsPerComponent = im.width, im.height, 8
    icc = im.info.get("icc_profile")
    if icc:
        profile = pikepdf.Stream(pdf, icc)
        profile.N = len(im.getbands())
        stream.ColorSpace = pikepdf.Array([Name.ICCBased, pdf.make_indirect(profile)])
    else:
        stream.ColorSpace = Name.DeviceRGB if im.mode == "RGB" else Name.DeviceGray
    pdf.add_blank_page(page_size=page_size)
    page = pdf.pages[-1]
    page.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(Im0=pdf.make_indirect(stream)))
    x, y, w, h = box
    page.Contents = pdf.make_stream(f"q {w:.4f} 0 0 {h:.4f} {x:.4f} {y:.4f} cm /Im0 Do Q".encode())


def from_images(ctx, inputs, options):
    from .images import flatten, frame_count, normalise, open_image
    pdf = pikepdf.new()
    paper = {"a4": (595.276, 841.89), "letter": (612, 792), "fit": None}
    if options.get("paper", "a4") not in paper:
        raise UserError("Unknown paper size.", "options")
    size = paper[options.get("paper", "a4")]
    margin = 0 if options.get("margin") is False else 28.35
    for n, source in enumerate(inputs):
        try:
            im = open_image(source["path"])
            if frame_count(im) > 1:
                ctx.warn(f"{source['name']} has several pages. Only the first was used.")
            lossless = im.format in ("PNG", "BMP")
            im = flatten(normalise(im, ctx), "#ffffff")
        except UserError as e:
            raise UserError(f"{source['name']}: {e.message}", e.code)
        if size is None:
            scale = min(0.48, 14000 / max(im.size))  # 150 DPI, within the PDF page size limit
            page_size = (max(3, im.width * scale), max(3, im.height * scale))
            box = (0, 0, *page_size)
        else:
            page_size = size[::-1] if im.width > im.height else size
            room = (page_size[0] - 2 * margin, page_size[1] - 2 * margin)
            scale = min(room[0] / im.width, room[1] / im.height)
            w, h = im.width * scale, im.height * scale
            box = ((page_size[0] - w) / 2, (page_size[1] - h) / 2, w, h)
        add_image_page(pdf, im, page_size, box, lossless)
        ctx.progress(n + 1, len(inputs))
    name = f"{stem_of(inputs[0]['name'])}.pdf" if len(inputs) == 1 else "images.pdf"
    save_pdf(pdf, ctx.new_output(name))
    return {"pages": len(pdf.pages)}
