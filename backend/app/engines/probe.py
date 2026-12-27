"""Finds out what a file really is from its contents, never from its name."""
import os
import zipfile

from ..errors import UserError

OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
NICE = {"jpg": "JPG", "png": "PNG", "webp": "WebP", "bmp": "BMP", "tiff": "TIFF", "heic": "HEIC"}
ALIASES = {"jpeg": "jpg", "jpe": "jpg", "jfif": "jpg", "tif": "tiff", "heif": "heic", "dib": "bmp"}


def probe(ctx, inputs, options):
    path, name = inputs[0]["path"], inputs[0]["name"]
    if os.path.getsize(path) == 0:
        raise UserError("This file is empty.", "empty")
    with open(path, "rb") as f:
        head = f.read(1024)
    thumb = os.path.join(ctx.out_dir, "preview.webp")
    if b"%PDF-" in head:
        return _pdf(path, thumb)
    if head.startswith(OLE):
        return _old_office(path)
    if head.startswith(b"PK\x03\x04"):
        return _office(path)
    return _image(ctx, path, name, thumb)


def _image(ctx, path, name, thumb):
    from .images import KEYS, frame_count, has_alpha, normalise, open_image, preview
    im = open_image(path)
    key = KEYS[im.format]
    frames, alpha = frame_count(im), has_alpha(im)
    pixels = normalise(im)
    preview(pixels, thumb)
    ext = name.rpartition(".")[2].lower()
    ext = ALIASES.get(ext, ext)
    note = f"This file is really a {NICE[key]}, whatever its name says." if ext in NICE and ext != key else None
    return {"kind": "image", "format": key, "width": pixels.width, "height": pixels.height, "alpha": alpha, "frames": frames, "note": note, "preview": True}


def _pdf(path, thumb):
    from .images import preview
    from .pdf import open_pdf
    import pypdfium2 as pdfium
    try:
        pdf = open_pdf({"path": path})
    except UserError as e:
        if e.code == "password":
            return {"kind": "pdf", "format": "pdf", "locked": True, "encrypted": True}
        raise
    pages, encrypted = len(pdf.pages), pdf.is_encrypted
    pdf.close()
    info = {"kind": "pdf", "format": "pdf", "pages": pages, "locked": False, "encrypted": encrypted}
    try:
        doc = pdfium.PdfDocument(path)
        doc.init_forms()
        info["scanned"] = is_scanned(doc)
        w, h = doc[0].get_size()
        preview(doc[0].render(scale=600 / max(w, h, 1)).to_pil().convert("RGB"), thumb)
        info["preview"] = True
    except pdfium.PdfiumError:
        raise UserError("This PDF is damaged and can’t be opened.", "damaged")
    return info


def is_scanned(doc) -> bool:
    """True when the first pages hold almost no real text."""
    count = min(len(doc), 10)
    letters = sum(len(doc[i].get_textpage().get_text_range().strip()) for i in range(count))
    return letters < 15 * count


def _office(path):
    try:
        with zipfile.ZipFile(path) as z:
            entries = z.infolist()
            names = {e.filename for e in entries}
            unpacked = sum(e.file_size for e in entries)
            packed = max(1, sum(e.compress_size for e in entries))
    except (zipfile.BadZipFile, OSError, ValueError):
        raise UserError("This file is damaged and can’t be opened.", "damaged")
    if len(entries) > 20000 or unpacked > 1500 * 1024 * 1024 or (unpacked > 100 * 1024 * 1024 and unpacked / packed > 150):
        raise UserError("This file expands to an unsafe size, so it was refused.", "unsafe")
    if "[Content_Types].xml" in names:
        for part, kind, ext in (("word/document.xml", "word", "docx"), ("xl/workbook.xml", "excel", "xlsx"), ("ppt/presentation.xml", "powerpoint", "pptx")):
            if part in names:
                macros = any(n.endswith("vbaProject.bin") for n in names)
                return {"kind": kind, "format": ext, "note": "This file contains macros. They are never run." if macros else None}
        if "xl/workbook.bin" in names:
            return {"kind": "excel", "format": "xlsb"}
    raise UserError("Fyltrix can’t read this type of file.", "unsupported")


def _old_office(path):
    with open(path, "rb") as f:
        data = f.read()
    has = lambda text: text.encode("utf-16-le") in data
    if has("EncryptedPackage"):
        raise UserError("This Office file has a password. Open it in Office, remove the password, then add it again.", "password")
    for stream, kind, ext in (("WordDocument", "word", "doc"), ("PowerPoint Document", "powerpoint", "ppt"), ("Workbook", "excel", "xls")):
        if has(stream):
            return {"kind": kind, "format": ext}
    raise UserError("Fyltrix can’t read this type of file.", "unsupported")
