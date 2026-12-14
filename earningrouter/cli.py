"""命令行入口：python -m earningrouter <命令>。"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _cmd_collect(args) -> int:
    from .platforms import PLATFORMS, SOURCES
    from .scheduler import Scheduler
    from .store import Store

    db = Path(args.db) if args.db else ROOT / "data" / "earningrouter.sqlite"
    db.parent.mkdir(parents=True, exist_ok=True)
    store = Store(str(db), SOURCES, PLATFORMS)
    try:
        Scheduler(store, PLATFORMS).tick()
        print(json.dumps(store.snapshot()["stats"], ensure_ascii=False, indent=2))
    finally:
        store.close()
    return 0


def _cmd_build_data(args) -> int:
    from .build_data import build_data, print_build_report

    try:
        result = build_data(out_path=args.out, seed_path=args.seed)
    except Exception as error:
        print(f"生成公网数据失败，未覆盖已有 data.json：{error}", file=sys.stderr)
        return 1
    print_build_report(result)
    return 0


def _cmd_hot(args) -> int:
    from .hot import HotError, build_hot, print_hot_report

    try:
        result = build_hot(out_path=args.out, seed_path=args.seed,
                           budget_seconds=args.budget)
    except HotError as error:
        print(f"热点生成失败，未覆盖已有 hot.json：{error}", file=sys.stderr)
        return 1
    print_hot_report(result)
    return 0


def _cmd_serve(args) -> int:
    from .server import serve

    serve(port=args.port)
    return 0


def _cmd_doctor(args) -> int:
    failed = False

    def report(ok, label, hint=""):
        nonlocal failed
        print(f"{'PASS' if ok else 'FAIL'} {label}" + ("" if ok else f" — {hint}"))
        failed = failed or not ok

    report(sys.version_info >= (3, 10),
           f"Python {sys.version.split()[0]}（需 >= 3.10，后端零第三方依赖）",
           "请升级 Python 后重试")
    report((ROOT / "earningrouter" / "data" / "platforms.json").exists()
           and (ROOT / "src" / "data.ts").exists(),
           "项目文件完整（earningrouter/ 与 src/）", "请确认在仓库根目录运行")
    report((ROOT / "docs" / "data.json").exists(),
           "公网数据快照存在（docs/data.json）",
           "运行 python -m earningrouter build-data 生成")
    report((ROOT / "dist" / "index.html").exists(),
           "前端已构建（dist/index.html）",
           "本地服务前先运行 npm install && npm run build（或直接用公网版）")
    print("\n未就绪：按上面提示处理。" if failed else
          "\n就绪：python -m earningrouter serve 打开 http://127.0.0.1:5186/ ；"
          "健康检查 GET /api/health。首次启动会采集公开来源。")
    return 1 if failed else 0


def _cmd_demo(args) -> int:
    """零配置演示：用现有公网快照起本地服务（不触发采集）。"""
    from .platforms import PLATFORMS, SOURCES
    from .scheduler import Scheduler
    from .server import make_handler
    from .store import Store
    from http.server import ThreadingHTTPServer
    import tempfile

    snapshot_path = ROOT / "docs" / "data.json"
    if not snapshot_path.exists():
        print("docs/data.json 不存在：先运行 python -m earningrouter build-data。")
        return 1
    from .build_data import merge_static_details, seed_store_from_catalog

    index = json.loads(snapshot_path.read_text("utf-8"))
    details_path = ROOT / "docs" / "details.json"
    previous = merge_static_details(
        index, json.loads(details_path.read_text("utf-8"))) if details_path.exists() else index
    tmp = Path(tempfile.mkdtemp(prefix="earningrouter-demo-"))
    store = Store(str(tmp / "demo.sqlite"), SOURCES, PLATFORMS)
    seeded = seed_store_from_catalog(store, previous)
    scheduler = Scheduler(store, PLATFORMS)
    static = ROOT / "dist" if (ROOT / "dist" / "index.html").exists() else ROOT / "docs"
    server = ThreadingHTTPServer(("127.0.0.1", args.port),
                                 make_handler(store, scheduler, args.port, static))
    stats = store.snapshot()["stats"]
    print(f"演示数据已载入（种子 {seeded['items']} 条）：职位 {stats['jobs']} · "
          f"信号 {stats['signals']} · 入口 {stats['platforms']}")
    print(f"EarningRouter demo at http://127.0.0.1:{args.port}/ （Ctrl+C 退出，不采集、不写库）")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        store.close()
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        prog="earningrouter",
        description="盈路 EarningRouter 后端与采集（Python 版，零第三方依赖）")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("collect", help="采集到期来源到本地 SQLite，并打印统计")
    p.add_argument("--db", help="SQLite 路径（默认 data/earningrouter.sqlite）")
    p.set_defaults(func=_cmd_collect)

    p = sub.add_parser("build-data", help="采集并生成公网静态数据 docs/data.json 等")
    p.add_argument("--out", help="data.json 输出路径（默认 docs/data.json）")
    p.add_argument("--seed", help="种子快照路径（默认与 --out 相同）")
    p.set_defaults(func=_cmd_build_data)

    p = sub.add_parser("hot", help="轻量热点榜+实时流 docs/hot.json（种子打分+快源增量，约10分钟一轮）")
    p.add_argument("--out", help="hot.json 输出路径（默认 docs/hot.json）")
    p.add_argument("--seed", help="种子快照 data.json 路径（默认 docs/data.json）")
    p.add_argument("--budget", type=float, default=300.0,
                   help="发现轮次总预算秒数（默认 300，国内≥1000条并行采集）")
    p.set_defaults(func=_cmd_hot)

    p = sub.add_parser("serve", help="启动本地服务（API + 前端，只绑 127.0.0.1）")
    p.add_argument("--port", type=int, default=5186)
    p.set_defaults(func=_cmd_serve)

    p = sub.add_parser("doctor", help="自检：Python 版本与项目文件是否就绪")
    p.set_defaults(func=_cmd_doctor)

    p = sub.add_parser("demo", help="零配置演示：用现有公网快照起服务，不采集")
    p.add_argument("--port", type=int, default=5186)
    p.set_defaults(func=_cmd_demo)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
