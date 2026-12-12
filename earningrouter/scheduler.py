"""采集调度：到期来源串行采集（与 Node 版 scheduler.mjs 对齐）。"""
from __future__ import annotations

import threading
import time

from .connectors import collect_jobs, collect_platform
from .open_sources import OPEN_COLLECTORS
from .signals import collect_signals
from .textutil import iso_now, parse_iso_ms


def _default_collect_feed(source):
    if source["id"] in OPEN_COLLECTORS:
        return OPEN_COLLECTORS[source["id"]](source)
    return collect_signals(source) if source["kind"] == "signals" else collect_jobs(source)


class Scheduler:
    def __init__(self, store, platforms, collect_feed=_default_collect_feed,
                 collect_entry=collect_platform, clock=None):
        self.store = store
        self.platforms = {item["id"]: item for item in platforms}
        self.collect_feed = collect_feed
        self.collect_entry = collect_entry
        self.clock = clock or (lambda: time.time() * 1000)
        self.running: set = set()
        self.stopped = False
        self.last_tick = None
        self._ticking = False
        self._timer = None

    def run(self, source_id: str) -> bool:
        if self.stopped or source_id in self.running:
            return False
        source = self.store.source(source_id)
        if not source or source.get("disabled"):
            return False
        next_run = parse_iso_ms(source.get("nextRun"))
        if next_run is not None and next_run > self.clock():
            return False
        now = iso_now(self.clock())
        self.store.start(source_id, now)
        self.running.add(source_id)
        try:
            if source["kind"] == "platform":
                result = self.collect_entry(self.platforms[source_id], source.get("cache"))
            else:
                result = self.collect_feed(source)
            self.store.succeed({**source, "lastAttempt": now}, result, iso_now(self.clock()))
        except Exception as error:
            self.store.fail({**source, "lastAttempt": now}, error, iso_now(self.clock()))
        finally:
            self.running.discard(source_id)
        return True

    def tick(self):
        if self.stopped or self._ticking:
            return
        self._ticking = True
        self.last_tick = iso_now(self.clock())
        try:
            due = [s for s in self.store.sources()
                   if not s.get("disabled") and s["id"] not in self.running
                   and (not s.get("nextRun")
                        or (parse_iso_ms(s["nextRun"]) or 0) <= self.clock())]
            queue = [s for s in due if s["kind"] != "platform"] + \
                    [s for s in due if s["kind"] == "platform"]
            for source in queue:
                if self.stopped:
                    break
                self.run(source["id"])
        finally:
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
