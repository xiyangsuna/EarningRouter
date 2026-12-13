"""采集调度：到期来源串行采集，每来源有硬预算、整轮有全局预算。

单来源超时（线程 join 到期）在守护线程中放弃该来源、保留旧快照继续
下一来源，绝不拖死整轮；全局预算耗尽时跳过低优先级来源先产出数据。
"""
from __future__ import annotations

import threading
import time

from .connectors import collect_jobs, collect_platform
from .http_client import SourceError
from .open_sources import OPEN_COLLECTORS
from .progress import env_seconds, log
from .signals import collect_signals
from .textutil import iso_now, parse_iso_ms

# 单来源硬预算（秒）：串行多请求来源给足，单请求来源收紧
SOURCE_BUDGETS = {
    "ats-jobs": 420.0,       # 200+ 家公司轮换 70 家/轮
    "rsshub-signals": 240.0,  # 100+ 路由轮换 35 条/轮
    "hn-signals": 240.0,
    "github-signals": 90.0,
    "youtube-signals": 150.0,  # 50+ 频道轮换 18 个/轮
    "blog-feeds": 180.0,
    "himalayas": 240.0, "arbeitnow": 180.0, "jobicy": 180.0,
    "job-feeds": 150.0, "indiehackers-signals": 240.0,      # 博客 feed 轮换 20 个/轮
    "telegram-signals": 120.0,  # 30+ 频道轮换 15 个/轮
    "reddit-signals": 90.0,
    "indiehackers-signals": 90.0,
    "ezindie-signals": 300.0,
    "xianbao-deals": 150.0, "deal-feeds": 120.0,
    "ai-github": 120.0, "huggingface-ai": 90.0, "ai-news": 120.0,
}
DEFAULT_BUDGET = 90.0       # 职位源（分页）
PLATFORM_BUDGET = 40.0      # 平台入口 robots+页面
# 全局预算：默认 12 分钟（本地全量约 5 分钟，留足余量；Actions 超时 25 分钟）
GLOBAL_BUDGET = env_seconds("EARNINGROUTER_COLLECT_BUDGET_SECONDS", 1080.0)
# 低优先级：全局预算紧张时先跳过（平台入口检查、RSSHub 路由）
LOW_PRIORITY = {"rsshub-signals"}


def _default_collect_feed(source, budget_seconds=None):
    # 调度预算透传采集器内部（否则内部默认90s先截断大源）
    from .http_client import call_fetcher
    budget = budget_seconds or source_budget(source)
    if source["id"] in OPEN_COLLECTORS:
        return call_fetcher(OPEN_COLLECTORS[source["id"]], source,
                            budget_seconds=budget)
    fn = collect_signals if source["kind"] == "signals" else collect_jobs
    return call_fetcher(fn, source, budget_seconds=budget)


def source_budget(source: dict) -> float:
    if source["id"] in SOURCE_BUDGETS:
        return SOURCE_BUDGETS[source["id"]]
    return PLATFORM_BUDGET if source["kind"] == "platform" else DEFAULT_BUDGET


class Scheduler:
    def __init__(self, store, platforms, collect_feed=_default_collect_feed,
                 collect_entry=collect_platform, clock=None,
                 global_budget: float | None = None):
        self.store = store
        self.platforms = {item["id"]: item for item in platforms}
        self.collect_feed = collect_feed
        self.collect_entry = collect_entry
        self.clock = clock or (lambda: time.time() * 1000)
        self.global_budget = GLOBAL_BUDGET if global_budget is None else global_budget
        self.running: set = set()
        self.stopped = False
        self.last_tick = None
        self._ticking = False
        self._timer = None
        self._tick_deadline: float | None = None

    def _collect_with_budget(self, source: dict, budget: float):
        """守护线程执行采集，join 到期即放弃（线程不写库，无副作用）。"""
        box = {}

        def work():
            try:
                if source["kind"] == "platform":
                    box["result"] = self.collect_entry(
                        self.platforms[source["id"]], source.get("cache"))
                else:
                    try:
                        box["result"] = self.collect_feed(source, budget)
                    except TypeError:
                        box["result"] = self.collect_feed(source)
            except BaseException as error:  # noqa: BLE001
                box["error"] = error

        thread = threading.Thread(target=work, daemon=True,
                                  name=f"collect-{source['id']}")
        thread.start()
        thread.join(max(0.05, budget))
        if thread.is_alive():
            raise SourceError(
                f"采集超时（>{budget:.0f}s 预算），跳过本轮并保留旧快照。")
        if "error" in box:
            raise box["error"]
        return box["result"]

    def run(self, source_id: str) -> bool:
        if self.stopped or source_id in self.running:
            return False
        source = self.store.source(source_id)
        if not source or source.get("disabled"):
            return False
        next_run = parse_iso_ms(source.get("nextRun"))
        if next_run is not None and next_run > self.clock():
            return False
        budget = source_budget(source)
        if self._tick_deadline is not None:
            remaining = self._tick_deadline - time.monotonic()
            if remaining <= 0:
                log(f"跳过 {source_id}：全局采集预算已耗尽，保留旧快照")
                return False
            budget = min(budget, remaining)
        now = iso_now(self.clock())
        self.store.start(source_id, now)
        self.running.add(source_id)
        started = time.monotonic()
        log(f"开始 {source_id}（{source.get('name') or source_id}，预算 {budget:.0f}s）")
        try:
            result = self._collect_with_budget(source, budget)
            self.store.succeed({**source, "lastAttempt": now}, result,
                               iso_now(self.clock()))
            count = len(result.get("items") or [])
            log(f"完成 {source_id}：{count} 条，耗时 {time.monotonic() - started:.1f}s")
        except Exception as error:
            self.store.fail({**source, "lastAttempt": now}, error,
                            iso_now(self.clock()))
            log(f"失败 {source_id}：{error}（耗时 {time.monotonic() - started:.1f}s，保留旧快照）")
        finally:
            self.running.discard(source_id)
        return True

    def tick(self):
        if self.stopped or self._ticking:
            return
        self._ticking = True
        self.last_tick = iso_now(self.clock())
        self._tick_deadline = time.monotonic() + self.global_budget
        started = time.monotonic()
        try:
            due = [s for s in self.store.sources()
                   if not s.get("disabled") and s["id"] not in self.running
                   and (not s.get("nextRun")
                        or (parse_iso_ms(s["nextRun"]) or 0) <= self.clock())]
            # 优先级：核心职位/信号 > 低优先级（RSSHub）> 平台入口检查
            queue = ([s for s in due if s["kind"] != "platform"
                      and s["id"] not in LOW_PRIORITY]
                     + [s for s in due if s["id"] in LOW_PRIORITY]
                     + [s for s in due if s["kind"] == "platform"])
            log(f"本轮到期来源 {len(queue)} 个，全局预算 {self.global_budget:.0f}s")
            skipped = 0
            for source in queue:
                if self.stopped:
                    break
                remaining = self._tick_deadline - time.monotonic()
                if remaining <= 5:
                    skipped += 1
                    continue
                # 预算紧张（剩 <25%）时跳过低优先级与平台入口，先产出数据
                if remaining < self.global_budget * 0.25 and (
                        source["id"] in LOW_PRIORITY
                        or source["kind"] == "platform"):
                    log(f"跳过 {source['id']}：全局预算紧张（剩 {remaining:.0f}s），保留旧快照")
                    skipped += 1
                    continue
                self.run(source["id"])
            log(f"本轮采集结束：耗时 {time.monotonic() - started:.1f}s，跳过 {skipped} 个来源")
        finally:
            self._tick_deadline = None
            self._ticking = False

    def start(self):
        self.store.recover()

        def loop():
            self.tick()
            if not self.stopped:
                self._timer = threading.Timer(60, loop)
                self._timer.daemon = True
                self._timer.start()

        threading.Thread(target=loop, daemon=True).start()

    def stop(self):
        self.stopped = True
        if self._timer:
            self._timer.cancel()
