"""v0.16 国内快速采集：10 分钟轮次国内条目 >=1000 的并行聚合层。

只做「一轮并行采集 + 去重 + 标注」，不写快照、不改现有采集器；
调用方（热点轮次/全量构建）拿到 (items, sources) 后自行合并入库。

复用现有采集器（不重复造轮子）：
- 线报酷全频道：deals_ai.collect_xianbao（16 频道+值得买流+一小时榜
  +生活优惠，官方开放 API，串行守其 60 次/分限流）；
- 什么值得买好价 feed：deals_ai.collect_deal_feeds 只传国内 CNY feed，
  其内部固定先抓的 DealNews（海外）条目在返回后过滤掉，不计入国内；
- 国内博客 feed：more_sources.collect_blog_feeds 只传国内子集，
  条目平台按原文链接域名回填为具体站点名（少数派/虎嗅/IT之家/掘金/
  V2EX 已有专属组，从博客子集剔除避免重复请求）；
- RSSHub 国内路由：open_sources.collect_rsshub，RSSHUB_BASE_URL
  配置时每轮按 10 分钟槽位轮换 80 条国内可跑路由并行采集
  （约 170 条国内可跑路由 3 轮覆盖一遍），未配置记 skipped。

新增公开源（免登录、低频、失败降级）：
- 国内新闻 RSS：36氪（www.36kr.com/feed，裸域 /feed 返回 HTML 不可用）、
  少数派、虎嗅、IT之家官方 feed；
- V2EX 公开 API：topics/hot + topics/latest + 8 个节点 topics/show；
- 掘金公开 API：content_api 文章热榜（综合+5 分类）+ 官方 RSS
  （recommend_all_feed POST 实测持续超时，不用）；
- B站公开排行榜 API：x/web-interface/ranking/v2 免登录，串行逐分区
  请求；返回 code=-352（风控）立即停止本轮 B站请求并降级保留已得
  条目，不重试、不绕过。

口径说明：
- 本层目标是国内数据量与时效，默认不做搞钱关键词过滤
  （money_only=False）：博客/RSSHub 路由的 moneyOnly 被覆盖为 False，
  条目仍带 moneyKeywords 标注，下游按需筛选；money_only=True 时
  恢复各源原过滤口径（量会明显下降）。
- 每条标注 domestic=True、region="CN"、regions=["CN"]、
  domesticSource=<组 id>，platform/signalPlatform 为具体平台名；
  条目结构与 signals.signal_item 一致（kind=signal）。
- 去重：先按 id，再按 (原文 URL 去尾斜杠, 标题) 跨源去重
  （如掘金热榜与 RSS 同帖、值得买流与好价 feed 同帖只留一条）。
- 每组独立守护线程 + 单组超时（不超过总预算），任一组失败/超时
  只记 sources 状态，不拖死整轮、不抛错；全组无条目时返回空列表。
"""
from __future__ import annotations

import json
import os
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

from .deals_ai import DEAL_FEEDS, collect_deal_feeds, collect_xianbao
from .http_client import SourceError, call_fetcher, request, safe_url
from .money import is_money_post
from .more_sources import collect_blog_feeds, load_blog_feeds
from .open_sources import collect_rsshub, load_rsshub_routes, parse_feed_entries
from .progress import log
from .rotation import rotate_slice
from .signals import signal_item
from .textutil import plain_text, timestamp

DEFAULT_BUDGET_SECONDS = 240.0
RSSHUB_ROUTES_PER_ROUND = 80
MAX_ITEMS = 6000

# ---------------------------------------------------------------- 国内博客子集
# 注册表（data/blog_feeds.json）中的国内站点名 -> 展示平台名。
# 少数派/虎嗅/IT之家/掘金/V2EX 有专属组，不进博客子集（见下剔除集）。
DOMESTIC_BLOG_PLATFORMS = {
    "量子位": "量子位", "钛媒体": "钛媒体", "InfoQ中文": "InfoQ",
    "开源中国": "开源中国", "阮一峰的网络日志": "阮一峰的网络日志",
    "雷锋网": "雷锋网", "极客公园": "极客公园", "爱范儿": "爱范儿",
    "人人都是产品经理": "人人都是产品经理", "潮流周刊": "潮流周刊",
    "白鲸出海": "白鲸出海", "BrandStar品牌星球": "BrandStar品牌星球",
    "ezindie独立开发变现周刊": "ezindie周刊", "SegmentFault": "SegmentFault",
    "博客园": "博客园", "运营派": "运营派", "月光博客": "月光博客",
    "新智元": "新智元", "蓝点网": "蓝点网", "HelloGitHub": "HelloGitHub",
    "远程.work": "远程.work", "集思录": "集思录",
    "美团技术团队": "美团技术团队", "智东西": "智东西",
    "十年之约": "十年之约",
}
_BLOG_EXCLUDED_HOSTS = {"sspai.com", "rss.huxiu.com", "www.ithome.com",
                        "juejin.cn", "www.v2ex.com"}


def domestic_blog_feeds(feeds=None, money_only: bool = False) -> list:
    """国内博客 feed 子集（副本，不改注册表原对象）。"""
    selected = []
    for feed in (feeds if feeds is not None else load_blog_feeds()):
        if feed.get("name") not in DOMESTIC_BLOG_PLATFORMS:
            continue
        host = urllib.parse.urlsplit(feed["url"]).hostname or ""
        if host in _BLOG_EXCLUDED_HOSTS:
            continue
        copied = dict(feed)
        if not money_only:
            copied["moneyOnly"] = False
        selected.append(copied)
    return selected


# ---------------------------------------------------------------- 新闻 RSS
# (平台, feed URL, 主题)；36氪必须 www 域名，裸域 /feed 返回 HTML 外壳。
DOMESTIC_NEWS_FEEDS = [
    ("36氪", "https://www.36kr.com/feed", "副业"),
    ("少数派", "https://sspai.com/feed", "内容创作"),
    ("虎嗅", "https://rss.huxiu.com/", "副业"),
    ("IT之家", "https://www.ithome.com/rss/", "AI变现"),
]
NEWS_PER_FEED_CAP = 100


def parse_news_feed(text: str, platform: str, topic: str) -> list:
    items = []
    for entry in parse_feed_entries(text)[:NEWS_PER_FEED_CAP]:
        url = safe_url(entry["link"])
        if not url:
            continue
        items.append(signal_item(
            "domestic-news", url, entry["title"],
            entry["author"] or platform,
            f"{platform} 公开 RSS 聚合（只存标题/链接/日期与短摘要，回链原文）。"
            + (entry["summary"][:600] if entry["summary"] else ""),
            platform, topic, url, timestamp(entry["published"])))
    return items


# ---------------------------------------------------------------- V2EX
# (节点名, 主题)；hot/latest 另行请求。节点 topics/show 每节点约 10 条。
V2EX_NODES = [
    ("jobs", "远程工作"), ("create", "副业"), ("share", "副业"),
    ("qna", "自由职业"), ("ideas", "副业"), ("programmer", "自由职业"),
    ("deals", "副业"),
    ("agent", "AI变现"),
]
V2EX_HOST = "www.v2ex.com"


def parse_v2ex_topics(data, topic: str) -> list:
    items = []
    for raw in data if isinstance(data, list) else []:
        if not isinstance(raw, dict) or raw.get("deleted"):
            continue
        title = plain_text(raw.get("title"), 240)
        url = safe_url(raw.get("url"), [V2EX_HOST, "v2ex.com"])
        if not title or not url or not raw.get("id"):
            continue
        member = raw.get("member") or {}
        node = raw.get("node") or {}
        author = plain_text(member.get("username"), 60) or "V2EX"
        node_title = plain_text(node.get("title"), 40)
        replies = raw.get("replies")
        meta = " · ".join(part for part in (
            f"节点 {node_title}" if node_title else "",
            f"{int(replies)} 条回复" if isinstance(replies, (int, float)) else "",
        ) if part)
        body = plain_text(raw.get("content"), 1200)
        description = (f"{meta}。" if meta else "") + (
            body or "V2EX 主题帖，打开原文查看讨论。")
        items.append(signal_item(
            "v2ex-signals", str(raw["id"]), title, author, description,
            "V2EX", topic, url, timestamp(raw.get("created"))))
    return items


def _collect_v2ex(fetcher, deadline: float):
    endpoints = [
        ("热门", f"https://{V2EX_HOST}/api/topics/hot.json", "副业"),
        ("最新", f"https://{V2EX_HOST}/api/topics/latest.json", "副业"),
    ] + [(f"节点 {node}",
          f"https://{V2EX_HOST}/api/topics/show.json?node_name={node}", topic)
         for node, topic in V2EX_NODES]
    items, failures = [], []

    def fetch(endpoint):
        label, url, topic = endpoint
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError("V2EX 超总预算，端点跳过")
        result = call_fetcher(fetcher, url, allowed_hosts=[V2EX_HOST],
                              timeout=min(12.0, remaining))
        try:
            data = json.loads(result.text)
        except (ValueError, TypeError):
            raise SourceError("V2EX 没有返回有效 JSON")
        return parse_v2ex_topics(data, topic)

    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch, ep): ep for ep in endpoints}
        for future, endpoint in futures.items():
            try:
                items.extend(future.result(
                    timeout=max(0.01, deadline - time.monotonic())))
            except Exception as error:
                failures.append(f"V2EX {endpoint[0]}：{error}")
    return items, failures


# ---------------------------------------------------------------- 掘金
# (分类名, category_id, 主题)；综合=1 实测返回 50 条，分类各约 20 条。
JUEJIN_RANK_CATEGORIES = [
    ("综合", "1", "自由职业"),
    ("后端", "6809637769959178254", "自由职业"),
    ("前端", "6809637767543259144", "自由职业"),
    ("人工智能", "6809637773935378440", "AI变现"),
    ("开发工具", "6809637771511070734", "自由职业"),
    ("代码人生", "6809637776263217160", "副业"),
    ("阅读", "6809637772874219534", "副业"),
]
JUEJIN_HOST = "api.juejin.cn"
JUEJIN_RSS_URL = "https://juejin.cn/rss"


def parse_juejin_rank(data, topic: str) -> list:
    items = []
    for raw in (data or {}).get("data") or []:
        if not isinstance(raw, dict):
            continue
        content = raw.get("content") or {}
        content_id = str(content.get("content_id") or "")
        title = plain_text(content.get("title"), 240)
        if not content_id.isdigit() or not title:
            continue
        author = plain_text((raw.get("author") or {}).get("name"), 60) or "掘金"
        counter = raw.get("content_counter") or {}
        meta = []
        for key, label in (("view", "阅读"), ("like", "点赞"),
                           ("comment_count", "评论")):
            value = counter.get(key)
            if isinstance(value, (int, float)) and value > 0:
                meta.append(f"{label} {int(value)}")
        brief = plain_text(content.get("brief"), 600)
        description = ("掘金热榜文章" + (f"（{' · '.join(meta)}）" if meta else "")
                       + "。" + (brief or "打开原文查看全文。"))
        ctime = content.get("ctime")
        items.append(signal_item(
            "juejin-signals", content_id, title, author, description,
            "掘金", topic, f"https://juejin.cn/post/{content_id}",
            timestamp(ctime) if isinstance(ctime, (int, float)) and ctime > 0
            else None))
    return items


def parse_juejin_rss(text: str) -> list:
    items = []
    for entry in parse_feed_entries(text)[:NEWS_PER_FEED_CAP]:
        url = safe_url(entry["link"], ["juejin.cn", "www.juejin.cn"])
        if not url:
            continue
        items.append(signal_item(
            "juejin-signals", url, entry["title"],
            entry["author"] or "掘金",
            "掘金官方 RSS 聚合（只存标题/链接/日期与短摘要，回链原文）。"
            + (entry["summary"][:600] if entry["summary"] else ""),
            "掘金", "自由职业", url, timestamp(entry["published"])))
    return items


def _collect_juejin(fetcher, deadline: float):
    items, failures = [], []

    def fetch_category(spec):
        label, category_id, topic = spec
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError("掘金超总预算，分类跳过")
        url = (f"https://{JUEJIN_HOST}/content_api/v1/content/article_rank?"
               + urllib.parse.urlencode(
                   {"category_id": category_id, "type": "hot",
                    "count": "20", "from": "0"}))
        result = call_fetcher(fetcher, url, allowed_hosts=[JUEJIN_HOST],
                              timeout=min(12.0, remaining))
        try:
            data = json.loads(result.text)
        except (ValueError, TypeError):
            raise SourceError("掘金没有返回有效 JSON")
        if data.get("err_no") not in (0, None):
            raise SourceError(
                f"掘金热榜 API err_no={data.get('err_no')}："
                f"{plain_text(data.get('err_msg'), 80)}")
        return parse_juejin_rank(data, topic)

    def fetch_rss():
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError("掘金超总预算，RSS 跳过")
        result = call_fetcher(fetcher, JUEJIN_RSS_URL,
                              allowed_hosts=["juejin.cn"],
                              timeout=min(12.0, remaining))
        return parse_juejin_rss(result.text)

    jobs = [(f"热榜{spec[0]}", lambda spec=spec: fetch_category(spec))
            for spec in JUEJIN_RANK_CATEGORIES]
    jobs.append(("官方RSS", fetch_rss))
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(run): label for label, run in jobs}
        for future, label in futures.items():
            try:
                items.extend(future.result(
                    timeout=max(0.01, deadline - time.monotonic())))
            except Exception as error:
                failures.append(f"掘金{label}：{error}")
    return items, failures


# ---------------------------------------------------------------- B站排行榜
# (rid, 分区名, 主题)；串行请求，-352 风控即停（见模块 docstring）。
BILI_RIDS = [
    (0, "全站", "内容创作"), (36, "科技", "AI变现"), (188, "数码", "内容创作"),
    (160, "生活", "内容创作"), (5, "娱乐", "内容创作"), (4, "游戏", "内容创作"),
]
BILI_HOST = "api.bilibili.com"


class BilibiliRiskControl(SourceError):
    """B站返回 code=-352（风控拦截）：本轮停止 B站请求，不重试不绕过。"""


def parse_bilibili_ranking(data, topic: str) -> list:
    code = (data or {}).get("code")
    if code == -352:
        raise BilibiliRiskControl("B站排行榜返回 code=-352（风控），本轮停止请求")
    if code not in (0, None):
        raise SourceError(
            f"B站排行榜 API code={code}：{plain_text((data or {}).get('message'), 80)}")
    items = []
    for raw in ((data or {}).get("data") or {}).get("list") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 240)
        bvid = plain_text(raw.get("bvid"), 20)
        aid = raw.get("aid")
        if not title or not (bvid or aid):
            continue
        url = (f"https://www.bilibili.com/video/{bvid}" if bvid
               else f"https://www.bilibili.com/video/av{aid}")
        owner = plain_text((raw.get("owner") or {}).get("name"), 60) or "B站UP主"
        stat = raw.get("stat") or {}
        meta = []
        for key, label in (("view", "播放"), ("like", "点赞"),
                           ("reply", "评论")):
            value = stat.get(key)
            if isinstance(value, (int, float)) and value > 0:
                meta.append(f"{label} {int(value)}")
        tname = plain_text(raw.get("tname"), 40)
        description = (
            f"B站排行榜视频{f'（{tname}）' if tname else ''}"
            + (f"，{' · '.join(meta)}" if meta else "") + "。"
            + (plain_text(raw.get("desc"), 600) or "打开原视频查看。"))
        items.append(signal_item(
            "bilibili-signals", bvid or str(aid), title, owner, description,
            "B站", topic, url, timestamp(raw.get("pubdate"))))
    return items


def _collect_bilibili(fetcher, deadline: float):
    items, failures = [], []
    for index, (rid, label, topic) in enumerate(BILI_RIDS):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            failures.append("B站超总预算，其余分区跳过")
            break
        if index:
            time.sleep(0.5)  # 串行低频，避免触发风控
        url = (f"https://{BILI_HOST}/x/web-interface/ranking/v2?"
               + urllib.parse.urlencode({"rid": str(rid), "type": "all"}))
        try:
            result = call_fetcher(
                fetcher, url, allowed_hosts=[BILI_HOST],
                headers={"Referer": "https://www.bilibili.com/"},
                timeout=min(12.0, remaining))
            try:
                data = json.loads(result.text)
            except (ValueError, TypeError):
                raise SourceError("B站没有返回有效 JSON")
            items.extend(parse_bilibili_ranking(data, topic))
        except BilibiliRiskControl as error:
            failures.append(f"B站{label}榜：{error}")
            break  # 风控即停，不继续打其余分区
        except Exception as error:
            failures.append(f"B站{label}榜：{error}")
    return items, failures


# ---------------------------------------------------------------- RSSHub 国内路由
FOREIGN_RSSHUB_PLATFORMS = {
    "GitHub", "Hacker News", "Hugging Face", "LinkedIn", "Epic Games",
    "X", "Reddit", "Product Hunt", "TechCrunch", "Telegram",
}


def domestic_rsshub_routes(routes=None, per_round: int = RSSHUB_ROUTES_PER_ROUND,
                           money_only: bool = False,
                           slot: int | None = None) -> tuple[list, dict]:
    """国内可跑路由（免配置、无模板参数、非海外平台）按 10 分钟槽轮换切片。"""
    pool = []
    for route in (routes if routes is not None else load_rsshub_routes()):
        if route.get("needsConfig") or "{" in str(route.get("path") or ""):
            continue
        if route.get("platform") in FOREIGN_RSSHUB_PLATFORMS:
            continue
        copied = dict(route)
        if not money_only:
            copied["moneyOnly"] = False
        pool.append(copied)
    current_slot = int(time.time() // 600) if slot is None else slot
    selected, info = rotate_slice(pool, per_round, label="domestic-rsshub",
                                  slot=current_slot)
    return selected, info


# ---------------------------------------------------------------- 各组采集
def _group_xianbao(fetcher, budget: float):
    result = collect_xianbao({"id": "xianbao-deals"}, fetcher=fetcher,
                             budget_seconds=budget)
    return result["items"], list(result.get("failures") or [])


def _group_deal_feeds(fetcher, budget: float):
    domestic = [feed for feed in DEAL_FEEDS if feed[5] == "CNY"]
    result = collect_deal_feeds({"id": "deal-feeds"}, fetcher=fetcher,
                                feeds=domestic, budget_seconds=budget)
    # collect_deal_feeds 内部固定先抓 DealNews（海外），国内轮次过滤掉
    items = [item for item in result["items"]
             if item.get("platform") != "DealNews"]
    return items, list(result.get("failures") or [])


def _group_blog_feeds(fetcher, budget: float, money_only: bool):
    feeds = domestic_blog_feeds(money_only=money_only)
    if not feeds:
        raise SourceError("国内博客 feed 子集为空，未启用采集。", "blocked")
    result = collect_blog_feeds({"id": "blog-feeds"}, fetcher=fetcher,
                                feeds=feeds, budget_seconds=budget)
    host_platform = {}
    for feed in feeds:
        host = urllib.parse.urlsplit(feed["url"]).hostname or ""
        host_platform[host] = DOMESTIC_BLOG_PLATFORMS[feed["name"]]
        host_platform[host.removeprefix("www.")] = host_platform[host]
    for item in result["items"]:
        url = (item.get("source") or {}).get("url") or ""
        host = urllib.parse.urlsplit(url).hostname or ""
        platform = host_platform.get(host) or host_platform.get(
            host.removeprefix("www."))
        if platform:
            item["platform"] = platform
            item["signalPlatform"] = platform
            if isinstance(item.get("source"), dict):
                item["source"]["name"] = f"{platform} · {item.get('subtitle') or ''}"
    return result["items"], list(result.get("failures") or [])


def _group_news(fetcher, deadline: float):
    items, failures = [], []

    def fetch(spec):
        platform, url, topic = spec
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError(f"{platform} 超总预算，跳过")
        host = urllib.parse.urlsplit(url).hostname
        result = call_fetcher(fetcher, url, allowed_hosts=[host],
                              timeout=min(15.0, remaining))
        parsed = parse_news_feed(result.text, platform, topic)
        if not parsed:
            raise SourceError(f"{platform} RSS 无有效条目（可能返回 HTML 外壳）")
        return parsed

    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch, spec): spec for spec in DOMESTIC_NEWS_FEEDS}
        for future, spec in futures.items():
            try:
                items.extend(future.result(
                    timeout=max(0.01, deadline - time.monotonic())))
            except Exception as error:
                failures.append(f"{spec[0]}：{error}")
    return items, failures


def _group_rsshub(fetcher, budget: float, base_url, routes, per_round,
                  money_only):
    selected, info = domestic_rsshub_routes(
        routes=routes, per_round=per_round, money_only=money_only)
    if not selected:
        raise SourceError("RSSHub 国内可跑路由为空，未启用采集。", "blocked")
    result = collect_rsshub({"id": "rsshub-signals"}, fetcher=fetcher,
                            base_url=base_url, routes=selected,
                            budget_seconds=budget)
    failures = list(result.get("failures") or [])
    log(f"domestic-rsshub 本轮路由 {len(selected)}/{info['total']} 条"
        f"（第 {info['slot'] + 1}/{info['slices']} 片），"
        f"得 {len(result['items'])} 条")
    return result["items"][:2000], failures


# (组 id, 展示名, 单组超时上限秒)；实际超时 = min(上限, 总预算)
_GROUP_CAPS = {
    "xianbao": 150.0, "deal-feeds": 60.0, "blog-feeds": 120.0,
    "domestic-news": 60.0, "v2ex": 60.0, "juejin": 60.0,
    "bilibili": 90.0, "rsshub": 180.0,
}
_GROUP_NAMES = {
    "xianbao": "线报酷全频道", "deal-feeds": "什么值得买好价Feed",
    "blog-feeds": "国内博客Feed", "domestic-news": "国内新闻RSS",
    "v2ex": "V2EX公开API", "juejin": "掘金公开API+RSS",
    "bilibili": "B站排行榜API", "rsshub": "RSSHub国内路由",
}


def _label_domestic(items: list, group_id: str) -> list:
    for item in items:
        item["domestic"] = True
        item["region"] = "CN"
        item["regions"] = ["CN"]
        item["domesticSource"] = group_id
    return items


def _dedupe(groups_items: list) -> tuple[list, list]:
    """按组顺序去重，返回 (去重后条目, 每组贡献的 unique 数)。"""
    seen_ids, seen_url_title = set(), set()
    merged, unique_counts = [], []
    for items in groups_items:
        contributed = 0
        for item in items:
            url = str((item.get("source") or {}).get("url") or "").rstrip("/")
            key = (url, str(item.get("title") or ""))
            if item.get("id") in seen_ids or (url and key in seen_url_title):
                continue
            seen_ids.add(item.get("id"))
            if url:
                seen_url_title.add(key)
            merged.append(item)
            contributed += 1
        unique_counts.append(contributed)
    merged.sort(key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return merged, unique_counts


def collect_domestic_fast(budget_seconds: float = DEFAULT_BUDGET_SECONDS,
                          fetcher=request, *, money_only: bool = False,
                          rsshub_base_url: str | None = None,
                          rsshub_routes: list | None = None,
                          rsshub_per_round: int = RSSHUB_ROUTES_PER_ROUND,
                          max_items: int = MAX_ITEMS) -> tuple[list, list]:
    """一轮国内快速采集：并行跑 8 组国内公开源，返回 (items, sources)。

    sources 每项 {id, name, status(ok/error/timeout/skipped), count(组内
    原始条数), uniqueCount(全局去重后贡献), ms, failures(截断 5 条)}。
    总耗时不超过 budget_seconds（超时组守护线程放弃，结果不采纳）；
    任一组失败不抛错，全组无条目时 items 为空列表由调用方保留旧快照。
    """
    budget = max(0.05, float(budget_seconds))
    deadline = time.monotonic() + budget
    base_url = (rsshub_base_url if rsshub_base_url is not None
                else os.environ.get("RSSHUB_BASE_URL") or "")

    def group_budget(group_id: str) -> float:
        return min(_GROUP_CAPS[group_id], budget)

    specs = [
        ("xianbao", lambda: _group_xianbao(fetcher, group_budget("xianbao"))),
        ("deal-feeds", lambda: _group_deal_feeds(
            fetcher, group_budget("deal-feeds"))),
        ("blog-feeds", lambda: _group_blog_feeds(
            fetcher, group_budget("blog-feeds"), money_only)),
        ("domestic-news", lambda: _group_news(
            fetcher, time.monotonic() + group_budget("domestic-news"))),
        ("v2ex", lambda: _collect_v2ex(
            fetcher, time.monotonic() + group_budget("v2ex"))),
        ("juejin", lambda: _collect_juejin(
            fetcher, time.monotonic() + group_budget("juejin"))),
        ("bilibili", lambda: _collect_bilibili(
            fetcher, time.monotonic() + group_budget("bilibili"))),
        ("rsshub", (lambda: _group_rsshub(
            fetcher, group_budget("rsshub"), base_url, rsshub_routes,
            rsshub_per_round, money_only)) if base_url else None),
    ]

    results: dict = {}
    starts: dict = {}

    def worker(group_id, run):
        try:
            items, failures = run()
            results[group_id] = ("ok", items or [], failures or [],
                                 time.monotonic())
        except Exception as error:  # 单组失败降级，不阻断整轮
            results[group_id] = ("error", [], [str(error)], time.monotonic())

    threads = {}
    for group_id, run in specs:
        if run is None:
            results[group_id] = ("skipped", [], [], time.monotonic())
            continue
        starts[group_id] = time.monotonic()
        thread = threading.Thread(target=worker, args=(group_id, run),
                                  daemon=True, name=f"domestic-{group_id}")
        threads[group_id] = thread
        thread.start()
    for group_id, _run in specs:
        thread = threads.get(group_id)
        if thread is None:
            continue
        join_until = min(deadline, starts[group_id] + group_budget(group_id))
        thread.join(max(0.0, join_until - time.monotonic()))

    groups_items, sources = [], []
    for group_id, _run in specs:
        status, items, failures, finished = results.get(
            group_id, ("timeout", [], [], None))
        if status in ("ok", "error") and finished is not None and \
                finished - starts[group_id] > group_budget(group_id) + 0.5:
            status, items = "timeout", []  # 超单组超时才返回的结果不采纳
        if status == "ok" and money_only and group_id in (
                "domestic-news", "v2ex", "juejin", "bilibili"):
            items = [item for item in items if is_money_post(
                f"{item.get('title') or ''} {item.get('description') or ''}")]
        if status == "ok" and not items and failures:
            status = "error"
        if status == "timeout":
            ms = int(group_budget(group_id) * 1000)
            failures = [f"超单组超时 {group_budget(group_id):.0f}s，结果放弃"]
        elif status == "skipped":
            ms = 0
            failures = ["未配置 RSSHUB_BASE_URL，RSSHub 国内路由跳过"]
        else:
            ms = int((finished - starts[group_id]) * 1000)
        labelled = _label_domestic(list(items), group_id) \
            if status == "ok" else []
        groups_items.append(labelled)
        sources.append({
            "id": group_id, "name": _GROUP_NAMES[group_id], "status": status,
            "count": len(labelled), "uniqueCount": 0, "ms": ms,
            "failures": [str(f)[:200] for f in failures[:5]],
        })
        log(f"国内快采 {_GROUP_NAMES[group_id]}：{status} {len(labelled)} 条"
            f"，耗时 {ms}ms"
            + (f"，失败 {len(failures)} 项" if failures else ""))

    merged, unique_counts = _dedupe(groups_items)
    for source, unique in zip(sources, unique_counts):
        source["uniqueCount"] = unique
    if max_items and len(merged) > max_items:
        merged = merged[:max_items]
    log(f"国内快采完成：去重后 {len(merged)} 条"
        f"（原始 {sum(s['count'] for s in sources)} 条）")
    return merged, sources
