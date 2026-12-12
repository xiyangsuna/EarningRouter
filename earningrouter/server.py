"""本地服务（标准库 http.server）：API + 静态前端托管。

安全边界与 Node 版一致：只绑 127.0.0.1、Host 校验、私有路径拦截、
刷新接口需本站 Origin + 自定义头 + 限频。
"""
from __future__ import annotations

import json
import mimetypes
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .health import health_payload
from .platforms import PLATFORMS, SOURCES
from .scheduler import Scheduler
from .store import Store

ROOT = Path(__file__).resolve().parent.parent
_PRIVATE_PATH = re.compile(r"(^|/)(data|server|tests|earningrouter|tests_py|\.git)(/|$)", re.I)
_ENV_PATH = re.compile(r"(^|/)\.env(/|$|\.)", re.I)


def make_handler(store: Store, scheduler: Scheduler, port: int, static_dir: Path):
    state = {"last_refresh": 0.0}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def _send(self, status, body: bytes, content_type="text/plain; charset=utf-8",
                  cache="no-store"):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, status, value):
            self._send(status, json.dumps(value, ensure_ascii=False).encode(),
                       "application/json; charset=utf-8")

        def _handle(self):
            host = self.headers.get("Host") or ""
            if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                self._send(403, b"Invalid host")
                return
            try:
                pathname = unquote(urlsplit(self.path).path)
            except ValueError:
                self._send(400, b"")
                return
            try:
                if pathname in ("/api/health", "/health") and self.command == "GET":
                    self._json(200, health_payload(
                        store.snapshot(),
                        {"running": True, "lastTick": scheduler.last_tick}))
                    return
                if pathname == "/api/catalog" and self.command == "GET":
                    self._json(200, {**store.snapshot(), "scheduler": {
                        "running": True, "activeSources": sorted(scheduler.running),
                        "lastTick": scheduler.last_tick, "mode": "local",
                        "jobIntervalHours": 6, "platformIntervalHours": 24}})
                    return
                if pathname == "/api/sources" and self.command == "GET":
                    snapshot = store.snapshot()
                    self._json(200, {
                        "generatedAt": snapshot["generatedAt"], "stats": snapshot["stats"],
                        "sources": [{k: v for k, v in s.items() if k != "cache"}
                                    for s in snapshot["sources"]],
                        "runs": snapshot["runs"]})
                    return
                if pathname == "/api/refresh" and self.command == "POST":
                    if self.headers.get("Origin") != f"http://{host}" \
                            or self.headers.get("X-EarningRouter-Action") != "refresh":
                        self._json(403, {"error": "仅允许本站发起更新检查。"})
                        return
                    if time.time() - state["last_refresh"] < 10:
                        self._json(429, {"error": "请稍后再检查，采集仍遵守来源更新间隔。"})
                        return
                    if int(self.headers.get("Content-Length") or 0) > 1000:
                        self._json(413, {"error": "请求过大。"})
                        return
                    state["last_refresh"] = time.time()
                    threading.Thread(target=scheduler.tick, daemon=True).start()
                    self._json(202, {"message": "已检查到期来源；未到更新周期的来源不会重复请求。"})
                    return
                if pathname.startswith("/api/"):
                    self._json(404, {"error": "接口不存在。"})
                    return
                if _PRIVATE_PATH.search(pathname) or _ENV_PATH.search(pathname) \
                        or ".." in pathname or "\\" in pathname \
                        or "/@fs/" in pathname or pathname == "/package-lock.json":
                    self._send(403, b"Private path")
                    return
                if self.command not in ("GET", "HEAD"):
                    self._send(405, b"")
                    return
                self._serve_static(pathname)
            except Exception as error:  # 与 Node 版一致：不泄露内部细节
                print(f"Request failed: {error}")
                try:
                    self._json(500, {"error": "服务暂时无法完成请求。"})
                except Exception:
                    pass

        def _serve_static(self, pathname: str):
            relative = pathname.lstrip("/") or "index.html"
            target = (static_dir / relative).resolve()
            if static_dir.resolve() not in target.parents and target != static_dir.resolve():
                self._send(403, b"Private path")
                return
            if not target.is_file():
                target = static_dir / "index.html"  # SPA 回退
            if not target.is_file():
                self._send(404, "前端尚未构建：先运行 npm run build，或使用公网版。".encode())
                return
            content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if content_type.startswith("text/") or content_type == "application/json":
                content_type += "; charset=utf-8"
            self._send(200, target.read_bytes(), content_type, cache="no-cache")

        do_GET = _handle
        do_HEAD = _handle
        do_POST = _handle

    return Handler


def serve(port: int = 5186, db_path=None, static_dir=None, start_scheduler: bool = True):
    db = Path(db_path) if db_path else ROOT / "data" / "earningrouter.sqlite"
    db.parent.mkdir(parents=True, exist_ok=True)
    store = Store(str(db), SOURCES, PLATFORMS)
    scheduler = Scheduler(store, PLATFORMS)
    static = Path(static_dir) if static_dir else ROOT / "dist"
    server = ThreadingHTTPServer(("127.0.0.1", port),
                                 make_handler(store, scheduler, port, static))
    print(f"EarningRouter ready at http://127.0.0.1:{port}/ (python)")
    if start_scheduler:
        scheduler.start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        scheduler.stop()
        server.server_close()
        store.close()
