#!/usr/bin/env bash
# Builds the Linux app (AppImage and deb) into desktop/release. Run it on Linux.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x backend/.venv/bin/python ] || python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -q -r backend/requirements-dev.txt
(cd frontend && npm ci && npm run build)
(cd backend && .venv/bin/python -m PyInstaller -y --log-level WARN fyltrix-engine.spec)
(cd desktop && npm ci && npm run dist -- --linux)
echo "Done. See desktop/release"
