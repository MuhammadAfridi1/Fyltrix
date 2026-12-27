"""Runs the real Office programs on this computer. Skipped where they aren't installed."""
import io

import docx
import openpyxl
import psutil
import pikepdf
import pypdfium2 as pdfium
import pytest
from docx.shared import Inches
from openpyxl.chart import BarChart, Reference
from pptx import Presentation
from pptx.util import Inches as PInches

from app.engines import office
from samples import data, pdf, picture

HAS = office.available()
need = lambda k: pytest.mark.skipif(not HAS[k], reason=f"no program for {k}")


def pack(thing):
    b = io.BytesIO()
    thing.save(b)
    return b.getvalue()


def text(raw):
    d = pdfium.PdfDocument(raw)
    return [d[i].get_textpage().get_text_range() for i in range(len(d))]


def leftovers():
    return [p.pid for p in psutil.process_iter(["name"]) if (p.info["name"] or "").lower() in ("winword.exe", "excel.exe")
            and "embedding" in " ".join(p.cmdline()).lower()]


def word_file(font=None):
    d = docx.Document()
    d.add_heading("Quarterly report", 0)
    p = d.add_paragraph("Revenue rose in the spring. ")
    run = p.add_run("Größe, café, naïve.")
    run.bold = True
    if font:
        run.font.name = font
    t = d.add_table(2, 2, style="Table Grid")
    for i, v in enumerate(("Region", "Sales", "North", "4210")):
        t.cell(i // 2, i % 2).text = v
    d.add_picture(io.BytesIO(data(picture(), "PNG")), width=Inches(2))
    d.sections[0].header.paragraphs[0].text = "Header line"
    d.add_page_break()
    d.add_paragraph("Second page text", style="List Bullet")
    return d


@need("word")
def test_word_to_pdf(api):
    f = api.add("report.docx", pack(word_file()))
    assert f["kind"] == "word"
    raw = api.output(api.one("office.to_pdf", [f]))
    first, second = text(raw)
    assert all(w in first for w in ("Quarterly report", "Größe, café, naïve.", "4210", "Header line")) and "Second page text" in second
    with pikepdf.open(io.BytesIO(raw)) as p:
        assert len(p.pages[0].images) == 1
    assert not leftovers()


@need("word")
def test_missing_font_warning(api):
    job = api.one("office.to_pdf", [api.add("f.docx", pack(word_file("Totally Missing Sans")))])
    assert any("Totally Missing Sans" in w for w in job["warnings"])


@need("excel")
def test_excel_to_pdf(api):
    b = openpyxl.Workbook()
    s = b.active
    s.title = "Sales"
    for r in range(1, 6):
        s.append([f"Item {r}", r * 10] + [f"col{c}" for c in range(3, 21)])
    s["A7"], s["B7"] = "Total", "=SUM(B1:B5)"
    chart = BarChart()
    chart.add_data(Reference(s, min_col=2, min_row=1, max_row=5))
    s.add_chart(chart, "A9")
    b.create_sheet("Notes")["A1"] = "Second sheet"
    b.create_sheet("Secret").sheet_state = "hidden"
    b["Secret"]["A1"] = "hidden words"
    f = api.add("s.xlsx", pack(b))
    job = api.one("office.to_pdf", [f])
    pages = text(api.output(job))
    assert len(pages) == 2 and "150" in pages[0] and "col20" in pages[0] and "Second sheet" in pages[1]
    assert "hidden words" not in "".join(pages) and any("Hidden" in w for w in job["warnings"])
    wide = text(api.output(api.one("office.to_pdf", [f], {"fitWidth": False})))
    assert len(wide) > 2
    assert not leftovers()


@need("excel")
def test_empty_spreadsheet(api):
    job = api.run("office.to_pdf", [api.add("e.xlsx", pack(openpyxl.Workbook()))])[0]
    assert job["code"] == "empty"


@need("powerpoint")
def test_powerpoint_to_pdf(api):
    p = Presentation()
    for n in range(3):
        s = p.slides.add_slide(p.slide_layouts[5])
        s.shapes.title.text = f"Slide {n + 1}"
        s.shapes.add_picture(io.BytesIO(data(picture(), "PNG")), PInches(1), PInches(2))
    raw = api.output(api.one("office.to_pdf", [api.add("d.pptx", pack(p))]))
    assert [f"Slide {n + 1}" in t for n, t in enumerate(text(raw))] == [True] * 3


@need("word")
def test_damaged_word_file(api):
    import zipfile
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("[Content_Types].xml", "<bad")
        z.writestr("word/document.xml", "<bad")
    job = api.run("office.to_pdf", [api.add("x.docx", b.getvalue())])[0]
    assert job["status"] == "failed" and job["code"] == "damaged"
    assert not leftovers()


@need("pdf_to_word")
def test_pdf_to_word_round_trip(api):
    made = api.output(api.one("office.to_pdf", [api.add("report.docx", pack(word_file()))]))
    job = api.one("pdf.to_word", [api.add("report.pdf", made)])
    d = docx.Document(io.BytesIO(api.output(job)))
    body = "\n".join(p.text for p in d.paragraphs)
    assert "Revenue rose in the spring" in body and "Second page text" in body
    assert len(d.tables) == 1 and d.tables[0].cell(1, 1).text.strip() == "4210"
    assert len(d.inline_shapes) + sum("<wp:anchor" in p._p.xml for p in d.paragraphs) >= 1
    assert job["info"]["wordsKept"] > 0.95 and any("Check the layout" in w for w in job["warnings"])
    assert not leftovers()


@need("pdf_to_word")
def test_pdf_to_word_locked_and_scanned(api):
    f = api.add("l.pdf", pdf(2, encryption=pikepdf.Encryption(user="pw", owner="pw")))
    assert api.run("pdf.to_word", [f])[0]["code"] == "password"
    job = api.one("pdf.to_word", [f], passwords={f["id"]: "pw"})
    assert "Page number 2" in "\n".join(p.text for p in docx.Document(io.BytesIO(api.output(job))).paragraphs)
    scan = api.output(api.one("pdf.from_images", [api.add("a.jpg", data(picture(), "JPEG"))]))
    s = api.add("scan.pdf", scan)
    assert s["scanned"] and api.run("pdf.to_word", [s])[0]["code"] == "scanned"


@need("pdf_to_word")
def test_stopped_conversion_cleans_up(api):
    import time
    import winreg
    f = api.add("l.pdf", pdf(40))
    job = api.c.post("/api/jobs", json={"op": "pdf.to_word", "files": [f["id"]]}).json()[0]
    held = api.c.app.state.jobs.jobs[job["id"]]
    for _ in range(100):
        if len(held.helpers) >= 2 or held.finished_at:
            break
        time.sleep(0.1)
    api.c.post(f"/api/jobs/{job['id']}/cancel")
    assert held.done.wait(20) and held.status == "cancelled"
    time.sleep(1)
    assert not leftovers() and not office._pids("pdfreflow.exe")
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, office._OWN_KEY) as own, pytest.raises(FileNotFoundError):
        winreg.QueryValueEx(own, office._NOTICE)
