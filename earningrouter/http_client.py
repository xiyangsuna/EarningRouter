"""合规 HTTP 客户端：SSRF 白名单、私网拦截、robots、限流冷却。

与 Node 版 server/connectors.mjs 的 request()/collectPlatform 边界一致：
只访问 https 公开地址，跳转逐跳校验，429 进入冷却，401/403 标记
blocked，绝不绕过登录/验证码/访问限制。零第三方依赖。
"""
from __future__ import annotations

import ipaddress
import re
import inspect
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import timezone
from email.utils import parsedate_to_datetime

USER_AGENT = "EarningRouter/1.0 (public-source-reader)"


class SourceError(Exception):
    def __init__(self, message: str, status: str = "error", retry_after: float | None = None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after  # epoch 毫秒


def safe_url(value, hosts=None) -> str | None:
    try:
        url = urllib.parse.urlsplit(str(value))
    except (ValueError, AttributeError):
        return None
    if url.scheme != "https" or url.username or url.password:
        return None
    try:
        port = url.port
    except ValueError:
        return None
    if port and port != 443:
        return None
    host = (url.hostname or "").lower()
    if not host or host == "localhost" or "." not in host or host.endswith(".local"):
        return None
    try:
        ipaddress.ip_address(host)
        return None  # IP 直连一律拒绝
    except ValueError:
        pass
    if hosts and host not in hosts:
        return None
    # JS URL 会把主机名小写化
    netloc = host + (f":{port}" if port else "")
    return urllib.parse.urlunsplit(url._replace(netloc=netloc))


def _is_private_ip(ip: str) -> bool:
    # 与 Node 版 privateIP() 逐段一致（注意：不含 198.18.0.0/15 基准测试段，
    # 部分网络环境用它做 fake-IP 代理 DNS，Node 版同样放行）。
    if ":" in ip:
        low = ip.lower()
        # NAT64(64:ff9b::/96)/IPv4-mapped(::ffff:/96)：内嵌 IPv4 决定公私，
        # Actions 等环境 DNS64 会把 api.github.com 等解析成 NAT64 地址，
        # 一刀切拦截会误杀公开 API（v0.14 GitHub 采集被拒根因）。
        try:
            packed = ipaddress.IPv6Address(low).packed
        except ValueError:
            return True
        if low.startswith("64:ff9b:") or low.startswith("::ffff:"):
            return _is_private_ip(".".join(str(b) for b in packed[-4:]))
        return (low in ("::", "::1")
                or bool(re.match(r"^(fc|fd|fe8|fe9|fea|feb)", low))
                or low.startswith("2001:db8:") or low.startswith("2001:0db8:")
                or low.startswith("100:"))
    try:
        a, b = (int(part) for part in ip.split(".")[:2])
    except ValueError:
        return True
    return (a == 0 or a == 10 or a == 127 or a >= 224
            or (a == 169 and b == 254) or (a == 172 and 16 <= b <= 31)
            or (a == 192 and b == 168) or (a == 100 and 64 <= b <= 127))


class Response:
    def __init__(self, status: int, headers, text: str, url: str, raw: bytes = b""):
        self.status = status
        self.raw = raw  # 原始字节（gzip sitemap 等二进制响应用）
        self.headers = headers  # email.message.Message，可 .get()
        self.text = text
        self.url = url


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


def call_fetcher(fetcher, url, **kwargs):
    """按 fetcher 签名过滤 kwargs（兼容测试 mock 的窄签名），并透传 timeout。"""
    try:
        params = inspect.signature(fetcher).parameters
    except (TypeError, ValueError):
        params = {}
    if params and not any(p.kind == inspect.Parameter.VAR_KEYWORD
                          for p in params.values()):
        kwargs = {k: v for k, v in kwargs.items() if k in params}
    return fetcher(url, **kwargs)


def _resolve(host: str, deadline: float):
    """DNS 解析带超时：getaddrinfo 本身无超时参数，慢 DNS 可无限挂起。"""
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise SourceError("来源请求超时（DNS 阶段）。")
    box = {}

    def work():
        try:
            box["infos"] = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
        except BaseException as error:  # noqa: BLE001
            box["error"] = error

    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    thread.join(min(5.0, remaining))
    if thread.is_alive():
        raise SourceError("来源域名解析超时。")
    if "error" in box:
        error = box["error"]
        raise SourceError(f"来源域名解析失败：{getattr(error, 'strerror', None) or error}")
    return box["infos"]


def request(url: str, headers: dict | None = None, allowed_hosts=None,
            max_bytes: int = 8_000_000, timeout: float = 15.0,
            method: str = "GET", body: bytes | None = None) -> Response:
    """请求公开来源（默认 GET；POST 仅用于官方 API 取 token 等）。
    timeout 为含 DNS/跳转/读体的总时限（非单次 socket 超时，
    防慢速滴流响应无限拖延）；跳转最多 3 跳，逐跳做白名单与私网校验。"""
    deadline = time.monotonic() + max(0.1, float(timeout))
    if allowed_hosts is None:
        allowed_hosts = [urllib.parse.urlsplit(url).hostname]
    current = url
    for _hop in range(4):
        if not safe_url(current, allowed_hosts):
            raise SourceError("来源或跳转域名不在允许范围。", "blocked")
        host = urllib.parse.urlsplit(current).hostname
        infos = _resolve(host, deadline)
        if any(_is_private_ip(info[4][0]) for info in infos):
            raise SourceError("拒绝访问非公开网络地址。", "blocked")
        req = urllib.request.Request(current, method=method,
                                     data=body if _hop == 0 else None, headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json,text/html,text/plain;q=0.8",
            **(headers or {}),
        })
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError("来源请求超时。")
        try:
            with _OPENER.open(req, timeout=remaining) as resp:
                status, resp_headers = resp.status, resp.headers
                if status == 304:
                    return Response(304, resp_headers, "", current)
                declared = resp_headers.get("Content-Length")
                if declared and declared.isdigit() and int(declared) > max_bytes:
                    raise SourceError("响应超过采集大小限制。")
                chunks, total = [], 0
                while True:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise SourceError("来源请求超时（读取响应阶段）。")
                    # 每块读取都受剩余总时限约束，慢速滴流无法重置计时
                    try:
                        resp.fp.raw._sock.settimeout(remaining)  # type: ignore[attr-defined]
                    except Exception:
                        pass
                    chunk = resp.read(min(65536, max_bytes + 1 - total))
                    if not chunk:
                        break
                    chunks.append(chunk)
                    total += len(chunk)
                    if total > max_bytes:
                        raise SourceError("响应超过采集大小限制。")
                body = b"".join(chunks)
                return Response(status, resp_headers, body.decode("utf-8", "replace"), current, body)
        except urllib.error.HTTPError as error:
            status, resp_headers = error.code, error.headers
            if status in (301, 302, 303, 307, 308):
                location = resp_headers.get("Location") if resp_headers else None
                if not location:
                    raise SourceError("来源跳转缺少目标。")
                current = urllib.parse.urljoin(current, location)
                continue
            if status == 304:
                return Response(304, resp_headers, "", current)
            if status == 429:
                raw = resp_headers.get("Retry-After") if resp_headers else None
                seconds = 3600.0
                if raw and raw.strip().isdigit():
                    seconds = float(raw.strip())
                elif raw:
                    try:
                        dt = parsedate_to_datetime(raw)
                        if dt.tzinfo is None:
                            dt = dt.replace(tzinfo=timezone.utc)
                        seconds = max(0.0, dt.timestamp() - time.time())
                    except (TypeError, ValueError):
                        pass
                raise SourceError(
                    "平台限流，已进入冷却，不绕过限制。", "limited",
                    time.time() * 1000 + max(60000.0, seconds * 1000),
                )
            raise SourceError(
                f"来源返回 HTTP {status}。",
                "blocked" if status in (401, 403) else "error",
            )
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            raise SourceError(f"来源请求失败：{getattr(error, 'reason', error)}")
    raise SourceError("来源跳转次数超过限制。")


# --- robots.txt -----------------------------------------------------------
_robots_cache: dict[str, tuple[object, float]] = {}


def robots_allowed(url: str, allowed_hosts, fetcher=request) -> bool:
    """按 robots.txt 判断是否允许采集；404 视为无限制，其余错误上抛。"""
    import urllib.robotparser

    parts = urllib.parse.urlsplit(url)
    origin = f"{parts.scheme}://{parts.netloc}"
    cached = _robots_cache.get(origin)
    if not cached or cached[1] < time.time():
        parser = urllib.robotparser.RobotFileParser()
        try:
            resp = call_fetcher(fetcher, f"{origin}/robots.txt", allowed_hosts=allowed_hosts, max_bytes=500_000, timeout=8.0)
            if "text/html" in (resp.headers.get("Content-Type") or ""):
                raise SourceError("robots 返回验证页面，暂不采集。", "blocked")
            parser.parse(resp.text.splitlines())
        except SourceError as error:
            if "HTTP 404" in str(error):
                parser.parse([])
            else:
                raise
        cached = (parser, time.time() + 86400)
        _robots_cache[origin] = cached
    return cached[0].can_fetch("EarningRouter", url)
