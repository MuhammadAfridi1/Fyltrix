"""Builds real sample files in memory."""
import io

import pikepdf
import pillow_heif
from PIL import Image, ImageDraw

pillow_heif.register_heif_opener()


def picture(size=(640, 480), mode="RGB"):
    im = Image.linear_gradient("L").resize(size)
    im = Image.merge("RGB", (im, im.transpose(Image.Transpose.FLIP_LEFT_RIGHT), im.transpose(Image.Transpose.FLIP_TOP_BOTTOM)))
    ImageDraw.Draw(im).ellipse((40, 40, 200, 200), fill=(200, 30, 30))
    if mode == "RGBA":
        im = im.convert("RGBA")
        im.paste((0, 0, 0, 0), (0, 0, size[0] // 2, size[1]))
        return im
    return im.convert(mode)


def data(im, fmt, **kw):
    b = io.BytesIO()
    im.save(b, fmt, **kw)
    return b.getvalue()


def image_of(raw):
    im = Image.open(io.BytesIO(raw))
    im.load()
    return im


def pdf(pages=3, text="Page", encryption=None, picture_side=0, outline=False):
    """A digital PDF; page N holds real, extractable text and is 300+N points wide."""
    doc = pikepdf.new()
    font = doc.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica))
    for n in range(1, pages + 1):
        doc.add_blank_page(page_size=(300 + n, 400))
        page = doc.pages[-1]
        page.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=font))
        lines = [f"{text} number {n}", "The quick brown fox jumps over the lazy dog", "Invoice total for services rendered in March"]
        page.Contents = doc.make_stream(("BT /F1 12 Tf 20 360 Td " + " ".join(f"({l}) Tj 0 -20 Td" for l in lines) + " ET").encode())
    if picture_side:
        noise = Image.effect_noise((picture_side, picture_side), 60).convert("RGB")
        stream = doc.make_stream(data(noise, "JPEG", quality=98))
        stream.Type, stream.Subtype, stream.Filter = pikepdf.Name.XObject, pikepdf.Name.Image, pikepdf.Name.DCTDecode
        stream.Width = stream.Height = picture_side
        stream.BitsPerComponent, stream.ColorSpace = 8, pikepdf.Name.DeviceRGB
        page.Resources.XObject = pikepdf.Dictionary(Im0=stream)
        page.contents_add(b"q 200 0 0 200 20 20 cm /Im0 Do Q")
    if outline:
        with doc.open_outline() as o:
            o.root.append(pikepdf.OutlineItem("First", 0))
    b = io.BytesIO()
    doc.save(b, encryption=encryption or False)
    return b.getvalue()


def widths(raw, password=""):
    with pikepdf.open(io.BytesIO(raw), password=password) as p:
        return [int(x.mediabox[2]) for x in p.pages]
