import pikepdf, io
from samples import data, image_of, picture


def crop(im, ratio):
    h = 0.8
    w = h * im[1] * ratio / im[0]
    return {"x": 0.1, "y": 0.1, "w": w, "h": h}


def test_single_photo_exact_size(api):
    f = api.add("me.jpg", data(picture((1200, 1600)), "JPEG"))
    job = api.one("passport.sheet", [f], {"crop": crop((1200, 1600), 35 / 45), "widthMm": 35, "heightMm": 45, "paper": "single"})
    out = image_of(api.output(job))
    assert out.size == (413, 531) and out.info["dpi"] == (300, 300)


def test_a4_sheet(api):
    f = api.add("me.jpg", data(picture((1200, 1600)), "JPEG"))
    opt = {"crop": crop((1200, 1600), 35 / 45), "widthMm": 35, "heightMm": 45, "paper": "a4", "copies": 8}
    job = api.one("passport.sheet", [f], opt)
    assert job["info"]["count"] == 8 and job["info"]["fits"] >= 25
    with pikepdf.open(io.BytesIO(api.output(job))) as p:
        assert sorted(round(float(v)) for v in p.pages[0].mediabox[2:]) == [595, 842]
        assert p.Root.ViewerPreferences.PrintScaling == "/None"
    assert api.one("passport.sheet", [f], {**opt, "copies": 500})["warnings"]
    sheet = image_of(api.output(api.one("passport.sheet", [f], {**opt, "sheetFormat": "jpg"})))
    assert sorted(sheet.size) == [2480, 3508]


def test_digital_size_rotation_and_bad_crop(api):
    f = api.add("me.jpg", data(picture((1600, 1200)), "JPEG"))
    job = api.one("passport.sheet", [f], {"crop": crop((1200, 1600), 630 / 810), "pixels": [630, 810], "rotate": 90})
    assert image_of(api.output(job)).size == (630, 810)
    bad = api.run("passport.sheet", [f], {"crop": {"x": 0.5, "y": 0, "w": 0.9, "h": 1}, "widthMm": 35, "heightMm": 45})[0]
    assert bad["status"] == "failed" and "crop" in bad["error"]
