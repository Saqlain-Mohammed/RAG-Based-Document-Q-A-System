"""Entry point — python run.py"""
import os

import uvicorn

# Binds to localhost by default. The app now has accounts and session cookies,
# and it serves plain HTTP — exposing it on 0.0.0.0 would put those cookies on
# the local network in cleartext. Set HOST=0.0.0.0 deliberately (behind HTTPS)
# if you actually want it reachable from other machines.
HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "8000"))
RELOAD = os.getenv("RELOAD", "1") not in ("0", "false", "False")

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host=HOST,
        port=PORT,
        reload=RELOAD,
        # Watch only source directories: uploads and the database live under
        # data/, and reloading whenever a user uploads a file would kill the
        # request that is still processing it.
        reload_dirs=["app", "static"],
    )
