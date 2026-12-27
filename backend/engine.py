"""Entry point for the standalone engine that ships inside the desktop app."""
import sys

if "--worker" in sys.argv:
    from app.worker import run_worker
    sys.exit(run_worker())

from app.__main__ import serve

serve()
