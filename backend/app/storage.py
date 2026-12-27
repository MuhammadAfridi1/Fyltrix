"""Private working copies of added files. Everything here is temporary."""
import logging
import os
import shutil
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from .config import settings
from .errors import UserError
from .names import clean_name

log = logging.getLogger("fyltrix.storage")


@dataclass
class StoredFile:
    name: str
    dir: Path
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    size: int = 0
    info: dict = field(default_factory=dict)
    added_at: float = field(default_factory=time.time)

    @property
    def path(self) -> Path:
        return self.dir / "source.bin"

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "size": self.size, **self.info}


class Storage:
    def __init__(self, jobs):
        self.jobs = jobs
        self.files: dict[str, StoredFile] = {}
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        # Each run has its own folder. Folders left by a run that has ended are removed.
        for old in settings.data_dir.glob("run-*"):
            pid = old.name.removeprefix("run-")
            if pid.isdigit() and not _alive(int(pid)):
                shutil.rmtree(old, ignore_errors=True)
        self.root = settings.data_dir / f"run-{os.getpid()}"
        shutil.rmtree(self.root, ignore_errors=True)
        self.root.mkdir(mode=0o700)
        self._stop = threading.Event()
        threading.Thread(target=self._clean_loop, daemon=True, name="cleanup").start()

    def used_bytes(self) -> int:
        total = 0
        for folder, _, names in os.walk(self.root):
            for n in names:
                try:
                    total += os.path.getsize(os.path.join(folder, n))
                except OSError:
                    pass
        return total

    def create(self, name: str) -> StoredFile:
        item = StoredFile(name=clean_name(name), dir=self.root)
        item.dir = self.root / "files" / item.id
        item.dir.mkdir(parents=True)
        return item

    def get(self, file_id: str) -> StoredFile:
        item = self.files.get(file_id)
        if not item:
            raise UserError("This file has been deleted from Fyltrix. Add it again.", "gone")
        return item

    def delete(self, item: StoredFile) -> None:
        for job in list(self.jobs.jobs.values()):
            if item.id in job.file_ids:
                self.jobs.forget(job)
        self.files.pop(item.id, None)
        shutil.rmtree(item.dir, ignore_errors=True)

    def clean(self, now: float | None = None) -> None:
        limit = (now or time.time()) - settings.retention_minutes * 60
        active = {i for j in list(self.jobs.jobs.values()) if not j.finished_at or j.finished_at >= limit for i in j.file_ids}
        for item in list(self.files.values()):
            if item.added_at < limit and item.id not in active:
                self.delete(item)

    def _clean_loop(self) -> None:
        while not self._stop.wait(60):
            try:
                self.clean()
            except Exception:
                log.exception("cleanup failed")

    def close(self) -> None:
        self._stop.set()
        shutil.rmtree(self.root, ignore_errors=True)


def _alive(pid: int) -> bool:
    import sys
    if sys.platform == "win32":
        import ctypes
        k = ctypes.windll.kernel32
        handle = k.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        code = ctypes.c_ulong()
        k.GetExitCodeProcess(handle, ctypes.byref(code))
        k.CloseHandle(handle)
        return code.value == 259
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
