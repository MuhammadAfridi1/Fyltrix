"""Safe file names."""
import re
import unicodedata

_RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}


def clean_name(name: str) -> str:
    name = unicodedata.normalize("NFC", name).replace("\\", "/").split("/")[-1]
    name = "".join(c for c in name if unicodedata.category(c)[0] != "C")
    name = re.sub(r'[<>:"|?*]', "_", name).strip(" .")
    if not name:
        return "file"
    stem, dot, ext = name.rpartition(".")
    if not dot or not stem:
        stem, ext = name, ""
    if stem.split(".")[0].strip().lower() in _RESERVED:
        stem = "_" + stem
    ext = ext[:12]
    return f"{stem[:120]}.{ext}" if ext else stem[:120]


def stem_of(name: str) -> str:
    name = clean_name(name)
    return name.rpartition(".")[0] or name


def unique_name(name: str, taken) -> str:
    """Adds (2), (3)... until `taken(name)` is false."""
    if not taken(name):
        return name
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    n = 2
    while taken(candidate := f"{stem} ({n}){'.' + ext if ext else ''}"):
        n += 1
    return candidate
