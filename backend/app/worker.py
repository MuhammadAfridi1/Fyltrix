"""Runs ONE operation in its own process: a crash, hang or memory blow-up ends only this process.

It reads one JSON request from stdin and writes JSON lines to stdout.
"""
import json
import logging
import os
import sys
import traceback

from .errors import UserError


class Context:
    def __init__(self, emit, out_dir: str):
        self._emit = emit
        self.out_dir = out_dir
        self.warnings: list[str] = []
        self.outputs: list[dict] = []

    def warn(self, text: str) -> None:
        if text not in self.warnings:
            self.warnings.append(text)

    def progress(self, done: int, total: int) -> None:
        self._emit({"event": "progress", "done": done, "total": total})

    def owns_process(self, pid: int) -> None:
        """Tells the engine about a helper program this worker started, so it can be ended on a timeout."""
        self._emit({"event": "process", "pid": pid})

    def new_output(self, name: str) -> str:
        path = os.path.join(self.out_dir, f"{len(self.outputs):05d}.bin")
        self.outputs.append({"path": path, "name": name})
        return path


def run_worker() -> int:
    # Libraries may print. Keep the real stdout for our messages and send everything else to stderr.
    channel = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)

    def emit(message: dict) -> None:
        channel.write(json.dumps(message) + "\n")
        channel.flush()

    logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
    request = json.loads(sys.stdin.buffer.readline())
    from .limits import confine_self
    from .operations import OPERATIONS
    if OPERATIONS[request["op"]].lane != "office":
        confine_self(request["memory_mb"])
    ctx = Context(emit, request["out_dir"])
    try:
        info = OPERATIONS[request["op"]].load()(ctx, request["inputs"], request["options"])
        for out in ctx.outputs:
            out["size"] = os.path.getsize(out["path"])
            if not out["size"]:
                raise RuntimeError(f"empty output: {out['name']}")
        emit({"event": "result", "outputs": ctx.outputs, "warnings": ctx.warnings, "info": info})
        return 0
    except UserError as e:
        emit({"event": "error", "message": e.message, "code": e.code})
    except MemoryError:
        emit({"event": "error", "message": "This file needs more memory than Fyltrix allows. Try a smaller file.", "code": "memory"})
    except Exception:
        traceback.print_exc()
        emit({"event": "error", "message": "This file couldn’t be processed. It may be damaged or use features Fyltrix can’t read.", "code": "failed"})
    return 1
