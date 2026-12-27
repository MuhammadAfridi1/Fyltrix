import io

import pikepdf
import pypdfium2 as pdfium
import pytest
from PIL import Image

from samples import data, image_of, pdf, picture, widths


def text(raw, page=0):
    return pdfium.PdfDocument(raw)[page].get_textpage().get_text_range()


def test_probe(api):
    f = api.add("a.pdf", pdf(4))
    assert (f["kind"], f["pages"], f["locked"], f["scanned"]) == ("pdf", 4, False, False)
    locked = api.add("b.pdf", pdf(encryption=pikepdf.Encryption(user="pw", owner="own")))
    assert locked["locked"]


def test_merge_keeps_order_and_text(api):
    a, b = api.add("a.pdf", pdf(2, "Alpha")), api.add("b.pdf", pdf(3, "Beta"))
    raw = api.output(api.one("pdf.merge", [b, a]))
    assert widths(raw) == [301, 302, 303, 301, 302]
    assert "Beta number 1" in text(raw) and "Alpha number 2" in text(raw, 4)
    assert api.run("pdf.merge", [a])[0]["status"] == "failed"


def test_reorder_rotate_delete(api):
    f = api.add("a.pdf", pdf(4, outline=True))
    job = api.one("pdf.pages", [f], {"pages": [{"page": 4}, {"page": 1, "rotate": 90}, {"page": 3}]})
    raw = api.output(job)
    assert widths(raw) == [304, 301, 303] and job["warnings"]
    with pikepdf.open(io.BytesIO(raw)) as p:
        assert p.pages[1].obj.get("/Rotate") == 90
        # The deleted page must be gone from the file, not just hidden.
        assert not any(b"number 2)" in o.read_bytes() for o in p.objects if isinstance(o, pikepdf.Stream))
    assert api.run("pdf.pages", [f], {"pages": []})[0]["status"] == "failed"


@pytest.mark.parametrize("opt,want", [({"mode": "each"}, [[301], [302], [303], [304], [305]]), ({"mode": "every", "every": 2}, [[301, 302], [303, 304], [305]]),
                                      ({"mode": "ranges", "ranges": "2-3, 5"}, [[302, 303], [305]])])
def test_split(api, opt, want):
    job = api.one("pdf.split", [api.add("a.pdf", pdf(5))], opt)
    assert [widths(api.output(job, i)) for i in range(len(job["outputs"]))] == want


@pytest.mark.parametrize("ranges", ["", "0-2", "4-9", "3-1", "a", "1--2"])
def test_bad_ranges(api, ranges):
    assert api.run("pdf.split", [api.add("a.pdf", pdf(5))], {"mode": "ranges", "ranges": ranges})[0]["status"] == "failed"


def test_compress(api):
    raw = pdf(2, picture_side=1800)
    f = api.add("a.pdf", raw)
    sizes = []
    for q in ("high", "balanced", "small"):
        out = api.output(api.one("pdf.compress", [f], {"quality": q}))
        assert "Page number 2" in text(out, 1)
        im = pdfium.PdfDocument(out)[1].render(scale=1).to_pil().convert("L").crop((40, 200, 200, 360))
        assert im.getextrema()[1] - im.getextrema()[0] > 20  # the picture is still drawn
        sizes.append(len(out))
    assert sizes[2] < sizes[1] < sizes[0] < len(raw)


def test_protect_and_unlock(api):
    f = api.add("a.pdf", pdf(2))
    raw = api.output(api.one("pdf.protect", [f], {"newPassword": "pässword1"}))
    with pytest.raises(pikepdf.PasswordError):
        pikepdf.open(io.BytesIO(raw))
    assert widths(raw, "pässword1") == [301, 302]
    locked = api.add("locked.pdf", raw)
    assert locked["locked"]
    bad = api.run("pdf.unlock", [locked], passwords={locked["id"]: "nope"})[0]
    assert bad["code"] == "password" and "isn’t right" in bad["error"]
    assert api.run("pdf.unlock", [locked])[0]["code"] == "password"
    ok = api.output(api.one("pdf.unlock", [locked], passwords={locked["id"]: "pässword1"}))
    assert widths(ok) == [301, 302] and not pikepdf.open(io.BytesIO(ok)).is_encrypted
    assert api.run("pdf.unlock", [f])[0]["status"] == "failed"


def test_owner_restrictions_respected(api):
    raw = pdf(2, encryption=pikepdf.Encryption(user="", owner="boss", allow=pikepdf.Permissions(extract=False, modify_other=False, modify_assembly=False)))
    f = api.add("r.pdf", raw)
    for op in ("pdf.unlock", "pdf.to_images", "pdf.split"):
        assert api.run(op, [f])[0]["code"] == "password"
    assert api.one("pdf.unlock", [f], passwords={f["id"]: "boss"})


def test_to_images(api):
    f = api.add("a.pdf", pdf(3))
    job = api.one("pdf.to_images", [f], {"format": "png", "dpi": 144, "ranges": "2-3"})
    assert [o["name"] for o in job["outputs"]] == ["a-page-2.png", "a-page-3.png"]
    out = image_of(api.output(job))
    assert out.size == (604, 800) and out.convert("L").getextrema()[0] < 80


def test_from_images(api):
    files = [api.add("a.png", data(picture(mode="RGBA"), "PNG")), api.add("b.jpg", data(picture((300, 900)), "JPEG")), api.add("c.heic", data(picture(), "HEIF"))]
    raw = api.output(api.one("pdf.from_images", files, {"paper": "a4"}))
    doc = pdfium.PdfDocument(raw)
    assert [tuple(round(v) for v in doc[i].get_size()) for i in range(3)] == [(842, 595), (595, 842), (842, 595)]
    im = doc[1].render(scale=1).to_pil().convert("RGB")
    assert im.getpixel((3, 3)) == (255, 255, 255) and im.getpixel((297, 700)) != (255, 255, 255)
    fit = pdfium.PdfDocument(api.output(api.one("pdf.from_images", files[:1], {"paper": "fit"})))
    w, h = fit[0].get_size()
    assert abs(w / h - 640 / 480) < 0.01


def test_thumbs(api):
    job = api.one("pdf.thumbs", [api.add("a.pdf", pdf(3))])
    assert len(job["outputs"]) == 3
    r = api.c.get(f"/api/jobs/{job['id']}/outputs/1?inline=1")
    assert r.headers["content-type"] == "image/jpeg" and Image.open(io.BytesIO(r.content)).height <= 341


@pytest.mark.parametrize("raw", [b"%PDF-1.7 rubbish", pdf()[:300]])
def test_damaged(api, raw):
    assert api.add("x.pdf", raw, ok=False)["code"] == "damaged"
