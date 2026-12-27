"""The local API. It listens on this computer only and every call needs the token made at start-up."""
import asyncio
import hmac
import logging
import shutil
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from .config import settings
from .engines import office
from .errors import UserError
from .jobs import JobManager
from .names import clean_name, unique_name
from .operations import INTERNAL, OPERATIONS
from .storage import Storage

log = logging.getLogger("fyltrix")
STATUS = {"gone": 404, "too_large": 413, "full": 507, "token": 401}


class JobRequest(BaseModel):
    op: str
    files: list[str] = Field(min_length=1)
    options: dict = {}
    # Per-file options (such as a different format) and PDF passwords, both by file id.
    each: dict[str, dict] = {}
    passwords: dict[str, str] = {}


class SaveRequest(BaseModel):
    jobs: list[str] = Field(min_length=1)
    folder: str | None = None  # save every result here
    path: str | None = None    # or save one result, or a .zip of all of them, here


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not settings.token and not settings.dev:
        raise RuntimeError("FYLTRIX_TOKEN is not set")
    office.restore_pdf_notice()  # in case an earlier run was cut off
    app.state.jobs = JobManager()
    app.state.storage = Storage(app.state.jobs)
    app.state.office = await asyncio.to_thread(office.available)
    yield
    await asyncio.to_thread(app.state.jobs.shutdown)
    app.state.storage.close()


app = FastAPI(title="Fyltrix engine", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(UserError)
async def user_error(_: Request, e: UserError):
    return JSONResponse({"message": e.message, "code": e.code}, STATUS.get(e.code, 400))


@app.middleware("http")
async def guard(request: Request, call_next):
    # A web page open in a browser must not be able to reach this service, even through DNS tricks.
    host = (request.headers.get("host") or "").rsplit(":", 1)[0]
    if host not in ("127.0.0.1", "localhost"):
        return JSONResponse({"message": "Not allowed."}, 403)
    if request.url.path.startswith("/api/") and settings.token:
        if not hmac.compare_digest(request.headers.get("x-fyltrix-token", "").encode(), settings.token.encode()):
            return JSONResponse({"message": "Not allowed."}, 401)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/status")
async def status(request: Request):
    return {"ok": True, "office": request.app.state.office,
            "limits": {"batch": settings.max_batch, "fileMb": settings.max_file_mb, "retentionMinutes": settings.retention_minutes}}


@app.post("/api/files")
async def add_file(request: Request, name: str):
    storage, jobs = request.app.state.storage, request.app.state.jobs
    limit = settings.max_file_mb * 1024 * 1024
    too_big = UserError(f"This file is larger than {settings.max_file_mb} MB, which is the limit.", "too_large")
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise too_big
    if await asyncio.to_thread(storage.used_bytes) > settings.max_total_mb * 1024 * 1024 or shutil.disk_usage(storage.root).free < 1024 ** 3:
        raise UserError("There isn’t enough working space. Remove some files from the list and try again.", "full")
    item = storage.create(name)
    try:
        with open(item.path, "wb") as f:
            async for chunk in request.stream():
                item.size += len(chunk)
                if item.size > limit:
                    raise too_big
                await asyncio.to_thread(f.write, chunk)
        job = jobs.submit("probe", [{"path": str(item.path), "name": item.name}], {}, item.dir, [])
        await asyncio.to_thread(job.done.wait)
        if job.status != "done":
            raise UserError(job.error or "This file couldn’t be read.", job.code or "failed")
        item.info = job.info
        made = job.out_dir / "preview.webp"
        if made.exists():
            made.replace(item.dir / "preview.webp")
        jobs.forget(job)
    except BaseException:
        shutil.rmtree(item.dir, ignore_errors=True)
        raise
    storage.files[item.id] = item
    return item.public()


@app.delete("/api/files/{file_id}")
def remove_file(request: Request, file_id: str):
    item = request.app.state.storage.files.get(file_id)
    if item:
        request.app.state.storage.delete(item)
    return {"ok": True}


@app.get("/api/files/{file_id}/preview")
def file_preview(request: Request, file_id: str):
    path = request.app.state.storage.get(file_id).dir / "preview.webp"
    if not path.exists():
        raise UserError("There’s no preview for this file.", "gone")
    return FileResponse(path, media_type="image/webp")


@app.post("/api/jobs")
def start_jobs(request: Request, body: JobRequest):
    """One job for each file, or a single job for operations that combine files."""
    storage, jobs = request.app.state.storage, request.app.state.jobs
    op = OPERATIONS.get(body.op)
    if not op or body.op == "probe":
        raise UserError("Unknown tool.", "options")
    if len(set(body.files)) != len(body.files):
        raise UserError("The same file is listed twice.", "options")
    if len(body.files) > settings.max_batch:
        raise UserError(f"You can convert up to {settings.max_batch} files at a time.", "options")
    items = [storage.get(i) for i in body.files]
    for item in items:
        if item.info["kind"] not in op.kinds:
            raise UserError(f"{item.name} can’t be used with this tool.", "options")
    source = lambda i: {"path": str(i.path), "name": i.name, "format": i.info["format"], "password": body.passwords.get(i.id)}
    if op.many:
        made = [jobs.submit(body.op, [source(i) for i in items], body.options, storage.root / "jobs", body.files)]
    else:
        made = [jobs.submit(body.op, [source(i)], {**body.options, **body.each.get(i.id, {})}, storage.root / "jobs", [i.id]) for i in items]
    return [j.public() for j in made]


@app.get("/api/jobs")
def list_jobs(request: Request, ids: str):
    known = request.app.state.jobs.jobs
    return [known[i].public() if i in known else {"id": i, "status": "gone"} for i in ids.split(",")[:200]]


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(request: Request, job_id: str):
    jobs = request.app.state.jobs
    jobs.cancel(jobs.get(job_id))
    return {"ok": True}


@app.get("/api/jobs/{job_id}/preview")
def job_preview(request: Request, job_id: str):
    job = request.app.state.jobs.get(job_id)
    path = job.out_dir / "preview.webp"
    if job.status != "done" or not path.exists():
        raise UserError("There’s no preview for this result.", "gone")
    return FileResponse(path, media_type="image/webp")


@app.get("/api/jobs/{job_id}/outputs/{index}")
def job_output(request: Request, job_id: str, index: int, inline: bool = False):
    job = request.app.state.jobs.get(job_id)
    if job.status != "done" or not 0 <= index < len(job.outputs):
        raise UserError("This result isn’t available.", "gone")
    out = job.outputs[index]
    if inline and out["name"].endswith(".jpg"):
        return FileResponse(out["path"], media_type="image/jpeg")
    return FileResponse(out["path"], media_type="application/octet-stream",
                        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(out['name'])}"})


@app.post("/api/save")
def save(request: Request, body: SaveRequest):
    """Copies results to a place the person picked in the system's own save window. Never overwrites in a folder."""
    outputs = []
    for job_id in body.jobs:
        job = request.app.state.jobs.get(job_id)
        if job.status != "done" or job.op in INTERNAL:
            raise UserError("Some results aren’t ready yet.", "options")
        outputs += job.outputs
    try:
        if body.folder:
            folder = Path(body.folder)
            if not folder.is_absolute() or not folder.is_dir():
                raise UserError("That folder doesn’t exist.", "options")
            for out in outputs:
                target = folder / unique_name(clean_name(out["name"]), lambda n: (folder / n).exists())
                _copy(out["path"], target)
            return {"count": len(outputs), "path": str(folder)}
        target = Path(body.path or "")
        if not target.is_absolute() or not target.parent.is_dir():
            raise UserError("That folder doesn’t exist.", "options")
        if target.suffix.lower() == ".zip":
            _zip(outputs, target)
        elif len(outputs) == 1:
            _copy(outputs[0]["path"], target)
        else:
            raise UserError("Choose a folder to save several files.", "options")
        return {"count": len(outputs), "path": str(target)}
    except PermissionError:
        raise UserError("Fyltrix isn’t allowed to save there, or the file is open in another app.", "options")
    except OSError as e:
        log.warning("save failed: %s", e)
        raise UserError("The files couldn’t be saved. Check that the disk isn’t full.", "options")


def _copy(source: str, target: Path) -> None:
    part = target.with_name(target.name + ".part")
    try:
        shutil.copyfile(source, part)
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)


def _zip(outputs: list[dict], target: Path) -> None:
    part = target.with_name(target.name + ".part")
    taken: set[str] = set()
    try:
        with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for out in outputs:
                name = unique_name(clean_name(out["name"]), lambda n: n.lower() in taken)
                taken.add(name.lower())
                z.write(out["path"], name)
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)


if settings.ui_dir and settings.ui_dir.is_dir():
    _ui = settings.ui_dir.resolve()

    @app.get("/{path:path}")
    def ui(path: str):
        if path.startswith("api/"):
            raise UserError("Not found.", "gone")
        wanted = (_ui / path).resolve()
        if path and wanted.is_relative_to(_ui) and wanted.is_file():
            return FileResponse(wanted)
        return FileResponse(_ui / "index.html")
