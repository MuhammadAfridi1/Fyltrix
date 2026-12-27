import io

import pytest
from PIL import Image, ImageCms

from samples import data, image_of, picture

FORMATS = {"jpg": "JPEG", "png": "PNG", "webp": "WEBP", "bmp": "BMP", "tiff": "TIFF"}


@pytest.mark.parametrize("source", ["jpg", "png", "webp", "bmp", "tiff", "heic"])
def test_every_conversion(api, source):
    pic = picture()
    raw = data(pic, {**FORMATS, "heic": "HEIF"}[source], **({"quality": 95} if source in ("jpg", "webp", "heic") else {}))
    f = api.add(f"été photo.{source}", raw)
    assert (f["kind"], f["format"], f["width"], f["height"]) == ("image", source, 640, 480)
    for target, name in FORMATS.items():
        job = api.one("image.convert", [f], {"format": target})
        out = image_of(api.output(job))
        assert out.format == name and out.size == (640, 480)
        assert job["outputs"][0]["name"] == f"été photo.{target}"
        got, want = out.convert("RGB").getpixel((320, 300)), pic.getpixel((320, 300))
        assert max(abs(a - b) for a, b in zip(got, want)) < 14


def test_transparency_kept_or_filled(api):
    f = api.add("logo.png", data(picture(mode="RGBA"), "PNG"))
    assert f["alpha"]
    for target in ("png", "webp", "tiff"):
        out = image_of(api.output(api.one("image.convert", [f], {"format": target}))).convert("RGBA")
        assert out.getpixel((10, 10))[3] == 0 and out.getpixel((600, 10))[3] == 255
    for target in ("jpg", "bmp"):
        out = image_of(api.output(api.one("image.convert", [f], {"format": target, "background": "#00ff00"})))
        r, g, b = out.convert("RGB").getpixel((10, 10))
        assert r < 10 and g > 245 and b < 10


def test_palette_transparency(api):
    im = Image.new("P", (20, 20), 0)
    im.putpalette([255, 0, 0, 0, 0, 255] + [0] * 762)
    im.paste(1, (10, 0, 20, 20))
    f = api.add("p.png", data(im, "PNG", transparency=0))
    out = image_of(api.output(api.one("image.convert", [f], {"format": "webp"}))).convert("RGBA")
    assert out.getpixel((2, 2))[3] == 0 and out.getpixel((15, 2))[3] == 255


def exif_jpeg():
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x010F] = "SecretCam"
    exif.get_ifd(0x8825)[1] = "N"
    return data(picture(), "JPEG", exif=exif, dpi=(240, 240), comment=b"private note",
                icc_profile=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())


@pytest.mark.parametrize("target", list(FORMATS))
def test_orientation_and_privacy(api, target):
    f = api.add("phone.jpg", exif_jpeg())
    assert (f["width"], f["height"]) == (480, 640)
    raw = api.output(api.one("image.convert", [f], {"format": target, "stripMetadata": True}))
    out = image_of(raw)
    assert out.size == (480, 640) and out.getexif().get(0x0112, 1) == 1
    assert b"SecretCam" not in raw and b"private note" not in raw
    if target != "bmp":
        assert out.info.get("icc_profile")
    if target in ("jpg", "png", "tiff"):
        assert round(float(out.info["dpi"][0])) == 240


@pytest.mark.parametrize("target", ["jpg", "png", "webp"])
def test_metadata_can_be_kept(api, target):
    f = api.add("phone.jpg", exif_jpeg())
    out = image_of(api.output(api.one("image.convert", [f], {"format": target, "stripMetadata": False})))
    assert out.getexif()[0x010F] == "SecretCam" and 0x0112 not in out.getexif() and out.size == (480, 640)


def test_cmyk_and_16_bit(api):
    f = api.add("print.jpg", data(Image.new("CMYK", (50, 50), (0, 255, 255, 0)), "JPEG"))
    r, g, b = image_of(api.output(api.one("image.convert", [f], {"format": "png"}))).getpixel((5, 5))
    assert r > 200 and g < 60 and b < 60
    deep = Image.new("I;16", (50, 50), 32768)
    f = api.add("deep.png", data(deep, "PNG"))
    job = api.one("image.convert", [f], {"format": "jpg"})
    assert abs(image_of(api.output(job)).getpixel((5, 5)) - 128) <= 2 and any("16-bit" in w for w in job["warnings"])
    assert image_of(api.output(api.one("image.convert", [f], {"format": "png"}))).getpixel((5, 5)) == 32768


@pytest.mark.parametrize("fit,size", [("contain", (300, 225)), ("crop", (300, 300)), ("stretch", (300, 300)), ("pad", (300, 300))])
def test_resize(api, fit, size):
    f = api.add("a.jpg", data(picture(), "JPEG"))
    job = api.one("image.convert", [f], {"format": "same", "background": "#0000ff", "resize": {"width": 300, "height": 300, "fit": fit}})
    out = image_of(api.output(job))
    assert out.size == size and out.format == "JPEG"
    if fit == "pad":
        assert out.getpixel((150, 5))[2] > 240 and out.getpixel((150, 5))[0] < 20


def test_resize_units_and_enlarging(api):
    f = api.add("a.png", data(picture(), "PNG"))
    job = api.one("image.convert", [f], {"format": "png", "resize": {"width": 210, "height": 297, "unit": "mm", "dpi": 300, "fit": "pad"}})
    out = image_of(api.output(job))
    assert out.size == (2480, 3508) and round(float(out.info["dpi"][0])) == 300
    assert any("soft" in w for w in job["warnings"])
    assert image_of(api.output(api.one("image.convert", [f], {"format": "png", "resize": {"width": 320}}))).size == (320, 240)


def test_soft_edges_have_no_dark_halo(api):
    im = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    im.paste((255, 255, 255, 255), (50, 50, 150, 150))
    f = api.add("w.png", data(im, "PNG"))
    out = image_of(api.output(api.one("image.convert", [f], {"format": "png", "resize": {"width": 77}})))
    assert all(p[0] > 245 for p in out.convert("RGBA").getdata() if p[3] > 8)


@pytest.mark.parametrize("fmt,ext", [("JPEG", "jpg"), ("PNG", "png"), ("WEBP", "webp")])
def test_compress(api, fmt, ext):
    noisy = Image.effect_noise((900, 900), 50).convert("RGB")
    raw = data(noisy, fmt, **({} if fmt == "PNG" else {"quality": 97}))
    f = api.add(f"big.{ext}", raw)
    sizes = [api.one("image.convert", [f], {"format": "same", "mode": "compress", "quality": q})["outputs"][0]["size"] for q in ("balanced", "small")]
    assert sizes[1] < sizes[0] < len(raw)


def test_animated_warns(api):
    frames = [picture(), picture().rotate(90)]
    f = api.add("a.webp", data(frames[0], "WEBP", save_all=True, append_images=frames[1:]))
    assert f["frames"] == 2
    assert any("first" in w for w in api.one("image.convert", [f], {"format": "jpg"})["warnings"])


def test_wrong_extension_noticed(api):
    f = api.add("fake.png", data(picture(), "JPEG"))
    assert f["format"] == "jpg" and "JPG" in f["note"]


@pytest.mark.parametrize("name,raw", [("empty.png", b""), ("text.jpg", b"hello there, not an image"), ("cut.png", data(picture(), "PNG")[:3000]),
                                      ("cut.jpg", data(picture(), "JPEG")[:900]), ("a.gif", data(picture(), "GIF"))])
def test_bad_files_refused(api, name, raw):
    assert api.add(name, raw, ok=False)["message"]


def test_decompression_bomb_refused(api):
    b = io.BytesIO()
    Image.new("1", (30000, 30000)).save(b, "PNG")
    assert api.add("bomb.png", b.getvalue(), ok=False)["code"] == "too_large"


def test_large_photo(api):
    f = api.add("large.jpg", data(picture((8000, 6000)), "JPEG", quality=90))
    assert image_of(api.output(api.one("image.convert", [f], {"format": "webp"}))).size == (8000, 6000)


def test_ten_files_with_own_formats(api):
    raw = data(picture(), "PNG")
    files = [api.add(f"n{i}.png", raw) for i in range(10)]
    jobs = api.run("image.convert", files, {"format": "jpg"}, each={files[3]["id"]: {"format": "webp"}})
    assert [j["status"] for j in jobs] == ["done"] * 10
    assert [image_of(api.output(j)).format for j in jobs] == ["JPEG"] * 3 + ["WEBP"] + ["JPEG"] * 6


def test_16_bit_notice_only_when_true(api):
    import struct
    import zlib

    def warned(name, raw):
        job = api.one("image.convert", [api.add(name, raw)], {"format": "jpg"})
        return any("16-bit" in w for w in job["warnings"])

    chunk = lambda kind, body: struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    rows = b"".join(b"\0" + struct.pack(">3H", 60000, 30000, 1000) * 20 for _ in range(20))
    deep = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 20, 20, 16, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
    assert warned("deep.png", deep)
    for size in ((1600, 1200), (160, 1616)):
        assert not warned("a.jpg", data(Image.new("RGB", size, "red"), "JPEG"))
        assert not warned("a.png", data(Image.new("RGB", size, "red"), "PNG"))
