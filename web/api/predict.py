"""Vercel Python function using a pinned public Hugging Face model release."""
import hashlib
import io
import json
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from threading import Lock
from urllib.parse import parse_qs, urlsplit

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
import requests

META = json.loads((Path(__file__).resolve().parents[1] / "models.json").read_text())
CACHE = Path(tempfile.gettempdir())
LOCK = Lock()
INVALID = "Invalid image. No clear mushroom detected. Try a closer photo of a mushroom."


def download(key):
    digest = META["hashes"][key]
    path = CACHE / (digest + ".onnx")
    if path.exists():
        return path
    url = f"https://huggingface.co/zapops/mushroom/resolve/{META['revision']}/onnx/{key}.onnx"
    checksum = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as stream:
        temp = Path(stream.name)
    try:
        with requests.get(url, stream=True, timeout=(10, 60)) as response, temp.open("wb") as stream:
            response.raise_for_status()
            for block in response.iter_content(1024 * 1024):
                checksum.update(block)
                stream.write(block)
        if checksum.hexdigest() != digest:
            raise RuntimeError("Downloaded weights failed verification")
        os.replace(temp, path)
        return path
    finally:
        temp.unlink(missing_ok=True)


@lru_cache(maxsize=3)
def session(key):
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 2
    settings.inter_op_num_threads = 1
    settings.enable_cpu_mem_arena = False
    settings.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(str(download(key)), settings, providers=["CPUExecutionProvider"])


def run(key, **inputs):
    net = session(key)
    return dict(zip([out.name for out in net.get_outputs()], net.run(None, inputs)))


def predict(data, model):
    labels = META["classes"]
    if model != "all" and model not in labels:
        raise ValueError("Choose an available model.")
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG","PNG","WEBP"]) as image:
            if image.width * image.height > 20_000_000:
                raise ValueError("Please use an image under 20 megapixels.")
            image = ImageOps.exif_transpose(image).convert("RGB")
            rgb = np.asarray(image.resize((224, 224), Image.Resampling.BILINEAR), dtype=np.float32)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Choose a readable JPEG, PNG or WebP photo.") from exc
    if rgb.std(axis=(0, 1)).max() < 3:
        raise ValueError(INVALID)
    rgb = np.ascontiguousarray(rgb.transpose(2, 0, 1)[None] / 255)
    # Overlap independent downloads on cold starts. Load the sessions
    # sequentially to keep peak memory within the function's budget.
    needed = ["vision"]
    if model in ("hybrid","custom","convnext","efficientnet","all"):
        needed.append("fusion")
    if model in ("dinov3","all"):
        needed.append("dino")
    missing = [k for k in needed if not (CACHE / (META["hashes"][k] + ".onnx")).exists()]
    if len(missing) > 1:
        with ThreadPoolExecutor(max_workers=len(missing)) as pool:
            list(pool.map(download, missing))
    logits = run("vision", rgb=rgb)
    if logits.pop("margin").item() < 0:
        raise ValueError(INVALID)
    x = (rgb - np.array([.485,.456,.406], np.float32)[None,:,None,None])
    x /= np.array([.229,.224,.225], np.float32)[None,:,None,None]
    if "fusion" in needed:
        logits.update(run("fusion", x=x, features=logits["features"]))
    if "dino" in needed:
        logits.update(run("dino", x=x))

    def rank(name):
        z = logits[name][0]
        scores = np.exp(z - z.max())
        scores /= scores.sum()
        return dict(model=name, predictions=[dict(species=labels[name][i], score=float(scores[i]))
                    for i in scores.argsort()[::-1][:3]])

    if model == "all":
        return dict(model="all", results=[rank(k) for k in sorted(labels, key=lambda k:k != META["default"])])
    return rank(model)


class handler(BaseHTTPRequestHandler):
    def respond(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        size = int(self.headers.get("Content-Length", 0))
        if not 0 < size <= 4 * 1024 * 1024:
            return self.respond(413, dict(error="Please choose a smaller picture."))
        model = parse_qs(urlsplit(self.path).query).get("model", [META["default"]])[0]
        data = self.rfile.read(size)
        try:
            with LOCK:
                result = predict(data, model)
        except ValueError as exc:
            return self.respond(400, dict(error=str(exc)))
        except Exception as exc:
            print("Inference failure:", type(exc).__name__, flush=True)
            return self.respond(503, dict(error="Could not load the model. Please retry shortly."))
        self.respond(200, result)
