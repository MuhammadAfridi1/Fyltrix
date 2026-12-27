# Builds the standalone engine:  python -m PyInstaller fyltrix-engine.spec
import sys
from PyInstaller.utils.hooks import collect_all, collect_submodules

datas, binaries, hidden = [], [], ["app." + m for m in ("worker", "operations", "limits")] + collect_submodules("app.engines")
for package in ("pypdfium2", "pypdfium2_raw", "pikepdf", "pillow_heif", "uvicorn"):
    d, b, h = collect_all(package)
    datas += d; binaries += b; hidden += h
if sys.platform == "win32":
    hidden += ["win32com", "win32com.client", "pythoncom", "pywintypes", "win32timezone"]

a = Analysis(["engine.py"], pathex=["."], datas=datas, binaries=binaries, hiddenimports=hidden, excludes=["tkinter", "pytest", "numpy", "docx", "pptx", "openpyxl"])
if sys.platform == "linux":
    # Taken from the build machine, these would tie the app to equally new Linux versions. Every desktop has its own.
    a.binaries = [b for b in a.binaries if not b[0].split("/")[-1].startswith(("libmvec.so", "libstdc++.so", "libgcc_s.so"))]
exe = EXE(PYZ(a.pure), a.scripts, exclude_binaries=True, name="fyltrix-engine", console=True, upx=False)
COLLECT(exe, a.binaries, a.datas, name="fyltrix-engine", upx=False)
