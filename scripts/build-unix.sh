#!/usr/bin/env bash
# Builds the Linux (AppImage, deb) or macOS (dmg) app into desktop/release. Run it on that system.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x backend/.venv/bin/python ] || python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -q -r backend/requirements-dev.txt
(cd frontend && npm ci && npm run build)
(cd backend && .venv/bin/python -m PyInstaller -y --log-level WARN fyltrix-engine.spec)
if [ "$(uname)" = Darwin ]; then target=--mac; else target=--linux; fi
(cd desktop && npm ci && npm run dist -- "$target")
echo "Done. See desktop/release"
