"""Job queue. Each job runs in a separate worker process with a time and memory limit."""
import json
import logging
import os
import queue
import shutil
import signal
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from . import limits
from .config import settings
from .engines.office import _pids, restore_pdf_notice
from .errors import UserError
from .operations import OPERATIONS

log = logging.getLogger("fyltrix.jobs")
FINISHED = {"done", "failed", "cancelled"}


@dataclass
class Job:
    op: str
    inputs: list[dict]
    options: dict
    out_dir: Path
    file_ids: list[str]
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    status: str = "queued"
    progress: dict | None = None
    outputs: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    info: dict | None = None
    error: str | None = None
    code: str | None = None
    finished_at: float | None = None
    proc: subprocess.Popen | None = None
    helpers: list[int] = field(default_factory=list)
    stop: str | None = None  # why the worker was ended: "cancel" or "timeout"
    done: threading.Event = field(default_factory=threading.Event)

    def public(self) -> dict:
        return {"id": self.id, "op": self.op, "status": self.status, "progress": self.progress,
                "fileIds": self.file_ids, "warnings": self.warnings, "error": self.error, "code": self.code,
                "info": self.info, "outputs": [{"name": o["name"], "size": o["size"]} for o in self.outputs]}


def worker_command() -> tuple[list[str], dict]:
    env = {**os.environ, "PYTHONUTF8": "1"}
    env.pop("FYLTRIX_TOKEN", None)
    if getattr(sys, "frozen", False):
        return [sys.executable, "--worker"], env
    exe = sys.executable
    if sys.platform == "win32" and sys._base_executable != exe:
        # The venv's python.exe is only a launcher. Start the real one, so limits apply to it.
        env["__PYVENV_LAUNCHER__"] = exe
        exe = sys._base_executable
    return [exe, "-m", "app", "--worker"], env


def _kill_pid(pid: int) -> None:
    try:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True, creationflags=0x08000000, timeout=15)
        else:
            os.kill(pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        log.warning("could not end helper process %s", pid)


class JobManager:
    def __init__(self):
        self.jobs: dict[str, Job] = {}
        self.lock = threading.RLock()
        self.lanes = {"general": queue.Queue(), "office": queue.Queue()}
        for lane, count in (("general", settings.workers), ("office", 1)):
            for i in range(count):
                threading.Thread(target=self._loop, args=(self.lanes[lane],), daemon=True, name=f"{lane}-{i}").start()

    def submit(self, op: str, inputs: list[dict], options: dict, out_root: Path, file_ids: list[str]) -> Job:
        job = Job(op=op, inputs=inputs, options=options, out_dir=out_root, file_ids=file_ids)
        job.out_dir = out_root / job.id
        job.out_dir.mkdir(parents=True)
        with self.lock:
            self.jobs[job.id] = job
        self.lanes[OPERATIONS[op].lane].put(job)
        return job

    def get(self, job_id: str) -> Job:
        job = self.jobs.get(job_id)
        if not job:
            raise UserError("This result has been deleted. Convert the file again.", "gone")
        return job

    def cancel(self, job: Job) -> None:
        with self.lock:
            if job.status == "queued":
                self._finish(job, "cancelled")
            elif job.status == "running":
                self._end(job, "cancel")

    def forget(self, job: Job) -> None:
        self.cancel(job)
        job.done.wait(20)
        with self.lock:
            self.jobs.pop(job.id, None)
        shutil.rmtree(job.out_dir, ignore_errors=True)

    def shutdown(self) -> None:
        for job in list(self.jobs.values()):
            self.cancel(job)
        for job in list(self.jobs.values()):
            job.done.wait(5)

    def _end(self, job: Job, why: str) -> None:
        with self.lock:
            if job.status != "running" or job.stop:
                return
            job.stop = why
            if job.proc:
                job.proc.kill()
            helpers = list(job.helpers)
        for pid in helpers:
            _kill_pid(pid)

    def _finish(self, job: Job, status: str, error: str | None = None, code: str | None = None) -> None:
        job.status, job.error, job.code = status, error, code
        job.finished_at = time.time()
        job.proc = None
        if status != "done":
            job.outputs = []
            shutil.rmtree(job.out_dir, ignore_errors=True)
        job.done.set()

    def _loop(self, lane: queue.Queue) -> None:
        while True:
            job = lane.get()
            with self.lock:
                if job.status != "queued":
                    continue
                job.status = "running"
            started = time.monotonic()
            try:
                self._run(job)
            except Exception:
                log.exception("job %s broke", job.id)
                self._finish(job, "failed", "Something went wrong inside Fyltrix. Try again.", "internal")
            log.info(json.dumps({"job": job.id, "op": job.op, "status": job.status, "code": job.code,
                                 "seconds": round(time.monotonic() - started, 2)}))

    def _run(self, job: Job) -> None:
        office = OPERATIONS[job.op].lane == "office"
        command, env = worker_command()
        uses_reflow = job.op == "pdf.to_word" and sys.platform == "win32"
        reflow_before = set(_pids("pdfreflow.exe")) if uses_reflow else set()
        errors = open(job.out_dir / "worker.log", "w+b")
        flags = 0x08000000 if sys.platform == "win32" else 0  # no console window
        proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors, env=env,
                                cwd=None if getattr(sys, "frozen", False) else Path(__file__).parents[1], creationflags=flags)
        with self.lock:
            job.proc = proc
            if job.stop:
                proc.kill()
        handle = limits.confine(proc, settings.worker_memory_mb)
        timer = threading.Timer(settings.office_timeout_seconds if office else settings.timeout_seconds, self._end, (job, "timeout"))
        timer.daemon = True
        timer.start()
        final = None
        try:
            request = {"op": job.op, "inputs": job.inputs, "options": job.options, "out_dir": str(job.out_dir),
                       "memory_mb": settings.worker_memory_mb}
            try:
                proc.stdin.write(json.dumps(request).encode() + b"\n")
                proc.stdin.close()
            except OSError:
                pass
            for line in proc.stdout:
                message = json.loads(line)
                kind = message["event"]
                if kind == "progress":
                    job.progress = {"done": message["done"], "total": message["total"]}
                elif kind == "process":
                    with self.lock:
                        job.helpers.append(message["pid"])
                        ended = job.stop
                    if ended:
                        _kill_pid(message["pid"])
                else:
                    final = message
            proc.wait()
        finally:
            timer.cancel()
            limits.release(handle)
            proc.stdout.close()
            errors.seek(0)
            detail = errors.read()[-4000:].decode("utf-8", "replace").strip()
            errors.close()
        if office and not (final and final["event"] == "result"):
            restore_pdf_notice()
            if uses_reflow:
                # Windows may still be starting Word's PDF converter after Word itself was ended.
                time.sleep(1)
                for pid in set(_pids("pdfreflow.exe")) - reflow_before:
                    _kill_pid(pid)
        if job.stop == "cancel":
            self._finish(job, "cancelled")
        elif job.stop == "timeout":
            self._finish(job, "failed", "This file took too long, so it was stopped. Try a smaller file.", "timeout")
        elif final and final["event"] == "result":
            job.outputs, job.warnings, job.info = final["outputs"], final["warnings"], final["info"]
            self._finish(job, "done")
        else:
            if detail:
                log.warning("worker for %s said: %s", job.op, detail)
            for pid in job.helpers:
                _kill_pid(pid)
            if final:
                self._finish(job, "failed", final["message"], final["code"])
            else:
                self._finish(job, "failed", "The converter stopped unexpectedly on this file. Your other files aren’t affected.", "crash")
