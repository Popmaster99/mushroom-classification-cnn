"""Exercise the local Vercel handler in Chrome."""
import subprocess
from threading import Thread

from serve import make_server


if __name__ == "__main__":
    with make_server() as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            subprocess.run(["node", "deploy/smoke.cjs"], check=True)
        finally:
            server.shutdown()
