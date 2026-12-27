"""python -m app            starts the engine
python -m app --worker   runs one job (used internally)"""
import sys


def serve() -> None:
    import logging
    import os
    import socket
    import threading

    import uvicorn

    from .config import settings
    from .main import app

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    sock = socket.socket()
    if sys.platform != "win32":
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((settings.host, settings.port))
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False, timeout_graceful_shutdown=3))

    if "--with-parent" in sys.argv:
        def follow_parent():
            # The desktop shell holds our stdin open. When it closes or crashes, stop too.
            while os.read(0, 1024):
                pass
            server.should_exit = True
        threading.Thread(target=follow_parent, daemon=True).start()

    print(f"FYLTRIX_PORT={sock.getsockname()[1]}", flush=True)
    server.run(sockets=[sock])


if __name__ == "__main__":
    if "--worker" in sys.argv:
        from .worker import run_worker
        sys.exit(run_worker())
    serve()
