"""Office conversions. Uses the Microsoft Office on this computer, or LibreOffice when there is no Office.

Macros are always disabled, files are opened read-only, and only a program that Fyltrix started is ever closed.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import zipfile
from pathlib import Path

from ..config import settings
from ..errors import UserError
from ..names import stem_of

APPS = {"word": ("Word.Application", "winword.exe"), "excel": ("Excel.Application", "excel.exe"),
        "powerpoint": ("PowerPoint.Application", "powerpnt.exe")}
LABEL = {"word": "Word", "excel": "Excel", "powerpoint": "PowerPoint"}
KIND = {"doc": "word", "docx": "word", "xls": "excel", "xlsx": "excel", "xlsb": "excel", "ppt": "powerpoint", "pptx": "powerpoint"}


def find_libreoffice() -> str | None:
    places = [shutil.which("soffice"), shutil.which("libreoffice"), "/Applications/LibreOffice.app/Contents/MacOS/soffice",
              r"C:\Program Files\LibreOffice\program\soffice.exe"]
    return next((p for p in places if p and os.path.exists(p)), None)


def _registered(prog_id: str) -> bool:
    import winreg
    try:
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, prog_id + r"\CLSID"))
        return True
    except OSError:
        return False


def available() -> dict:
    """Which program handles each kind of file: "office", "libreoffice" or None."""
    libre = "libreoffice" if find_libreoffice() else None
    out = {k: "office" if sys.platform == "win32" and _registered(p) else libre for k, (p, _) in APPS.items()}
    out["pdf_to_word"] = "office" if out["word"] == "office" else None
    return out


def _pids(exe: str) -> dict[int, bool]:
    """Running copies of a program: process id -> was it started for automation?"""
    import psutil
    found = {}
    for p in psutil.process_iter(["name"]):
        if (p.info["name"] or "").lower() == exe:
            try:
                found[p.pid] = "embedding" in " ".join(p.cmdline()).lower()
            except psutil.Error:
                found[p.pid] = False
    return found


class OfficeApp:
    """Starts a hidden Office program and always closes it again, unless the person was already using it."""

    def __init__(self, ctx, kind: str):
        self.ctx, self.kind = ctx, kind
        self.restore = []

    def __enter__(self):
        import pythoncom
        import win32com.client
        prog_id, exe = APPS[self.kind]
        pythoncom.CoInitialize()
        before = _pids(exe)
        try:
            self.app = win32com.client.DispatchEx(prog_id)
        except pythoncom.com_error:
            raise UserError(f"{LABEL[self.kind]} couldn’t be started. Open it once yourself, finish any sign-in or update, then try again.", "office")
        self.pid = next((p for p, auto in _pids(exe).items() if p not in before and auto), None)
        # PowerPoint only ever runs one copy, so this may be the person's own window.
        self.shared = self.kind == "powerpoint" and bool(before)
        if self.pid and not self.shared:
            self.ctx.owns_process(self.pid)
        if self.shared:
            self._set("AutomationSecurity", 3)
        else:
            self.app.AutomationSecurity = 3  # never run macros
        if self.kind == "word":
            self.app.Visible = False
            self.app.DisplayAlerts = 0
        elif self.kind == "excel":
            self.app.Visible = False
            self.app.DisplayAlerts = False
            self.app.EnableEvents = False
            self.app.AskToUpdateLinks = False
        return self.app

    def _set(self, key, value):
        self.restore.append((key, getattr(self.app, key)))
        setattr(self.app, key, value)

    def __exit__(self, *exc):
        for key, value in self.restore:
            try:
                setattr(self.app, key, value)
            except Exception:
                pass
        try:
            if self.kind == "excel":
                self.app.AskToUpdateLinks = True
            if not self.shared:
                self.app.Quit(0) if self.kind == "word" else self.app.Quit()
        except Exception:
            pass
        self.app = None
        if self.pid and not self.shared:
            import psutil
            try:
                # The work is saved by now. Excel often lingers after Quit, so it isn't waited for long.
                psutil.Process(self.pid).wait(1.5 if self.kind == "excel" else 8)
            except psutil.TimeoutExpired:
                psutil.Process(self.pid).kill()
            except psutil.Error:
                pass
        return False


_WORD_KEY, _NOTICE = r"Software\Microsoft\Office\16.0\Word\Options", "DisableConvertPdfWarning"
_OWN_KEY = r"Software\Fyltrix"


def restore_pdf_notice() -> None:
    """Puts Word's "will now convert your PDF" setting back to what the person had."""
    if sys.platform != "win32":
        return
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _OWN_KEY, 0, winreg.KEY_ALL_ACCESS) as own:
            before = int(winreg.QueryValueEx(own, _NOTICE)[0])
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _WORD_KEY, 0, winreg.KEY_ALL_ACCESS) as word:
                if before < 0:
                    try:
                        winreg.DeleteValue(word, _NOTICE)
                    except FileNotFoundError:
                        pass
                else:
                    winreg.SetValueEx(word, _NOTICE, 0, winreg.REG_DWORD, before)
            winreg.DeleteValue(own, _NOTICE)
    except FileNotFoundError:
        pass  # nothing to put back


class QuietPdfOpening:
    """Word shows a hidden notice before it converts a PDF, which would wait for a click forever.

    Its own "don't show again" option is switched on for the conversion only. The earlier value is noted in
    Fyltrix's registry key first, so the engine can put it back even if this process is killed.
    """

    def __init__(self, ctx):
        self.ctx, self.finished = ctx, threading.Event()

    def __enter__(self):
        import winreg
        restore_pdf_notice()
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _WORD_KEY, 0, winreg.KEY_ALL_ACCESS) as word:
            try:
                before = int(winreg.QueryValueEx(word, _NOTICE)[0])
            except (FileNotFoundError, ValueError, TypeError):
                before = -1
            with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _OWN_KEY, 0, winreg.KEY_ALL_ACCESS) as own:
                winreg.SetValueEx(own, _NOTICE, 0, winreg.REG_SZ, str(before))
            winreg.SetValueEx(word, _NOTICE, 0, winreg.REG_DWORD, 1)
        self.known = set(_pids("pdfreflow.exe"))
        threading.Thread(target=self._watch, daemon=True).start()

    def _watch(self):
        # Word does this work in a second program. Report it, so a timeout can end that one too.
        while not self.finished.wait(0.5):
            for pid in set(_pids("pdfreflow.exe")) - self.known:
                self.known.add(pid)
                self.ctx.owns_process(pid)

    def __exit__(self, *exc):
        self.finished.set()
        restore_pdf_notice()
        return False


def _com_error(kind: str, error) -> UserError:
    text = str(error).lower()
    if "password" in text:
        return UserError("This file has a password. Remove it in Office, then add the file again.", "password")
    print("Office said:", error, file=sys.stderr)
    return UserError(f"{LABEL[kind]} couldn’t open or convert this file. It may be damaged.", "damaged")


def _working_copy(ctx, source: dict, ext: str) -> str:
    path = os.path.join(ctx.out_dir, f"input.{ext}")
    shutil.copyfile(source["path"], path)
    return path


def to_pdf(ctx, inputs, options):
    from .pdf import verify
    source = inputs[0]
    kind = KIND[source["format"]]
    engine = available()[kind]
    if not engine:
        raise UserError(f"This needs Microsoft {LABEL[kind]} or LibreOffice on this computer.", "missing")
    copy = _working_copy(ctx, source, source["format"])
    out = ctx.new_output(f"{stem_of(source['name'])}.pdf")
    made = os.path.join(ctx.out_dir, "result.pdf")
    if engine == "office":
        import pythoncom
        try:
            {"word": _word_pdf, "excel": _excel_pdf, "powerpoint": _powerpoint_pdf}[kind](ctx, copy, made, options)
        except pythoncom.com_error as e:
            raise _com_error(kind, e)
    else:
        _libre_pdf(copy, made)
    os.replace(made, out)
    os.remove(copy)
    return {"pages": verify(out), "engine": engine}


def _word_pdf(ctx, path, out, options):
    with OfficeApp(ctx, "word") as app:
        # A made-up password turns the hidden password prompt into an error we can report.
        doc = app.Documents.Open(path, ConfirmConversions=False, ReadOnly=True, AddToRecentFiles=False,
                                 PasswordDocument="\x01none", Visible=False, OpenAndRepair=False, NoEncodingDialog=True)
        missing = _missing_fonts(app, path)
        if missing:
            ctx.warn("Fonts not on this computer were replaced: " + ", ".join(missing[:5]) + ("…" if len(missing) > 5 else "") + ". The layout may shift.")
        doc.ExportAsFixedFormat(out, 17, False, 0, 0, 1, 1, 0, True, True, 1, True, True, False)
        doc.Close(0)


def _missing_fonts(app, path) -> list[str]:
    if not path.endswith("docx"):
        return []
    try:
        with zipfile.ZipFile(path) as z:
            xml = z.read("word/document.xml").decode("utf-8", "ignore")
        used = {f for tag in re.findall(r"<w:rFonts [^>]*>", xml) for f in re.findall(r'w:(?:ascii|hAnsi|cs)="([^"]+)"', tag)}
        installed = {str(f).lower() for f in app.FontNames}
        return sorted(f for f in used if f.lower() not in installed)
    except Exception:
        return []


def _excel_pdf(ctx, path, out, options):
    with OfficeApp(ctx, "excel") as app:
        book = app.Workbooks.Open(path, UpdateLinks=0, ReadOnly=True, Password="\x01none", IgnoreReadOnlyRecommended=True, AddToMru=False)
        if options.get("fitWidth", True):
            try:
                for sheet in book.Worksheets:
                    sheet.PageSetup.Zoom = False
                    sheet.PageSetup.FitToPagesWide = 1
                    sheet.PageSetup.FitToPagesTall = False
            except Exception:
                ctx.warn("Column fitting wasn’t available, so the file’s own page settings were used.")
        if not any(app.WorksheetFunction.CountA(s.Cells) or s.Shapes.Count for s in book.Worksheets if s.Visible == -1) and not book.Charts.Count:
            book.Close(False)
            raise UserError("This spreadsheet is empty, so there’s nothing to put in a PDF.", "empty")
        if any(s.Visible != -1 for s in book.Sheets):
            ctx.warn("Hidden sheets aren’t included in the PDF.")
        book.ExportAsFixedFormat(0, out, 0, True, False)
        book.Close(False)


def _powerpoint_pdf(ctx, path, out, options):
    with OfficeApp(ctx, "powerpoint") as app:
        deck = app.Presentations.Open(path, True, False, False)
        if deck.Slides.Count == 0:
            deck.Close()
            raise UserError("This presentation has no slides.", "empty")
        if any(s.SlideShowTransition.Hidden for s in deck.Slides):
            ctx.warn("Hidden slides are included in the PDF.")
        deck.SaveAs(out, 32)
        deck.Close()


def _libre_pdf(path, out):
    with tempfile.TemporaryDirectory(prefix="fyltrix-lo-") as home:  # its own profile, so jobs can't clash
        folder = os.path.dirname(out)
        subprocess.run([find_libreoffice(), f"-env:UserInstallation={Path(home).as_uri()}", "--headless", "--norestore",
                        "--convert-to", "pdf", "--outdir", folder, path], check=False, capture_output=True,
                       timeout=settings.office_timeout_seconds - 10)
    made = os.path.join(os.path.dirname(out), "input.pdf")
    if not os.path.exists(made):
        raise UserError("LibreOffice couldn’t convert this file. It may be damaged.", "damaged")
    os.replace(made, out)


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


def pdf_to_word(ctx, inputs, options):
    import pypdfium2 as pdfium
    from .pdf import open_pdf
    from .probe import is_scanned
    if not available()["pdf_to_word"]:
        raise UserError("PDF to Word needs Microsoft Word on this computer.", "missing")
    source = inputs[0]
    pdf = open_pdf(source, "extract")
    plain = os.path.join(ctx.out_dir, "input.pdf")
    pdf.save(plain)  # also removes the password, which was just checked
    pdf.close()
    doc = pdfium.PdfDocument(plain)
    if is_scanned(doc):
        doc.close()
        raise UserError("This PDF is a scan or has no text, so it can’t become an editable Word file.", "scanned")
    original = " ".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))
    total = len(doc)
    doc.close()
    out = ctx.new_output(f"{stem_of(source['name'])}.docx")
    made = os.path.join(ctx.out_dir, "result.docx")
    import pythoncom
    try:
        with QuietPdfOpening(ctx), OfficeApp(ctx, "word") as app:
            word = app.Documents.Open(plain, ConfirmConversions=False, ReadOnly=True, AddToRecentFiles=False, Visible=False, NoEncodingDialog=True)
            word.SaveAs2(made, 16, AddToRecentFiles=False)
            word.Close(0)
    except pythoncom.com_error as e:
        raise _com_error("word", e)
    with zipfile.ZipFile(made) as z:
        parts = [n for n in z.namelist() if re.fullmatch(r"word/(document|header\d*|footer\d*|footnotes)\.xml", n)]
        text = " ".join(re.sub(r"<[^>]+>", "", re.sub(r"</w:p>|<w:tab/>|<w:br[^>]*/>", " ", z.read(n).decode("utf-8", "ignore"))) for n in parts)
    os.replace(made, out)
    os.remove(plain)
    # An honest check: how much of the original wording is in the Word file?
    want, have = _words(original), set(_words(text))
    kept = sum(w in have for w in want) / max(1, len(want))
    ctx.warn("Check the layout in Word. Tables, columns and unusual fonts may need small fixes.")
    if kept < 0.9:
        ctx.warn(f"Only about {round(kept * 100)}% of the words were recognised, so compare it with the original.")
    return {"pages": total, "wordsKept": round(kept, 3)}
