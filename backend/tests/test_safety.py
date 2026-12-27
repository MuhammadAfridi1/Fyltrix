import io
import time
import zipfile

import pytest

from app.config import settings
from app.names import clean_name, unique_name
from samples import data, pdf, picture


def test_token_and_host(api):
    assert api.c.get("/api/status").status_code == 200
    assert api.c.get("/api/status", headers={"x-fyltrix-token": "wrong"}).status_code == 401
    assert api.c.get("/api/status", headers={"host": "evil.example"}).status_code == 403


@pytest.mark.parametrize("raw,want", [("../../etc/passwd", "passwd"), ("C:\\Windows\\x.png", "x.png"), ("a\x00b\u202egnp.exe", "abgnp.exe"),
                                      ("CON.jpg", "_CON.jpg"), ("", "file"), ("...", "file"), ("a<b>:c?.png", "a_b__c_.png"), ("صورة.jpg", "صورة.jpg")])
def test_names(raw, want):
    assert clean_name(raw) == want


def test_long_name():
    assert len(clean_name("x" * 900 + ".jpeg")) < 130


def test_file_size_limit(api, monkeypatch):
    monkeypatch.setattr(settings, "max_file_mb", 1)
    assert api.add("a.bmp", b"x" * 1_100_000, ok=False)["code"] == "too_large"


def test_batch_limit_and_wrong_kind(api):
    f = api.add("a.png", data(picture(), "PNG"))
    post = lambda op, ids: api.c.post("/api/jobs", json={"op": op, "files": ids}).status_code
    assert post("pdf.split", [f["id"]]) == 400
    assert post("nope", [f["id"]]) == 400
    assert post("image.convert", ["x"] * 2) == 400
    assert post("image.convert", ["missing"]) == 404
    assert post("image.convert", [str(i) for i in range(11)]) == 400


def test_one_failure_leaves_the_rest(api):
    good, bad = api.add("a.png", data(picture(), "PNG")), api.add("b.png", data(picture(), "PNG"))
    api.c.app.state.storage.get(bad["id"]).path.write_bytes(b"broken")
    assert [j["status"] for j in api.run("image.convert", [bad, good], {"format": "jpg"})] == ["failed", "done"]


def test_timeout_and_memory_limits(api, monkeypatch):
    big = api.add("big.png", data(picture((7000, 7000)), "PNG"))
    monkeypatch.setattr(settings, "timeout_seconds", 0.3)
    assert api.run("image.convert", [big], {"format": "webp"})[0]["code"] == "timeout"
    monkeypatch.setattr(settings, "timeout_seconds", 120)
    monkeypatch.setattr(settings, "worker_memory_mb", 150)
    assert api.run("image.convert", [big], {"format": "png"})[0]["code"] in ("memory", "crash", "damaged")
    monkeypatch.setattr(settings, "worker_memory_mb", 2048)
    assert api.run("image.convert", [big], {"format": "jpg"})[0]["status"] == "done"


def test_cancel(api):
    f = api.add("big.png", data(picture((7000, 7000)), "PNG"))
    job = api.c.post("/api/jobs", json={"op": "image.convert", "files": [f["id"]], "options": {"format": "webp"}}).json()[0]
    time.sleep(0.3)
    api.c.post(f"/api/jobs/{job['id']}/cancel")
    held = api.c.app.state.jobs.jobs[job["id"]]
    assert held.done.wait(10) and held.status == "cancelled" and not held.out_dir.exists()


def test_save_never_overwrites(api, tmp_path):
    f = api.add("a.png", data(picture(), "PNG"))
    ids = [api.one("image.convert", [f], {"format": "jpg"})["id"] for _ in range(2)]
    (tmp_path / "a.jpg").write_text("mine")
    r = api.c.post("/api/save", json={"jobs": ids, "folder": str(tmp_path)}).json()
    assert r["count"] == 2 and sorted(p.name for p in tmp_path.iterdir()) == ["a (2).jpg", "a (3).jpg", "a.jpg"]
    assert (tmp_path / "a.jpg").read_text() == "mine"
    assert api.c.post("/api/save", json={"jobs": ids, "path": str(tmp_path / "all.zip")}).status_code == 200
    with zipfile.ZipFile(tmp_path / "all.zip") as z:
        assert z.testzip() is None and z.namelist() == ["a.jpg", "a (2).jpg"]
    assert api.c.post("/api/save", json={"jobs": ids, "folder": "relative"}).status_code == 400


def test_expiry_and_delete(api):
    storage = api.c.app.state.storage
    f = api.add("a.pdf", pdf())
    folder = storage.get(f["id"]).dir
    storage.clean()
    assert folder.exists()
    storage.clean(time.time() + 7200)
    assert not folder.exists() and api.c.get(f"/api/files/{f['id']}/preview").status_code == 404


def test_zip_bomb_and_unknown_zip(api):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "x")
        z.writestr("word/document.xml", b"0" * 160_000_000)
    assert api.add("bomb.docx", b.getvalue(), ok=False)["code"] == "unsafe"
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("a.txt", "x")
    assert api.add("a.zip", b.getvalue(), ok=False)["code"] == "unsupported"
