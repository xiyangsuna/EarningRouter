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

import hashlib
import json
import os
import re
import threading
import time
import urllib.parse

from .deals_ai import DEAL_FEEDS, collect_deal_feeds, collect_xianbao
from .http_client import (SourceError, cached_request, call_fetcher,
                          collect_parallel, request, safe_url,
                          scrub_surrogates)
from .money import is_money_post
from .more_sources import collect_blog_feeds, load_blog_feeds
from .open_sources import collect_rsshub, load_rsshub_routes, parse_feed_entries
from .progress import log
from .rotation import rotate_slice
from .signals import signal_item
from .textutil import plain_text, timestamp

DEFAULT_BUDGET_SECONDS = 240.0
RSSHUB_ROUTES_PER_ROUND = 120  # v0.17 扩量：国内可跑路由每轮 120 条
MAX_ITEMS = 9000


def _remaining(deadline: float) -> float:
    return deadline - time.monotonic()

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
    # v0.17 扩节点（经 V2EX nodes/all.json 实查存在且小流量验证有帖）
    ("remote", "远程工作"), ("work", "自由职业"), ("money", "副业"),
    ("business", "副业"), ("career", "自由职业"),
]
# 高产节点翻第 2 页（topics/show.json?p=2 实测可用）
V2EX_DEEP_NODES = {"create", "share", "jobs", "remote"}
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
    ]
    for node, topic in V2EX_NODES:
        endpoints.append((f"节点 {node}",
                          f"https://{V2EX_HOST}/api/topics/show.json?node_name={node}",
                          topic))
        if node in V2EX_DEEP_NODES:
            endpoints.append((f"节点 {node} p2",
                              f"https://{V2EX_HOST}/api/topics/show.json?node_name={node}&p=2",
                              topic))
    items = []

    def fetch(endpoint):
        label, url, topic = endpoint
        if _remaining(deadline) <= 0:
            raise SourceError("V2EX 超总预算，端点跳过")
        result = call_fetcher(fetcher, url, allowed_hosts=[V2EX_HOST],
                              timeout=min(12.0, _remaining(deadline)),
                              retries=1)
        try:
            data = scrub_surrogates(json.loads(result.text))
        except (ValueError, TypeError):
            raise SourceError("V2EX 没有返回有效 JSON")
        return parse_v2ex_topics(data, topic)

    results, failures = collect_parallel(
        [(f"V2EX {ep[0]}", (lambda ep=ep: fetch(ep))) for ep in endpoints],
        deadline, max_workers=4)
    for batch in results.values():
        items.extend(batch)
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


# 掘金分页深度：综合/AI 分类翻 2 页（count=50，from=0/50 实测可用），
# 其余分类 1 页 count=50（旧版 count=20 只取一半）。
JUEJIN_DEEP_CATEGORIES = {"综合", "人工智能", "代码人生"}


def _collect_juejin(fetcher, deadline: float):
    items = []

    def fetch_category(spec, offset=0):
        label, category_id, topic = spec
        if _remaining(deadline) <= 0:
            raise SourceError("掘金超总预算，分类跳过")
        url = (f"https://{JUEJIN_HOST}/content_api/v1/content/article_rank?"
               + urllib.parse.urlencode(
                   {"category_id": category_id, "type": "hot",
                    "count": "50", "from": str(offset)}))
        result = call_fetcher(fetcher, url, allowed_hosts=[JUEJIN_HOST],
                              timeout=min(12.0, _remaining(deadline)),
                              retries=1)
        try:
            data = scrub_surrogates(json.loads(result.text))
        except (ValueError, TypeError):
            raise SourceError("掘金没有返回有效 JSON")
        if data.get("err_no") not in (0, None):
            raise SourceError(
                f"掘金热榜 API err_no={data.get('err_no')}："
                f"{plain_text(data.get('err_msg'), 80)}")
        return parse_juejin_rank(data, topic)

    def fetch_rss():
        if _remaining(deadline) <= 0:
            raise SourceError("掘金超总预算，RSS 跳过")
        result = call_fetcher(fetcher, JUEJIN_RSS_URL,
                              allowed_hosts=["juejin.cn"],
                              timeout=min(12.0, _remaining(deadline)),
                              retries=1)
        return parse_juejin_rss(result.text)

    jobs = []
    for spec in JUEJIN_RANK_CATEGORIES:
        jobs.append((f"掘金热榜{spec[0]}",
                     (lambda spec=spec: fetch_category(spec, 0))))
        if spec[0] in JUEJIN_DEEP_CATEGORIES:
            jobs.append((f"掘金热榜{spec[0]} p2",
                         (lambda spec=spec: fetch_category(spec, 50))))
    jobs.append(("掘金官方RSS", fetch_rss))
    results, failures = collect_parallel(jobs, deadline, max_workers=4)
    for batch in results.values():
        items.extend(batch)
    return items, failures


# ---------------------------------------------------------------- B站排行榜
# (rid, 分区名, 主题)；串行请求，-352 风控即停（见模块 docstring）。
# v0.17 借 DailyHotApi（MIT）方法：ranking/v2 带 WBI 签名（公开
# nav 接口取 wbi_img 密钥，无账号无 cookie），并新增 popular 热门
# 接口（实测无风控）与 hotword 热搜词。见 data/source-decisions.md。
BILI_RIDS = [
    (0, "全站", "内容创作"), (36, "科技", "AI变现"), (188, "数码", "内容创作"),
    (160, "生活", "内容创作"), (5, "娱乐", "内容创作"), (4, "游戏", "内容创作"),
    (181, "影视", "内容创作"), (155, "时尚", "内容创作"),
]
BILI_HOST = "api.bilibili.com"
_WBI_MIXIN_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43,
    5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16,
    24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59,
    6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]
_wbi_keys_cache: dict = {}


def _wbi_sign(params: dict, img_key: str, sub_key: str) -> str:
    """WBI 签名（借 DailyHotApi MIT 方法）：mixin key 重排 + md5。"""
    mixin = "".join((img_key + sub_key)[i] for i in _WBI_MIXIN_TAB)[:32]
    signed = dict(params)
    signed["wts"] = str(int(time.time()))
    parts = []
    for key, value in sorted(signed.items()):
        cleaned = re.sub(r"[!'()*]", "", str(value))
        parts.append(f"{urllib.parse.quote(key)}={urllib.parse.quote(cleaned)}")
    query = "&".join(parts)
    return query + "&w_rid=" + hashlib.md5((query + mixin).encode()).hexdigest()


def _bili_wbi_keys(fetcher, deadline: float):
    """从公开 nav 接口取 WBI 密钥（未登录也返回 wbi_img；不使用账号）。"""
    cached = _wbi_keys_cache.get("keys")
    if cached and cached[2] > time.time():
        return cached[0], cached[1]
    result = call_fetcher(
        fetcher, f"https://{BILI_HOST}/x/web-interface/nav",
        allowed_hosts=[BILI_HOST],
        headers={"Referer": "https://www.bilibili.com/"},
        timeout=min(10.0, max(2.0, _remaining(deadline))), retries=1)
    data = scrub_surrogates(json.loads(result.text))
    wbi = ((data.get("data") or {}).get("wbi_img") or {})
    img_key = str(wbi.get("img_url") or "").rsplit("/", 1)[-1].split(".")[0]
    sub_key = str(wbi.get("sub_url") or "").rsplit("/", 1)[-1].split(".")[0]
    if not img_key or not sub_key:
        raise SourceError("B站 nav 未返回 WBI 密钥")
    _wbi_keys_cache["keys"] = (img_key, sub_key, time.time() + 3600)
    return img_key, sub_key


def parse_bilibili_popular(data, topic: str = "内容创作") -> list:
    """popular 热门接口解析（与 ranking 同构，复用 ranking 解析）。"""
    return parse_bilibili_ranking(data, topic)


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
    """B站采集：popular 热门（2 页）+ WBI 签名 ranking 分区榜，串行低频。

    任一接口返回 -352（风控）立即停止本轮全部 B站请求并保留已得
    条目，不重试、不绕过（红线）。
    """
    items, failures = [], []
    headers = {"Referer": "https://www.bilibili.com/"}

    def fetch_json(url, label):
        result = call_fetcher(
            fetcher, url, allowed_hosts=[BILI_HOST], headers=headers,
            timeout=min(12.0, max(2.0, _remaining(deadline))), retries=1)
        try:
            return scrub_surrogates(json.loads(result.text))
        except (ValueError, TypeError):
            raise SourceError(f"B站{label}没有返回有效 JSON")

    # popular 热门：实测无风控，先取 2 页
    for page in (1, 2):
        if _remaining(deadline) <= 0:
            failures.append("B站超总预算，其余接口跳过")
            return items, failures
        try:
            data = fetch_json(
                f"https://{BILI_HOST}/x/web-interface/popular?ps=50&pn={page}",
                "热门")
            items.extend(parse_bilibili_popular(data))
        except BilibiliRiskControl as error:
            failures.append(f"B站热门：{error}")
            return items, failures
        except Exception as error:
            failures.append(f"B站热门 p{page}：{error}")
            break
        time.sleep(0.5)
    # ranking 分区榜（WBI 签名；密钥失败时降级无签名请求一次）
    try:
        img_key, sub_key = _bili_wbi_keys(fetcher, deadline)
    except Exception as error:
        failures.append(f"B站 WBI 密钥：{error}（降级无签名请求）")
        img_key = sub_key = ""
    for rid, label, topic in BILI_RIDS:
        if _remaining(deadline) <= 0:
            failures.append("B站超总预算，其余分区跳过")
            break
        time.sleep(0.5)  # 串行低频，避免触发风控
        params = {"rid": str(rid), "type": "all"}
        query = (_wbi_sign(params, img_key, sub_key) if img_key
                 else urllib.parse.urlencode(params))
        url = f"https://{BILI_HOST}/x/web-interface/ranking/v2?{query}"
        try:
            data = fetch_json(url, f"{label}榜")
            items.extend(parse_bilibili_ranking(data, topic))
        except BilibiliRiskControl as error:
            failures.append(f"B站{label}榜：{error}")
            break  # 风控即停，不继续打其余分区
        except Exception as error:
            failures.append(f"B站{label}榜：{error}")
    return items, failures


# ---------------------------------------------------------------- 国内热榜聚合
# 借用方法（见 data/source-decisions.md）：imsyy/DailyHotApi（MIT）
# 与 ourongxing/newsnow（MIT）的公开接口路由——微博热搜/知乎热榜/
# 头条热榜/百度热搜/36氪热榜/澎湃热榜/华尔街见闻快讯/财联社电报/
# 金十快讯/虎嗅快讯/CSDN 热榜/51CTO 推荐/极客公园/HelloGitHub/
# 什么值得买热榜/B站热搜词。全部免登录公开接口，薄适配为信号条目；
# 需账号 cookie 的源（抖音/雪球/快手）不接入。逐源小流量验证结果
# 见 source-decisions.md；失败逐源记 failures，不静默吞错。


def _hotlist_item(source_id, original_id, title, author, description,
                  platform, topic, url, published):
    return signal_item(source_id, original_id, title, author, description,
                       platform, topic, url, published)


def parse_weibo_hot(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("realtime") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("word") or raw.get("word_scheme"), 240)
        if not title:
            continue
        hot = raw.get("num")
        meta = f"热度 {int(hot)}。" if isinstance(hot, (int, float)) and hot else ""
        items.append(_hotlist_item(
            "weibo-hot", str(raw.get("mid") or title), title, "微博热搜",
            f"{meta}微博实时热搜词，打开搜索页看讨论。",
            "微博", "内容创作",
            f"https://s.weibo.com/weibo?q={urllib.parse.quote(title)}",
            timestamp(raw.get("onboard_time"))))
    return items


def parse_zhihu_hot(data) -> list:
    items = []
    for raw in (data or {}).get("data") or []:
        if not isinstance(raw, dict):
            continue
        target = raw.get("target") or {}
        title = plain_text(target.get("title"), 240)
        url = safe_url(target.get("url"), ["www.zhihu.com", "zhihu.com"])
        if not title or not url:
            continue
        question_id = url.rstrip("/").rsplit("/", 1)[-1]
        if question_id.isdigit():
            url = f"https://www.zhihu.com/question/{question_id}"
        excerpt = plain_text(target.get("excerpt"), 600)
        detail = plain_text(raw.get("detail_text"), 60)
        items.append(_hotlist_item(
            "zhihu-hot", str(target.get("id") or url), title, "知乎热榜",
            (f"{detail}。" if detail else "") + (excerpt or "知乎热榜问题，打开原文看回答。"),
            "知乎", "副业", url, timestamp(target.get("created"))))
    return items


def parse_toutiao_hot(data) -> list:
    items = []
    for raw in (data or {}).get("data") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("Title"), 240)
        cluster = str(raw.get("ClusterIdStr") or raw.get("ClusterId") or "")
        if not title or not cluster:
            continue
        hot = raw.get("HotValue")
        meta = f"热度 {hot}。" if hot else ""
        items.append(_hotlist_item(
            "toutiao-hot", cluster, title, "今日头条热榜",
            f"{meta}今日头条热榜话题，打开原文看报道。",
            "今日头条", "内容创作",
            f"https://www.toutiao.com/trending/{cluster}/", None))
    return items


def parse_baidu_hot(html: str) -> list:
    match = re.search(r"<!--s-data:(.*?)-->", str(html or ""), re.S)
    if not match:
        return []
    try:
        s_data = json.loads(match.group(1))
    except ValueError:
        return []
    cards = ((s_data.get("data") or {}).get("cards")
             or s_data.get("cards") or [])
    content = (cards[0].get("content") if cards else []) or []
    if content and isinstance(content[0].get("content"), list):
        content = content[0]["content"]
    items = []
    for raw in content:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("word") or raw.get("title"), 240)
        if not title:
            continue
        query = plain_text(raw.get("query"), 120) or title
        items.append(_hotlist_item(
            "baidu-hot", str(raw.get("index") or title), title, "百度热搜",
            plain_text(raw.get("desc"), 600) or "百度实时热搜，打开搜索页看详情。",
            "百度", "内容创作",
            f"https://www.baidu.com/s?wd={urllib.parse.quote(query)}", None))
    return items


def parse_36kr_rank(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("hotRankList") or []:
        if not isinstance(raw, dict):
            continue
        material = raw.get("templateMaterial") or {}
        title = plain_text(material.get("widgetTitle"), 240)
        item_id = str(raw.get("itemId") or "")
        if not title or not item_id:
            continue
        items.append(_hotlist_item(
            "36kr-hot", item_id, title,
            plain_text(material.get("authorName"), 60) or "36氪",
            "36氪人气榜文章，打开原文查看。",
            "36氪", "副业", f"https://www.36kr.com/p/{item_id}",
            timestamp(raw.get("publishTime"))))
    return items


def parse_thepaper_hot(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("hotNews") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("name") or raw.get("title"), 240)
        cont_id = str(raw.get("contId") or "")
        if not title or not cont_id:
            continue
        items.append(_hotlist_item(
            "thepaper-hot", cont_id, title, "澎湃新闻",
            "澎湃新闻热榜，打开原文查看。",
            "澎湃新闻", "内容创作",
            f"https://www.thepaper.cn/newsDetail_forward_{cont_id}",
            timestamp(raw.get("pubTime"))))
    return items


def parse_wscn_lives(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("items") or []:
        if not isinstance(raw, dict):
            continue
        content = plain_text(raw.get("content_text") or raw.get("content"), 600)
        if not content:
            continue
        title = content[:80]
        live_id = str(raw.get("id") or "")
        items.append(_hotlist_item(
            "wscn-lives", live_id or title, title, "华尔街见闻",
            content, "华尔街见闻", "副业",
            f"https://wallstreetcn.com/live/global"
            + (f"#{live_id}" if live_id else ""),
            timestamp(raw.get("display_time"))))
    return items


def _cls_signed_query(extra: dict | None = None) -> str:
    """财联社接口签名（借 newsnow/RSSHub 公开方法：参数排序后 sha1→md5）。"""
    params = {"appName": "CailianpressWeb", "os": "web", "sv": "7.7.5",
              **(extra or {})}
    query = urllib.parse.urlencode(sorted(params.items()))
    sign = hashlib.md5(hashlib.sha1(query.encode()).hexdigest().encode()).hexdigest()
    return f"{query}&sign={sign}"


def parse_cls_telegraph(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("roll_data") or []:
        if not isinstance(raw, dict) or raw.get("is_ad"):
            continue
        title = plain_text(raw.get("title") or raw.get("brief"), 240)
        brief = plain_text(raw.get("brief") or raw.get("content"), 600)
        item_id = str(raw.get("id") or "")
        if not title or not item_id:
            continue
        items.append(_hotlist_item(
            "cls-telegraph", item_id, title, "财联社",
            brief or "财联社电报快讯，打开原文查看。",
            "财联社", "副业", f"https://www.cls.cn/detail/{item_id}",
            timestamp(raw.get("ctime"))))
    return items


def parse_jin10_flash(text: str) -> list:
    match = re.search(r"var newest = (\[.*\]);?", str(text or ""), re.S)
    if not match:
        return []
    try:
        rows = json.loads(match.group(1))
    except ValueError:
        return []
    items = []
    for raw in rows if isinstance(rows, list) else []:
        if not isinstance(raw, dict):
            continue
        payload = raw.get("data") or {}
        content = plain_text(payload.get("content") or payload.get("title"), 600)
        if not content:
            continue
        items.append(_hotlist_item(
            "jin10-flash", str(raw.get("id") or content[:40]), content[:80],
            "金十数据", content, "金十数据", "副业",
            f"https://flash.jin10.com/detail/{raw.get('id')}",
            timestamp(raw.get("time"))))
    return items


def parse_huxiu_moment(data) -> list:
    items = []
    rows = (((data or {}).get("data") or {}).get("moment_list") or {}).get("datalist") or []
    for raw in rows:
        if not isinstance(raw, dict):
            continue
        content = plain_text(raw.get("content"), 600)
        if not content:
            continue
        url = safe_url(raw.get("url"), ["www.huxiu.com", "huxiu.com"])
        if not url:
            continue
        user = raw.get("user_info") or {}
        items.append(_hotlist_item(
            "huxiu-moment", str(raw.get("object_id") or url), content[:80],
            plain_text(user.get("username"), 60) or "虎嗅",
            content, "虎嗅", "副业", url,
            timestamp(raw.get("publish_time"))))
    return items


def parse_csdn_hot(data) -> list:
    items = []
    for raw in (data or {}).get("data") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("articleTitle"), 240)
        url = safe_url(raw.get("articleDetailUrl"),
                       ["blog.csdn.net", "csdn.net"])
        if not title or not url:
            continue
        meta = []
        if isinstance(raw.get("viewCount"), (int, float)):
            meta.append(f"阅读 {int(raw['viewCount'])}")
        if isinstance(raw.get("favorCount"), (int, float)):
            meta.append(f"收藏 {int(raw['favorCount'])}")
        items.append(_hotlist_item(
            "csdn-hot", url, title,
            plain_text(raw.get("nickName"), 60) or "CSDN",
            ("CSDN 热榜文章" + (f"（{' · '.join(meta)}）" if meta else "")
             + "，打开原文查看。"),
            "CSDN", "自由职业", url, None))
    return items


def parse_51cto_recommend(data) -> list:
    items = []
    rows = (((data or {}).get("data") or {}).get("data") or {}).get("list") or []
    for raw in rows:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 240)
        url = safe_url(raw.get("url"), ["www.51cto.com", "51cto.com",
                                        "blog.51cto.com"])
        if not title or not url:
            continue
        items.append(_hotlist_item(
            "51cto-hot", url, title, "51CTO",
            plain_text(raw.get("abstract"), 600) or "51CTO 推荐文章，打开原文查看。",
            "51CTO", "自由职业", url, timestamp(raw.get("pubdate"))))
    return items


def parse_geekpark(data) -> list:
    items = []
    for raw in (data or {}).get("homepage_posts") or []:
        post = (raw or {}).get("post") or {}
        title = plain_text(post.get("title"), 240)
        post_id = str(post.get("id") or "")
        if not title or not post_id:
            continue
        authors = post.get("authors") or []
        author = plain_text((authors[0] or {}).get("name"), 60) if authors else ""
        items.append(_hotlist_item(
            "geekpark-hot", post_id, title, author or "极客公园",
            plain_text(post.get("abstract"), 600) or "极客公园文章，打开原文查看。",
            "极客公园", "AI变现", f"https://www.geekpark.net/news/{post_id}",
            None))
    return items


def parse_hellogithub(data) -> list:
    items = []
    for raw in (data or {}).get("data") or []:
        if not isinstance(raw, dict):
            continue
        full_name = plain_text(raw.get("full_name"), 140)
        title = plain_text(raw.get("title"), 240)
        item_id = str(raw.get("item_id") or "")
        if not full_name or not item_id:
            continue
        summary = plain_text(raw.get("summary"), 600)
        lang = plain_text(raw.get("primary_lang"), 40)
        body = f"{title}。{summary}" if summary else title
        if lang:
            body = f"{lang} · {body}"
        items.append(_hotlist_item(
            "hellogithub-hot", item_id,
            f"{full_name}：{title[:80]}" if title else full_name,
            plain_text(raw.get("author"), 60) or "HelloGitHub",
            body or "HelloGitHub 精选开源项目，打开看介绍与仓库。",
            "GitHub", "副业", f"https://hellogithub.com/repository/{item_id}",
            None))
    return items


def parse_smzdm_rank(data) -> list:
    items = []
    for raw in (data or {}).get("data") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 240)
        article_id = str(raw.get("article_id") or raw.get("article_show_id") or "")
        if not title or not article_id:
            continue
        content = plain_text(raw.get("content"), 600)
        items.append(_hotlist_item(
            "smzdm-hot", article_id, title,
            plain_text(raw.get("channel_name"), 40) or "什么值得买",
            content or "什么值得买热榜好价，打开原文看价格与购买入口。",
            "什么值得买", "副业",
            f"https://post.smzdm.com/p/{article_id}/",
            timestamp(raw.get("publish_time"))))
    return items


def parse_bili_hotword(data) -> list:
    items = []
    for raw in (data or {}).get("list") or []:
        if not isinstance(raw, dict):
            continue
        keyword = plain_text(raw.get("show_name") or raw.get("keyword"), 120)
        if not keyword:
            continue
        score = raw.get("score")
        meta = f"热度 {int(score)}。" if isinstance(score, (int, float)) and score else ""
        items.append(_hotlist_item(
            "bili-hotword", keyword, keyword, "B站热搜",
            f"{meta}B站热搜词，打开搜索页看相关视频。",
            "B站", "内容创作",
            f"https://search.bilibili.com/all?keyword={urllib.parse.quote(keyword)}",
            None))
    return items


def _hotlist_specs():
    """热榜端点规格：(标签, 请求函数)。请求函数返回解析后条目。"""
    def json_get(url, hosts, parse, headers=None, retries=1):
        def run(fetcher, deadline):
            result = call_fetcher(
                fetcher, url, allowed_hosts=hosts, headers=headers,
                timeout=min(12.0, max(2.0, _remaining(deadline))),
                retries=retries)
            try:
                data = scrub_surrogates(json.loads(result.text))
            except (ValueError, TypeError):
                raise SourceError("热榜接口没有返回有效 JSON")
            return parse(data)
        return run

    def text_get(url, hosts, parse, headers=None, retries=1):
        def run(fetcher, deadline):
            result = call_fetcher(
                fetcher, url, allowed_hosts=hosts, headers=headers,
                timeout=min(12.0, max(2.0, _remaining(deadline))),
                retries=retries)
            return parse(result.text)
        return run

    def kr36_rank(fetcher, deadline):
        body = json.dumps({
            "partner_id": "wap",
            "param": {"siteId": 1, "platformId": 2},
            "timestamp": int(time.time() * 1000),
        }).encode()
        result = call_fetcher(
            fetcher, "https://gateway.36kr.com/api/mis/nav/home/nav/rank/hot",
            allowed_hosts=["gateway.36kr.com"], method="POST", body=body,
            headers={"Content-Type": "application/json; charset=utf-8"},
            timeout=min(12.0, max(2.0, _remaining(deadline))), retries=1)
        return parse_36kr_rank(scrub_surrogates(json.loads(result.text)))

    def cls_telegraph(fetcher, deadline):
        query = _cls_signed_query({
            "last_time": str(int(time.time())), "refresh_type": "1",
            "rn": "30"})
        result = call_fetcher(
            fetcher, f"https://www.cls.cn/v1/roll/get_roll_list?{query}",
            allowed_hosts=["www.cls.cn"],
            headers={"Referer": "https://www.cls.cn/telegraph"},
            timeout=min(12.0, max(2.0, _remaining(deadline))), retries=1)
        return parse_cls_telegraph(scrub_surrogates(json.loads(result.text)))

    return [
        ("微博热搜", json_get("https://weibo.com/ajax/side/hotSearch",
                              ["weibo.com"], parse_weibo_hot,
                              {"Referer": "https://weibo.com/"}, retries=2)),
        ("知乎热榜", json_get("https://api.zhihu.com/topstory/hot-lists/total?limit=50",
                              ["api.zhihu.com"], parse_zhihu_hot,
                              {"Referer": "https://www.zhihu.com/hot"}, retries=2)),
        ("头条热榜", json_get("https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc",
                              ["www.toutiao.com"], parse_toutiao_hot)),
        ("百度热搜", text_get("https://top.baidu.com/board?tab=realtime",
                              ["top.baidu.com"], parse_baidu_hot)),
        ("36氪热榜", kr36_rank),
        ("澎湃热榜", json_get("https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar",
                              ["cache.thepaper.cn"], parse_thepaper_hot)),
        ("华尔街见闻快讯", json_get(
            "https://api-one-wscn.awtmt.com/apiv1/content/lives?channel=global-channel&client=pc&limit=30&first_page=true&accept=live%2Cvip-live",
            ["api-one-wscn.awtmt.com"], parse_wscn_lives)),
        ("财联社电报", cls_telegraph),
        ("金十快讯", text_get("https://www.jin10.com/flash_newest.js",
                              ["www.jin10.com"], parse_jin10_flash)),
        ("虎嗅快讯", json_get("https://moment-api.huxiu.com/web-v3/moment/feed?platform=www",
                              ["moment-api.huxiu.com"], parse_huxiu_moment,
                              {"Referer": "https://www.huxiu.com/moment/"})),
        ("CSDN热榜", json_get("https://blog.csdn.net/phoenix/web/blog/hot-rank?page=0&pageSize=30",
                              ["blog.csdn.net"], parse_csdn_hot)),
        ("51CTO推荐", json_get("https://api-media.51cto.com/index/index/recommend",
                               ["api-media.51cto.com"], parse_51cto_recommend)),
        ("极客公园", json_get("https://mainssl.geekpark.net/api/v2",
                              ["mainssl.geekpark.net"], parse_geekpark,
                              retries=2)),
        ("HelloGitHub", json_get("https://abroad.hellogithub.com/v1/?sort_by=featured&tid=&page=1",
                                 ["abroad.hellogithub.com"], parse_hellogithub)),
        ("什么值得买热榜", json_get("https://post.smzdm.com/rank/json_more/?unit=1",
                                    ["post.smzdm.com"], parse_smzdm_rank)),
        ("B站热搜词", json_get("https://s.search.bilibili.com/main/hotword?limit=30",
                               ["s.search.bilibili.com"], parse_bili_hotword)),
    ]


def collect_hotlists(fetcher, deadline: float):
    """国内热榜聚合采集：16 个公开热榜接口并行，逐源失败可见。"""
    specs = _hotlist_specs()
    results, failures = collect_parallel(
        [(label, (lambda run=run: run(fetcher, deadline)))
         for label, run in specs], deadline, max_workers=6)
    items = []
    for label, _run in specs:
        batch = results.get(label) or []
        if label in results and not batch:
            failures.append(f"{label}：接口返回但无有效条目")
        items.extend(batch)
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
    def fetch(spec):
        platform, url, topic = spec
        if _remaining(deadline) <= 0:
            raise SourceError(f"{platform} 超总预算，跳过")
        host = urllib.parse.urlsplit(url).hostname
        result = call_fetcher(fetcher, url, allowed_hosts=[host],
                              timeout=min(15.0, _remaining(deadline)),
                              retries=1)
        parsed = parse_news_feed(result.text, platform, topic)
        if not parsed:
            raise SourceError(f"{platform} RSS 无有效条目（可能返回 HTML 外壳）")
        return parsed

    results, failures = collect_parallel(
        [(spec[0], (lambda spec=spec: fetch(spec)))
         for spec in DOMESTIC_NEWS_FEEDS], deadline, max_workers=4)
    items = [item for batch in results.values() for item in batch]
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
    "bilibili": 90.0, "rsshub": 180.0, "hotlists": 90.0,
}
_GROUP_NAMES = {
    "xianbao": "线报酷全频道", "deal-feeds": "什么值得买好价Feed",
    "blog-feeds": "国内博客Feed", "domestic-news": "国内新闻RSS",
    "v2ex": "V2EX公开API", "juejin": "掘金公开API+RSS",
    "bilibili": "B站排行榜API", "rsshub": "RSSHub国内路由",
    "hotlists": "国内热榜聚合",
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
        ("hotlists", lambda: collect_hotlists(
            fetcher, time.monotonic() + group_budget("hotlists"))),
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
        money_hit = sum(1 for item in labelled
                        if item.get("moneyKeywords") or item.get("dealChannel"))
        sources.append({
            "id": group_id, "name": _GROUP_NAMES[group_id], "status": status,
            "count": len(labelled), "uniqueCount": 0, "moneyHit": money_hit,
            "ms": ms,
            "failures": [str(f)[:200] for f in failures[:5]],
            "failureCount": len(failures),
        })
        log(f"国内快采 {_GROUP_NAMES[group_id]}：{status} {len(labelled)} 条"
            f"（搞钱命中 {money_hit}），耗时 {ms}ms"
            + (f"，失败 {len(failures)} 项" if failures else ""))

    merged, unique_counts = _dedupe(groups_items)
    for source, unique in zip(sources, unique_counts):
        source["uniqueCount"] = unique
    if max_items and len(merged) > max_items:
        merged = merged[:max_items]
    total_money = sum(s["moneyHit"] for s in sources)
    log(f"国内快采完成：采集 {sum(s['count'] for s in sources)} → "
        f"搞钱命中 {total_money} → 去重后 {len(merged)} 条")
    return merged, sources
