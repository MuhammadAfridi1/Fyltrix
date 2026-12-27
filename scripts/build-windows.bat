@echo off
rem Builds the Windows installer and portable app into desktop\release
setlocal
cd /d "%~dp0.."
if not exist backend\.venv\Scripts\python.exe python -m venv backend\.venv || exit /b 1
backend\.venv\Scripts\python -m pip install -q -r backend\requirements-dev.txt || exit /b 1
pushd frontend & call npm ci && call npm run build || exit /b 1
popd
pushd backend & .venv\Scripts\python -m PyInstaller -y --log-level WARN fyltrix-engine.spec || exit /b 1
popd
pushd desktop & call npm ci && call npm run dist -- --win || exit /b 1
popd
echo Done. See desktop\release
