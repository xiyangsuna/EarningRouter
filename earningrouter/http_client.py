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

# 全局网络并发上限：多组并行采集时限制同时在途请求数，避免代理/源站
# 被并发打满后全体超时（本地实测：>20 并发经共享代理延迟从 1-3s
# 涨到 >12s，整轮采集归零）。排队等待计入调用方 timeout 预算。
_NET_SEMAPHORE = threading.BoundedSemaphore(16)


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
            method: str = "GET", body: bytes | None = None,
            etag: str | None = None, last_modified: str | None = None,
            retries: int = 0) -> Response:
    """请求公开来源（默认 GET；POST 仅用于官方 API 取 token 等）。
    timeout 为含 DNS/跳转/读体的总时限（非单次 socket 超时，
    防慢速滴流响应无限拖延）；跳转最多 3 跳，逐跳做白名单与私网校验。
    etag/last_modified 给出时发条件请求（If-None-Match/If-Modified-Since），
    未变源返回 304 且不下载正文（增量采集）；retries>0 时对连接类瞬时
    失败（断连/超时）重试，429/401/403 与白名单拒绝绝不重试。"""
    if retries > 0:
        # 重试与首试共享 timeout 总预算：首试最多用 60%，重试用剩余，
        # 保证调用方「timeout=剩余预算」的硬截止数学不被重试击穿
        # （旧版重试重开满额 timeout，慢网络下整源超预算被外层丢弃）。
        started = time.monotonic()
        try:
            return request(url, headers=headers, allowed_hosts=allowed_hosts,
                           max_bytes=max_bytes,
                           timeout=max(1.5, timeout * 0.6), method=method,
                           body=body, etag=etag, last_modified=last_modified,
                           retries=0)
        except SourceError as error:
            if error.status in ("limited", "blocked") or "HTTP" in str(error):
                raise
            remaining = timeout - (time.monotonic() - started)
            if remaining < 1.5:
                raise
            time.sleep(0.5)
            return request(url, headers=headers, allowed_hosts=allowed_hosts,
                           max_bytes=max_bytes, timeout=remaining,
                           method=method,
                           body=body, etag=etag, last_modified=last_modified,
                           retries=retries - 1)
    # 全局并发闸门：排队等待计入 timeout，拿不到名额按超时处理
    queue_started = time.monotonic()
    if not _NET_SEMAPHORE.acquire(timeout=max(0.1, float(timeout))):
        raise SourceError("来源请求超时（并发排队）。")
    try:
        waited = time.monotonic() - queue_started
        return _request_once(url, headers=headers,
                             allowed_hosts=allowed_hosts,
                             max_bytes=max_bytes,
                             timeout=max(0.5, timeout - waited),
                             method=method, body=body, etag=etag,
                             last_modified=last_modified)
    finally:
        _NET_SEMAPHORE.release()


def _request_once(url: str, headers: dict | None = None, allowed_hosts=None,
                  max_bytes: int = 8_000_000, timeout: float = 15.0,
                  method: str = "GET", body: bytes | None = None,
                  etag: str | None = None,
                  last_modified: str | None = None) -> Response:
    headers = dict(headers or {})
    if etag:
        headers.setdefault("If-None-Match", etag)
    if last_modified:
        headers.setdefault("If-Modified-Since", last_modified)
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
        except Exception as error:  # http.client.IncompleteRead 等协议层异常
            raise SourceError(f"来源请求失败：{error}")
    raise SourceError("来源跳转次数超过限制。")


def scrub_surrogates(obj):
    """递归清除孤代理字符（JSON \\udXXX 转义残留）：源站 JSON 偶发
    孤代理转义，json.loads 后成为孤代理字符，后续 utf-8 严格编码
    （sqlite/文件写出）会抛错中断构建。统一替换为 U+FFFD。"""
    if isinstance(obj, str):
        return "".join("\ufffd" if 0xD800 <= ord(ch) <= 0xDFFF else ch
                       for ch in obj)
    if isinstance(obj, dict):
        return {scrub_surrogates(k): scrub_surrogates(v)
                for k, v in obj.items()}
    if isinstance(obj, list):
        return [scrub_surrogates(v) for v in obj]
    return obj


# --- 增量采集：条件请求缓存 ----------------------------------------------
def validators_from(response) -> dict:
    """从响应提取缓存校验器（ETag/Last-Modified），无则空 dict。"""
    headers = getattr(response, "headers", None)
    out = {}
    if headers is not None:
        etag = headers.get("ETag")
        modified = headers.get("Last-Modified")
        if etag:
            out["etag"] = etag
        if modified:
            out["lastModified"] = modified
    return out


class ConditionalCache:
    """URL 级条件请求缓存：未变源 304 跳过正文下载与解析（增量采集）。

    内存缓存 + 可选 JSON 文件持久化（path 给出时跨进程复用；CI 每轮
    新检出时文件不存在则退化为进程内缓存，不报错）。只缓存 GET 的
    200 响应正文与校验器；正文上限 4MB，超限只存校验器不存正文
    （304 时无正文可用则由调用方按未变处理，见 cached_request）。
    """

    MAX_BODY = 4_000_000

    def __init__(self, path=None):
        self.path = path
        self._lock = threading.Lock()
        self._entries: dict = {}
        self.stats = {"hits": 0, "misses": 0, "notModified": 0, "bytesSaved": 0}
        if path:
            try:
                import json as _json
                from pathlib import Path as _Path
                raw = _json.loads(_Path(path).read_text("utf-8"))
                if isinstance(raw, dict):
                    self._entries = raw
            except (ValueError, OSError):
                self._entries = {}

    def get(self, url: str) -> dict | None:
        with self._lock:
            entry = self._entries.get(url)
            return dict(entry) if entry else None

    def put(self, url: str, response) -> None:
        validators = validators_from(response)
        if not validators:
            return
        entry = {**validators, "fetchedAt": time.time()}
        text = getattr(response, "text", "") or ""
        if len(text.encode("utf-8", "ignore")) <= self.MAX_BODY:
            entry["text"] = text
            entry["status"] = getattr(response, "status", 200)
        with self._lock:
            self._entries[url] = entry

    def save(self) -> None:
        if not self.path:
            return
        try:
            import json as _json
            from pathlib import Path as _Path
            path = _Path(self.path)
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f"{path.name}.tmp-{__import__('os').getpid()}")
            with self._lock:
                payload = _json.dumps(self._entries, ensure_ascii=False)
            tmp.write_text(payload, "utf-8")
            tmp.replace(path)
        except (ValueError, OSError):
            pass  # 缓存落盘失败不阻断采集

    def snapshot_stats(self) -> dict:
        with self._lock:
            return {**self.stats, "entries": len(self._entries)}


def cached_request(url: str, cache: ConditionalCache | None, fetcher=None,
                   **kwargs):
    """带条件请求的 GET：命中校验器时发 If-None-Match/If-Modified-Since；
    304 且缓存有正文 -> 返回缓存正文的 Response（status 304，调用方按
    notModified 跳过解析或直接用正文）；304 无正文 -> 返回 304 响应，
    调用方应视为「未变、沿用上次结果」。返回 (response, not_modified)。"""
    fetcher = fetcher or request
    entry = cache.get(url) if cache else None
    if entry:
        kwargs.setdefault("etag", entry.get("etag"))
        kwargs.setdefault("last_modified", entry.get("lastModified"))
    response = call_fetcher(fetcher, url, **kwargs)
    if getattr(response, "status", None) == 304:
        if cache:
            with cache._lock:
                cache.stats["notModified"] += 1
                if entry and entry.get("text"):
                    cache.stats["bytesSaved"] += len(entry["text"])
        if entry and entry.get("text") is not None:
            cached = Response(304, response.headers, entry["text"], url,
                              entry["text"].encode("utf-8", "ignore"))
            return cached, True
        return response, True
    if cache:
        with cache._lock:
            cache.stats["hits" if entry else "misses"] += 1
        cache.put(url, response)
    return response, False


# --- 源级健康：失败计数 + 指数退避 + 延迟分位 ------------------------------
def percentile(values, pct: float):
    """最近秩分位数（纯函数）：空样本返回 None。"""
    samples = sorted(float(v) for v in values or [])
    if not samples:
        return None
    rank = max(1, int(-(-len(samples) * pct // 100)))  # ceil
    return samples[min(rank, len(samples)) - 1]


class SourceHealth:
    """逐源健康台账：尝试/成功/失败/超时计数、连续失败指数退避、延迟 p50/p95。

    退避：连续失败 n 次后冷却 min(3600, 60*2^(n-1)) 秒；429 的
    retry_after（epoch ms）优先且只取更晚者。冷却中 should_skip 为真，
    调用方跳过本轮并把状态记入报表（不静默吞错）。可从既有快照
    （hot.json freshness / store cache）恢复计数，跨轮次延续。
    """

    MAX_SAMPLES = 50

    def __init__(self, previous: dict | None = None):
        self._lock = threading.Lock()
        self._sources: dict = {}
        for source_id, state in (previous or {}).items():
            if isinstance(state, dict):
                self._sources[str(source_id)] = {
                    "attempts": int(state.get("attempts") or 0),
                    "successes": int(state.get("successes") or 0),
                    "failures": int(state.get("failures") or 0),
                    "timeouts": int(state.get("timeouts") or 0),
                    "consecutiveFailures": int(state.get("consecutiveFailures") or 0),
                    "lastSuccessAt": state.get("lastSuccessAt"),
                    "lastAttemptAt": state.get("lastAttemptAt"),
                    "lastError": state.get("lastError"),
                    "backoffUntilMs": state.get("backoffUntilMs"),
                    "latenciesMs": list(state.get("latenciesMs") or [])[-self.MAX_SAMPLES:],
                }

    def _state(self, source_id: str) -> dict:
        return self._sources.setdefault(str(source_id), {
            "attempts": 0, "successes": 0, "failures": 0, "timeouts": 0,
            "consecutiveFailures": 0, "lastSuccessAt": None,
            "lastAttemptAt": None, "lastError": None,
            "backoffUntilMs": None, "latenciesMs": [],
        })

    @staticmethod
    def backoff_seconds(consecutive_failures: int) -> float:
        if consecutive_failures <= 0:
            return 0.0
        return min(3600.0, 60.0 * (2 ** (consecutive_failures - 1)))

    def should_skip(self, source_id: str, now_ms: float | None = None) -> bool:
        now = now_ms if now_ms is not None else time.time() * 1000
        with self._lock:
            state = self._sources.get(str(source_id))
            until = (state or {}).get("backoffUntilMs")
            return bool(until and until > now)

    def record(self, source_id: str, ok: bool, latency_ms: float | None = None,
               error=None, timeout: bool = False,
               now_ms: float | None = None, now_iso: str | None = None) -> dict:
        now = now_ms if now_ms is not None else time.time() * 1000
        with self._lock:
            state = self._state(source_id)
            state["attempts"] += 1
            state["lastAttemptAt"] = now_iso
            if latency_ms is not None:
                state["latenciesMs"] = (state["latenciesMs"]
                                        + [float(latency_ms)])[-self.MAX_SAMPLES:]
            if ok:
                state["successes"] += 1
                state["consecutiveFailures"] = 0
                state["lastSuccessAt"] = now_iso
                state["lastError"] = None
                state["backoffUntilMs"] = None
            else:
                state["failures"] += 1
                if timeout:
                    state["timeouts"] += 1
                state["consecutiveFailures"] += 1
                state["lastError"] = str(error)[:200] if error else "失败"
                backoff_until = now + self.backoff_seconds(
                    state["consecutiveFailures"]) * 1000
                retry_after = getattr(error, "retry_after", None)
                if retry_after:
                    backoff_until = max(backoff_until, float(retry_after))
                state["backoffUntilMs"] = backoff_until
            return self._snapshot_one(state)

    def _snapshot_one(self, state: dict) -> dict:
        latencies = state.get("latenciesMs") or []
        return {
            "attempts": state["attempts"], "successes": state["successes"],
            "failures": state["failures"], "timeouts": state["timeouts"],
            "consecutiveFailures": state["consecutiveFailures"],
            "lastSuccessAt": state.get("lastSuccessAt"),
            "lastAttemptAt": state.get("lastAttemptAt"),
            "lastError": state.get("lastError"),
            "backoffUntilMs": state.get("backoffUntilMs"),
            "latencyP50Ms": (round(percentile(latencies, 50))
                             if latencies else None),
            "latencyP95Ms": (round(percentile(latencies, 95))
                             if latencies else None),
            "latencySamples": len(latencies),
            "latenciesMs": list(latencies),
        }

    def snapshot(self) -> dict:
        with self._lock:
            return {source_id: self._snapshot_one(state)
                    for source_id, state in self._sources.items()}


def collect_parallel(jobs, deadline: float, max_workers: int = 8):
    """并行执行 [(label, fn)] 并在 deadline 前收集结果（不阻塞于慢任务）。

    返回 (results: {label: fn 返回值}, failures: [str])。与
    `with ThreadPoolExecutor` + result(timeout) 的区别：到期未完成的
    任务记失败并立即返回，线程池 shutdown(wait=False)，慢任务在
    后台自生自灭（其内部请求有自身超时），整轮不被拖死。
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed

    results, failures = {}, []
    jobs = list(jobs or [])
    if not jobs:
        return results, failures
    pool = ThreadPoolExecutor(max_workers=max(1, max_workers))
    try:
        futures = {pool.submit(fn): label for label, fn in jobs}
        remaining = deadline - time.monotonic()
        done = set()
        try:
            for future in as_completed(futures, timeout=max(0.01, remaining)):
                done.add(future)
                label = futures[future]
                try:
                    results[label] = future.result()
                except Exception as error:  # 单任务失败不阻断整轮
                    failures.append(f"{label}：{error}")
        except TimeoutError:
            pass
        for future, label in futures.items():
            if future not in done:
                failures.append(f"{label}：超总预算超时，结果放弃")
    finally:
        pool.shutdown(wait=False)
    return results, failures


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
