"""Run the actual web/api/predict.py handler with the generated site on loopback."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from web.api.predict import handler


class Site(handler, SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path.split("?")[0] != "/api/predict":
            return self.send_error(404)
        super().do_POST()


def make_server():
    root = Path(__file__).resolve().parent / "web"
    return ThreadingHTTPServer(("127.0.0.1", 17861), partial(Site, directory=str(root)))


if __name__ == "__main__":
    with make_server() as server:
        print("Spore is running at http://127.0.0.1:17861", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
