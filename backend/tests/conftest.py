import os
import tempfile

os.environ["FYLTRIX_TOKEN"] = "test-token"
os.environ["FYLTRIX_DATA_DIR"] = tempfile.mkdtemp(prefix="fyltrix-test-")
os.environ["FYLTRIX_WORKERS"] = "4"
os.environ["FYLTRIX_OFFICE_TIMEOUT_SECONDS"] = "60"

import pytest
from fastapi.testclient import TestClient


class Api:
    def __init__(self, client):
        self.c = client

    def add(self, name, data, ok=True):
        r = self.c.post("/api/files", params={"name": name}, content=data)
        assert (r.status_code == 200) == ok, r.text
        return r.json()

    def run(self, op, files, options=None, **more):
        ids = [f["id"] for f in files]
        r = self.c.post("/api/jobs", json={"op": op, "files": ids, "options": options or {}, **more})
        assert r.status_code == 200, r.text
        jobs = self.c.app.state.jobs
        for j in r.json():
            assert jobs.jobs[j["id"]].done.wait(100)
        return self.c.get("/api/jobs", params={"ids": ",".join(j["id"] for j in r.json())}).json()

    def one(self, op, files, options=None, **more):
        job = self.run(op, files, options, **more)[0]
        assert job["status"] == "done", job
        return job

    def output(self, job, index=0):
        r = self.c.get(f"/api/jobs/{job['id']}/outputs/{index}")
        assert r.status_code == 200
        return r.content


@pytest.fixture(scope="session")
def api():
    from app.main import app
    with TestClient(app, base_url="http://127.0.0.1", headers={"x-fyltrix-token": "test-token"}) as client:
        yield Api(client)
