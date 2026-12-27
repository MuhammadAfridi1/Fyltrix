"""Every operation the app offers, with the function that does the work."""
import importlib
from dataclasses import dataclass


@dataclass(frozen=True)
class Operation:
    target: str
    kinds: tuple[str, ...]          # accepted file kinds
    lane: str = "general"           # "office" jobs run one at a time
    many: bool = False              # takes several files and makes one result

    def load(self):
        module, func = self.target.split(":")
        return getattr(importlib.import_module(f"app.engines.{module}"), func)


OPERATIONS = {
    "probe": Operation("probe:probe", ()),
    "image.convert": Operation("images:convert", ("image",)),
    "passport.sheet": Operation("passport:sheet", ("image",)),
    "pdf.thumbs": Operation("pdf:thumbs", ("pdf",)),
    "pdf.merge": Operation("pdf:merge", ("pdf",), many=True),
    "pdf.pages": Operation("pdf:pages", ("pdf",)),
    "pdf.split": Operation("pdf:split", ("pdf",)),
    "pdf.compress": Operation("pdf:compress", ("pdf",)),
    "pdf.protect": Operation("pdf:protect", ("pdf",)),
    "pdf.unlock": Operation("pdf:unlock", ("pdf",)),
    "pdf.to_images": Operation("pdf:to_images", ("pdf",)),
    "pdf.from_images": Operation("pdf:from_images", ("image",), many=True),
    "office.to_pdf": Operation("office:to_pdf", ("word", "excel", "powerpoint"), lane="office"),
    "pdf.to_word": Operation("office:pdf_to_word", ("pdf",), lane="office"),
}
INTERNAL = {"probe", "pdf.thumbs"}
