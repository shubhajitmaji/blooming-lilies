"""Python backend server for the Glowing Lilies interactive web app."""

from __future__ import annotations

import argparse
import json
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict

ROOT_DIR = Path(__file__).resolve().parent

SCENE_CONFIG: Dict[str, Any] = {
    "flowers": 11,
    "buds": 4,
    "intro_duration": 4.4,
    "scanlines": True,
    "auto_sway": True,
}

PULSE_STATS: Dict[str, int] = {"count": 0}


class LiliesHandler(SimpleHTTPRequestHandler):
    """Serves static frontend assets and lightweight JSON API endpoints."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def _send_json(self, status: HTTPStatus, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {"status": "ok", "flowers": SCENE_CONFIG["flowers"], "buds": SCENE_CONFIG["buds"]},
            )
            return
        if self.path == "/api/config":
            self._send_json(HTTPStatus.OK, SCENE_CONFIG)
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path == "/api/pulse":
            length = int(self.headers.get("Content-Length", "0"))
            _ = self.rfile.read(length) if length > 0 else b""
            PULSE_STATS["count"] += 1
            self._send_json(HTTPStatus.OK, {"status": "ok", "pulses": PULSE_STATS["count"]})
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Glowing Lilies Python backend.")
    parser.add_argument("--host", type=str, default="127.0.0.1", help="Host interface to bind.")
    parser.add_argument("--port", type=int, default=8000, help="Port to listen on.")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), LiliesHandler)
    print(f"Glowing Lilies server running at http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
