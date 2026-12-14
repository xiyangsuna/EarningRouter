"""v0.11 全面平台接入：免费公开源 + 可选 key 源。

第一层（零依赖、公开 RSS/sitemap/公开页）：
- Reddit 公开 .rss（搞钱版块）：数据中心 IP 常被 Reddit 限流/404，
  失败如实降级保留旧快照，不绕过；官方 API 路线见 key 源。
- Indie Hackers：官方 feed 被 Cloudflare 403，改用公开 sitemap
  取最新 /post/ 帖子（标题由 slug 还原，标注来源）。
- Starter Story：公开 sitemap 取最新 blog/stories 案例索引。
- ezindie 独立开发变现周刊：公开周刊页解析每期条目（中文解读标题
  + X 原帖链接），信号链接指向周刊条目页并保留原帖链接于摘要。

第三层（可选 key，未配置跳过不报错）：
- Reddit 官方 API（REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET，client_credentials）
- YouTube Data API（YOUTUBE_API_KEY，search.list 搞钱关键词）
- X 官方 API（X_BEARER_TOKEN，观察名单账号 recent search）
凭据只从环境变量读，绝不硬编码/入库。
"""
from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.parse

from .http_client import (SourceError, cached_request, call_fetcher,
                          collect_parallel, request, safe_url,
                          scrub_surrogates)
from .money import is_money_post
from .progress import log
from .rotation import rotate_slice
from .signals import signal_item
from .textutil import plain_text, timestamp

# ---------------------------------------------------------------- Reddit RSS
REDDIT_SUBS = [
    ("SideProject", "副业"), ("Entrepreneur", "副业"),
    ("passive_income", "副业"), ("juststart", "副业"),
    ("smallbusiness", "本地生意"), ("freelance", "自由职业"),
    ("digitalnomad", "远程工作"), ("EtsySellers", "跨境电商"),
    # v0.17 扩版块（old.reddit.com 公开 RSS 实测可用，见 source-decisions）
    ("EntrepreneurRideAlong", "副业"), ("SaaS", "副业"),
    ("microsaas", "副业"), ("indiehackers", "副业"),
    ("ecommerce", "跨境电商"), ("shopify", "跨境电商"),
    ("Flipping", "副业"), ("WorkOnline", "远程工作"),
    ("beermoney", "副业"), ("digital_marketing", "副业"),
]


def parse_reddit_rss(text: str, sub: str, topic: str) -> list:
    from .open_sources import parse_feed_entries
    items = []
    for entry in parse_feed_entries(text):
        url = safe_url(entry["link"], ["www.reddit.com", "reddit.com",
                                        "old.reddit.com"])
        if not url:
            continue
        body = f"{entry['title']} {entry['summary']}"
        if not is_money_post(body) and not re.search(
                r"built|launch|revenue|income|sales|customers|mrr|"
                r"side project|my app|my saas|first sale", body, re.I):
            continue
        author = entry["author"] or f"r/{sub}"
        if author.startswith("/u/"):
            author = "u/" + author[3:]
        items.append(signal_item(
            "reddit-signals", url, entry["title"], author,
            entry["summary"] or f"r/{sub} 帖子，打开原文查看讨论。",
            "Reddit", topic, url, timestamp(entry["published"])))
    return items


def collect_reddit(source: dict, fetcher=request,
                   budget_seconds: float = 90.0, cache=None) -> dict:
    """Reddit 公开 RSS（old.reddit.com 域名实测可用；www 域名对数据
    中心 IP 返回 404/429）。串行低频 + 条件请求，429 冷却不绕过。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    items, failures = [], []
    ok_subs = 0
    for sub, topic in REDDIT_SUBS:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            failures.append("Reddit 采集超时，其余版块跳过")
            break
        if items or failures:
            time.sleep(1.0)  # 串行低频，尊重 Reddit 限流
        url = f"https://old.reddit.com/r/{sub}/top/.rss?t=week&limit=100"
        try:
            result, _nm = cached_request(
                url, cache, fetcher=fetcher,
                allowed_hosts=["old.reddit.com"],
                timeout=min(12.0, remaining), retries=1)
            items.extend(parse_reddit_rss(result.text, sub, topic))
            ok_subs += 1
        except Exception as error:
            failures.append(f"r/{sub}：{error}")
            if getattr(error, "status", None) == "limited":
                failures.append("Reddit 限流冷却，本轮停止其余版块请求")
                break
    if not items:
        raise SourceError(
            "Reddit 公开 RSS 本轮无有效条目（数据中心 IP 常被限流），"
            f"保留上次快照；可配置官方 API。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:1200], "complete": not failures,
            "totalAvailable": None, "failures": failures,
            "stats": {"subsOk": ok_subs, "subsTotal": len(REDDIT_SUBS),
                      "successRate": round(ok_subs / max(1, len(REDDIT_SUBS)), 3)}}


# ---------------------------------------------------------------- sitemap 通用
def parse_sitemap_entries(text: str) -> list:
    """sitemap XML -> [{loc, lastmod}]（兼容字段顺序差异）。"""
    entries = []
    for block in re.findall(r"<url>(.*?)</url>", str(text or ""), re.S):
        loc = re.search(r"<loc>([^<]+)</loc>", block)
        if not loc:
            continue
        lastmod = re.search(r"<lastmod>([^<]+)</lastmod>", block)
        entries.append({"loc": loc.group(1).strip(),
                        "lastmod": (lastmod.group(1).strip() if lastmod else "")})
    return entries


def _slug_title(url: str) -> str:
    slug = urllib.parse.urlsplit(url).path.rstrip("/").rsplit("/", 1)[-1]
    # 去尾部帖子 ID：纯十六进制（旧）与混合大小写字母数字 ID（如
    # 2AeZVo7AGqDT1YvzHjkZ，旧正则漏剥导致标题带乱码尾巴）
    slug = re.sub(r"-[0-9a-f]{8,}$", "", slug)
    slug = re.sub(r"-[A-Za-z0-9]{16,}$", "", slug)
    slug = re.sub(r"-[A-Za-z0-9]*\d[A-Za-z0-9]{11,}$", "", slug)
    title = slug.replace("-", " ").strip()
    return title[:1].upper() + title[1:] if title else url


def parse_indiehackers_sitemap(text: str, cap: int = 30000) -> list:
    posts = [e for e in parse_sitemap_entries(text) if "/post/" in e["loc"]]
    posts.sort(key=lambda e: e["lastmod"], reverse=True)
    items = []
    for entry in posts[:cap]:
        url = safe_url(entry["loc"], ["www.indiehackers.com",
                                       "indiehackers.com"])
        if not url:
            continue
        title = _slug_title(url)
        items.append(signal_item(
            "indiehackers-signals", url, title, "Indie Hackers 社区",
            "Indie Hackers 社区帖子（标题由公开 sitemap slug 还原，"
            "作者与正文见原文；收入宣称以原文为准，未核验）。",
            "Indie Hackers", "副业", url, timestamp(entry["lastmod"])))
    return items


def parse_indiehackers_products(text: str, cap: int = 20000) -> list:
    """IH 产品页 sitemap（ih-products-*.xml）：独立开发者产品案例，
    产品页含收入里程碑（创始人自述），是项目卡的强证据来源。"""
    entries = [e for e in parse_sitemap_entries(text) if "/product/" in e["loc"]]
    entries.sort(key=lambda e: e["lastmod"], reverse=True)
    items = []
    for entry in entries[:cap]:
        url = safe_url(entry["loc"], ["www.indiehackers.com",
                                       "indiehackers.com"])
        if not url:
            continue
        name = _slug_title(url)
        items.append(signal_item(
            "indiehackers-signals", url, f"{name}（Indie Hackers 产品案例）",
            "Indie Hackers 产品库",
            "Indie Hackers 产品案例页：独立开发者产品与收入里程碑"
            "（创始人自述、未审计，细节见原文）。",
            "Indie Hackers", "副业", url, timestamp(entry["lastmod"])))
    return items


def collect_indiehackers(source: dict, fetcher=request,
                         budget_seconds: float = 90.0, cache=None) -> dict:
    """IH sitemap 采集：帖子分片 + 产品分片，条件请求跳过未变分片
    （分片 24MB 级，未变时 304 省整轮下载；旧版全量重下约 207s）。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    index, _nm = cached_request(
        "https://www.indiehackers.com/sitemap.xml", cache, fetcher=fetcher,
        allowed_hosts=["www.indiehackers.com", "indiehackers.com"],
        timeout=min(12.0, max(2.0, deadline - time.monotonic())), retries=1)
    shards = [loc for loc in re.findall(r"<loc>([^<]+)</loc>", index.text)
              if "ih-sitemap-" in loc or "ih-products-" in loc]
    if not shards:
        raise SourceError("Indie Hackers sitemap 索引无帖子分片，保留上次快照。")

    def fetch_shard(shard):
        result, not_modified = cached_request(
            shard, cache, fetcher=fetcher,
            allowed_hosts=["www.indiehackers.com", "indiehackers.com"],
            max_bytes=24_000_000,
            timeout=min(25.0, max(2.0, deadline - time.monotonic())),
            retries=1)
        if "ih-products-" in shard:
            return parse_indiehackers_products(result.text), not_modified
        return parse_indiehackers_sitemap(result.text), not_modified

    results, failures = collect_parallel(
        [(shard.rsplit("/", 1)[-1], (lambda shard=shard: fetch_shard(shard)))
         for shard in shards], deadline, max_workers=3)
    items, not_modified_count = [], 0
    for batch, not_modified in results.values():
        items.extend(batch)
        not_modified_count += 1 if not_modified else 0
    items = sorted({it["id"]: it for it in items}.values(), key=lambda it: str(it.get("publishedAt") or ""), reverse=True)[:40000]
    if not items:
        raise SourceError("Indie Hackers sitemap 无有效帖子，保留上次快照。")
    return {"items": items, "complete": not failures, "totalAvailable": None,
            "failures": failures,
            "stats": {"shards": len(shards), "shardsOk": len(results),
                      "notModifiedShards": not_modified_count,
                      "successRate": round(len(results) / max(1, len(shards)), 3)}}


def parse_starterstory_sitemap(text: str, cap: int = 20000) -> list:
    entries = [e for e in parse_sitemap_entries(text)
               if re.search(r"/(blog|stories|businesses)/[^/]+$", e["loc"])
               and e["lastmod"]]
    entries.sort(key=lambda e: e["lastmod"], reverse=True)
    items = []
    for entry in entries[:cap]:
        url = safe_url(entry["loc"], ["www.starterstory.com",
                                       "starterstory.com"])
        if not url:
            continue
        items.append(signal_item(
            "starterstory-signals", url, _slug_title(url), "Starter Story",
            "Starter Story 创始人案例（标题由公开 sitemap slug 还原，"
            "收入为创始人自述、未审计，细节见原文）。",
            "Starter Story", "副业", url, timestamp(entry["lastmod"])))
    return items


def collect_starterstory(source: dict, fetcher=request) -> dict:
    # 官方 sitemap 302 跳 CloudFront 的 .xml.gz，允许该 CDN 域名并解压
    result = call_fetcher(
        fetcher, "https://www.starterstory.com/sitemap.xml",
        allowed_hosts=["www.starterstory.com", "starterstory.com",
                       "d1coqmn8qm80r4.cloudfront.net"],
        max_bytes=24_000_000, timeout=20.0)
    text = result.text
    raw = getattr(result, "raw", b"") or b""
    if raw[:2] == b"\x1f\x8b":
        import gzip
        text = gzip.decompress(raw).decode("utf-8", "replace")
    items = parse_starterstory_sitemap(text)
    if not items:
        raise SourceError("Starter Story sitemap 无有效案例，保留上次快照。")
    return {"items": items, "complete": True, "totalAvailable": None}


# ---------------------------------------------------------------- ezindie 周刊
def parse_ezindie_issue(html: str, issue_url: str) -> list:
    """解析一期周刊：h2/h3 条目标题 + 其后最近的 X 原帖链接。"""
    items = []
    # 按标题切分正文块
    parts = re.split(r"<h[23][^>]*>", str(html or ""))
    for part in parts[1:]:
        title_html = part.split("</h", 1)[0]
        title = plain_text(re.sub(r"<[^>]+>", " ", title_html), 200)
        title = re.sub(r"^\d+[、.．]\s*", "", title).strip()
        if len(title) < 6:
            continue
        x_match = re.search(r"https://(?:x|twitter)\.com/([\w]+)/status/(\d+)",
                            part)
        body = plain_text(re.sub(r"<[^>]+>", " ", part), 900)
        if x_match:
            handle, status_id = x_match.group(1), x_match.group(2)
            original = f"https://x.com/{handle}/status/{status_id}"
            summary = (f"ezindie 周刊精选条目，X 原帖 @{handle}：{original}。"
                       f"{body[:500]}")
            author = f"@{handle}"
            item_id = original
        else:
            summary = f"ezindie 周刊精选条目。{body[:500]}"
            author = "ezindie 周刊"
            item_id = f"{issue_url}#{title[:40]}"
        items.append(signal_item(
            "ezindie-signals", item_id, title, author, summary,
            "ezindie周刊", "副业", issue_url, None))
    return items


def collect_ezindie(source: dict, fetcher=request,
                    budget_seconds: float = 90.0, cache=None) -> dict:
    """ezindie 周刊：已发布期号内容不变，条件请求让历史期号 304
    跳过正文（169 期全量重下是旧版长尾）；最新期号优先。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    index = call_fetcher(fetcher, "https://www.ezindie.com/weekly",
                         allowed_hosts=["www.ezindie.com", "ezindie.com"],
                         timeout=min(12.0, max(2.0, deadline - time.monotonic())),
                         retries=1)
    found = {int(n) for n in re.findall(r"/weekly/issue-(\d+)", index.text)}
    # 索引只露近期期号；全期 1..max 逐期回填（实测169期全存在）
    issues = list(range(max(found), 0, -1)) if found else []
    if not issues:
        raise SourceError("ezindie 周刊索引无期号，保留上次快照。")

    def fetch_issue(number):
        url = f"https://www.ezindie.com/weekly/issue-{number}"
        result, not_modified = cached_request(
            url, cache, fetcher=fetcher,
            allowed_hosts=["www.ezindie.com", "ezindie.com"],
            timeout=min(12.0, max(2.0, deadline - time.monotonic())),
            retries=1)
        return parse_ezindie_issue(result.text, url), not_modified

    results, failures = collect_parallel(
        [(f"第{number}期", (lambda number=number: fetch_issue(number)))
         for number in issues], deadline, max_workers=6)
    items, not_modified_count = [], 0
    for batch, not_modified in results.values():
        items.extend(batch)
        not_modified_count += 1 if not_modified else 0
    if not items:
        raise SourceError(
            f"ezindie 周刊采集无有效条目，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:3000],
            "complete": not failures, "totalAvailable": None,
            "failures": failures,
            "stats": {"issues": len(issues), "issuesOk": len(results),
                      "notModifiedIssues": not_modified_count,
                      "successRate": round(len(results) / max(1, len(issues)), 3)}}


# ---------------------------------------------------------------- 第三层 key 源
def _json_or_error(text: str):
    try:
        return scrub_surrogates(json.loads(text))
    except (ValueError, TypeError):
        raise SourceError("来源没有返回有效 JSON；未覆盖已有快照。")


def collect_reddit_api(source: dict, fetcher=request,
                       budget_seconds: float = 90.0) -> dict:
    client_id = os.environ.get("REDDIT_CLIENT_ID")
    client_secret = os.environ.get("REDDIT_CLIENT_SECRET")
    if not client_id or not client_secret:
        raise SourceError(
            "未配置 REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET（Reddit 官方 API "
            "免费注册），跳过，保留旧快照。", "blocked")
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    token_result = call_fetcher(
        fetcher, "https://www.reddit.com/api/v1/access_token",
        method="POST", body=b"grant_type=client_credentials",
        headers={"Authorization": f"Basic {basic}",
                 "Content-Type": "application/x-www-form-urlencoded"},
        allowed_hosts=["www.reddit.com"], timeout=12.0)
    token = _json_or_error(token_result.text).get("access_token")
    if not token:
        raise SourceError("Reddit 官方 API 未返回 access_token，保留旧快照。")
    items, failures = [], []
    for sub, topic in REDDIT_SUBS:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        url = (f"https://oauth.reddit.com/r/{sub}/top"
               "?t=week&limit=25&raw_json=1")
        try:
            result = call_fetcher(
                fetcher, url,
                headers={"Authorization": f"Bearer {token}"},
                allowed_hosts=["oauth.reddit.com"],
                timeout=min(12.0, remaining))
            for child in ((_json_or_error(result.text).get("data") or {})
                          .get("children") or []):
                data = child.get("data") or {}
                permalink = data.get("permalink") or ""
                post_url = safe_url(f"https://www.reddit.com{permalink}",
                                    ["www.reddit.com"])
                title = plain_text(data.get("title"), 240)
                if not post_url or not title:
                    continue
                body = plain_text(data.get("selftext"), 1200)
                if not is_money_post(f"{title} {body}"):
                    continue
                items.append(signal_item(
                    "reddit-api-signals", post_url, title,
                    f"u/{plain_text(data.get('author'), 60) or sub}",
                    body or f"r/{sub} 帖子，打开原文查看讨论。",
                    "Reddit", topic, post_url,
                    timestamp(data.get("created_utc"))))
        except Exception as error:
            failures.append(f"r/{sub}：{error}")
    if not items:
        raise SourceError(
            f"Reddit 官方 API 本轮无有效条目，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:100],
            "complete": not failures, "totalAvailable": None,
            "failures": failures}


YOUTUBE_API_QUERIES = ["side hustle ideas", "indie hacker revenue",
                       "副业 搞钱", "make money online beginner"]


def collect_youtube_api(source: dict, fetcher=request,
                        budget_seconds: float = 90.0) -> dict:
    api_key = os.environ.get("YOUTUBE_API_KEY")
    if not api_key:
        raise SourceError(
            "未配置 YOUTUBE_API_KEY（YouTube Data API 免费额度），跳过，"
            "保留旧快照。", "blocked")
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    items, failures = [], []
    for query in YOUTUBE_API_QUERIES:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        url = ("https://www.googleapis.com/youtube/v3/search?"
               + urllib.parse.urlencode(
                   {"part": "snippet", "type": "video", "maxResults": "15",
                    "order": "date", "q": query, "key": api_key}))
        try:
            result = call_fetcher(fetcher, url,
                                  allowed_hosts=["www.googleapis.com"],
                                  timeout=min(12.0, remaining))
            for entry in _json_or_error(result.text).get("items") or []:
                video_id = (entry.get("id") or {}).get("videoId")
                snippet = entry.get("snippet") or {}
                title = plain_text(snippet.get("title"), 240)
                if not video_id or not title:
                    continue
                items.append(signal_item(
                    "youtube-api-signals", video_id, title,
                    plain_text(snippet.get("channelTitle"), 80) or "YouTube",
                    plain_text(snippet.get("description"), 1200)
                    or "YouTube 视频，打开原视频查看。",
                    "YouTube", "副业",
                    f"https://www.youtube.com/watch?v={video_id}",
                    timestamp(snippet.get("publishedAt"))))
        except Exception as error:
            failures.append(f"{query}：{error}")
    if not items:
        raise SourceError(
            f"YouTube Data API 本轮无有效条目，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:300],
            "complete": not failures, "totalAvailable": None,
            "failures": failures}


X_API_QUERY = ("(MRR OR \"side hustle\" OR 副业 OR 搞钱 OR \"build in public\") "
               "-is:retweet lang:en OR lang:zh")


def collect_x_api(source: dict, fetcher=request,
                  budget_seconds: float = 60.0) -> dict:
    token = os.environ.get("X_BEARER_TOKEN")
    if not token:
        raise SourceError(
            "未配置 X_BEARER_TOKEN（X 官方 API 按量付费，约 $0.005/条读），"
            "跳过，保留旧快照；X 精选帖子维持人工核验。", "blocked")
    url = ("https://api.x.com/2/tweets/search/recent?"
           + urllib.parse.urlencode(
               {"query": X_API_QUERY, "max_results": "50",
                "tweet.fields": "created_at,author_id,public_metrics",
                "expansions": "author_id",
                "user.fields": "username,name"}))
    result = call_fetcher(fetcher, url,
                          headers={"Authorization": f"Bearer {token}"},
                          allowed_hosts=["api.x.com", "api.twitter.com"],
                          timeout=min(15.0, budget_seconds))
    data = _json_or_error(result.text)
    users = {u.get("id"): u for u in
             (data.get("includes") or {}).get("users") or []}
    items = []
    for tweet in data.get("data") or []:
        user = users.get(tweet.get("author_id")) or {}
        username = plain_text(user.get("username"), 40)
        text = plain_text(tweet.get("text"), 1200)
        if not username or not text or not tweet.get("id"):
            continue
        items.append(signal_item(
            "x-api-signals", str(tweet["id"]),
            text.split("\n")[0][:120], f"@{username}", text,
            "X", "副业", f"https://x.com/{username}/status/{tweet['id']}",
            timestamp(tweet.get("created_at"))))
    if not items:
        raise SourceError("X 官方 API 本轮无有效条目，保留上次快照。")
    log(f"x-api-signals 官方 API 采集 {len(items)} 条")
    return {"items": items[:50], "complete": True, "totalAvailable": None}


# ---------------------------------------------------------------- 博客/周刊 RSS
def load_blog_feeds() -> list:
    from pathlib import Path
    path = Path(__file__).parent / "data" / "blog_feeds.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text("utf-8"))
    except (ValueError, OSError):
        return []
    return [f for f in data.get("feeds") or []
            if isinstance(f, dict) and f.get("url") and f.get("name")]


def collect_blog_feeds(source: dict, fetcher=request, feeds=None,
                       budget_seconds: float = 150.0, cache=None) -> dict:
    """独立开发/搞钱/创业博客与周刊公开 RSS，轮换采集+搞钱过滤。

    条件请求：未变 feed 304 沿用缓存正文解析（博客更新慢，小时轮次
    多数未变）；并行收集到期即返回，不被慢 feed 拖死。
    """
    from .open_sources import parse_feed_entries
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    feeds = feeds if feeds is not None else load_blog_feeds()
    if not feeds:
        raise SourceError("博客 feed 注册表为空，未启用采集。", "blocked")
    feeds, rotation = rotate_slice(feeds, 100000, label="blog-feeds")  # 并行全量

    def fetch_feed(feed):
        host = urllib.parse.urlsplit(feed["url"]).hostname
        result, not_modified = cached_request(
            feed["url"], cache, fetcher=fetcher, allowed_hosts=[host],
            timeout=min(15.0, max(2.0, deadline - time.monotonic())),
            retries=1)
        out = []
        for entry in parse_feed_entries(result.text)[:200]:
            text = f"{entry['title']} {entry['summary']}"
            if feed.get("moneyOnly", True) and not is_money_post(text):
                continue
            out.append(signal_item(
                "blog-feeds", entry["link"], entry["title"],
                entry["author"] or feed["name"],
                entry["summary"] or "博客/周刊条目，打开原文查看。",
                feed.get("platform") or "博客",
                feed.get("topic") or "副业",
                entry["link"], timestamp(entry["published"])))
        return out, not_modified

    results, failures = collect_parallel(
        [(feed["name"], (lambda feed=feed: fetch_feed(feed))) for feed in feeds],
        deadline, max_workers=8)
    items, not_modified_count = [], 0
    for batch, not_modified in results.values():
        items.extend(batch)
        not_modified_count += 1 if not_modified else 0
    if not items:
        raise SourceError(
            f"博客 feed 本轮无有效条目，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:8000],
            "complete": not failures and not rotation["rotated"],
            "rotation": rotation, "totalAvailable": None,
            "failures": failures,
            "stats": {"feeds": len(feeds), "feedsOk": len(results),
                      "notModifiedFeeds": not_modified_count,
                      "successRate": round(len(results) / max(1, len(feeds)), 3)}}


# ---------------------------------------------------------------- 职位 RSS/API 扩容
def collect_job_feeds(source: dict, fetcher=request, feeds=None,
                      budget_seconds: float = 150.0, cache=None) -> dict:
    """v0.12 核验公开职位 RSS（VueJobs/CryptoJobs/Dribbble 等）全量接入。"""
    import hashlib
    from pathlib import Path
    from .connectors import COLORS, _category_for
    from .enrich import enrich_item
    from .open_sources import parse_feed_entries
    if feeds is None:
        path = Path(__file__).parent / "data" / "job_feeds.json"
        try:
            feeds = json.loads(path.read_text("utf-8")).get("sources") or []
        except (ValueError, OSError):
            feeds = []
    feeds = [f for f in feeds if str(f.get("format","")).startswith("rss")]
    if not feeds:
        raise SourceError("职位 feed 注册表为空，未启用采集。", "blocked")
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    items, failures = [], []

    def fetch_feed(feed):
        host = urllib.parse.urlsplit(feed["url"]).hostname
        result, _nm = cached_request(
            feed["url"], cache, fetcher=fetcher,
            allowed_hosts=[host, "www." + host.removeprefix("www."),
                           host.removeprefix("www.")],
            timeout=min(15.0, max(2.0, deadline - time.monotonic())),
            retries=1)
        out = []
        for entry in parse_feed_entries(result.text):
            url = safe_url(entry["link"])
            if not url:
                continue
            category = _category_for(entry["title"])
            out.append(enrich_item({
                "id": "job-feeds-" + hashlib.sha256(url.encode()).hexdigest()[:20],
                "sourceId": "job-feeds", "originalId": url, "kind": "job",
                "title": entry["title"],
                "subtitle": entry["author"] or feed["name"],
                "company": entry["author"] or feed["name"],
                "description": entry["summary"] or "公开职位 feed 条目，打开原文查看。",
                "platform": feed["name"], "category": category,
                "color": COLORS[category], "mark": "", "mode": "online",
                "budget": "unknown", "difficulty": "未知", "regions": ["global"],
                "locationText": "以原始职位为准", "skills": [],
                "revenue": "按劳动 / 服务合同结算",
                "settlement": "具体支付周期、税务和用工关系以原始职位及正式合同为准。",
                "risk": "中等",
                "riskNote": "公开职位不代表已核实雇主或保证录用；核验主体及合同，拒绝入职付费。",
                "steps": ["阅读原始职位要求。", "核验招聘主体与合同。", "按来源网站申请。"],
                "source": {"name": feed["name"], "url": url},
                "featured": False,
                "publishedAt": timestamp(entry["published"]),
                "expiresAt": None, "employmentType": "未披露",
                "level": "未披露", "timezoneText": "时区条件请阅读原始职位",
            }))
        return out

    results, failures = collect_parallel(
        [(feed["name"], (lambda feed=feed: fetch_feed(feed))) for feed in feeds],
        deadline, max_workers=8)
    items = [item for batch in results.values() for item in batch]
    if not items:
        raise SourceError(f"职位 feed 本轮无有效条目，保留旧快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:5000],
            "complete": not failures, "totalAvailable": None,
            "failures": failures,
            "stats": {"feeds": len(feeds), "feedsOk": len(results),
                      "successRate": round(len(results) / max(1, len(feeds)), 3)}}


MORE_COLLECTORS = {
    "reddit-signals": collect_reddit,
    "indiehackers-signals": collect_indiehackers,
    "starterstory-signals": collect_starterstory,
    "ezindie-signals": collect_ezindie,
    "blog-feeds": collect_blog_feeds,
    "job-feeds": collect_job_feeds,
    "reddit-api-signals": collect_reddit_api,
    "youtube-api-signals": collect_youtube_api,
    "x-api-signals": collect_x_api,
}


def _key_source(source_id, name, url, scope, env_names, disabled_note):
    configured = all(os.environ.get(env) for env in env_names)
    return {"id": source_id, "name": name, "url": url, "docs": url,
            "intervalMs": 3600000, "kind": "signals", "scope": scope,
            "attribution": "保留作者与原文链接，收益宣称为作者自述未核验。",
            **({} if configured else {"disabled": disabled_note})}


MORE_SOURCES = [
    {"id": "reddit-signals", "name": "Reddit 搞钱版块",
     "url": "https://www.reddit.com/", "docs": "https://www.reddit.com/",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "公开 .rss：r/SideProject、r/Entrepreneur、r/passive_income、"
              "r/juststart 等 8 个版块周榜，搞钱过滤；被限流时降级保留旧快照",
     "attribution": "保留作者与 Reddit 原帖链接。"},
    {"id": "indiehackers-signals", "name": "Indie Hackers 社区",
     "url": "https://www.indiehackers.com/", "docs": "https://www.indiehackers.com/",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "公开 sitemap 最新社区帖子索引（官方 feed 被防护拦截时的合规替代）",
     "attribution": "保留原帖链接，标题由 slug 还原。"},
    {"id": "starterstory-signals", "name": "Starter Story 案例",
     "url": "https://www.starterstory.com/", "docs": "https://www.starterstory.com/",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "公开 sitemap 最新创始人案例索引，收入为创始人自述未审计",
     "attribution": "保留案例原页链接。"},
    {"id": "ezindie-signals", "name": "ezindie 独立开发变现周刊",
     "url": "https://www.ezindie.com/weekly", "docs": "https://www.ezindie.com/",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "公开周刊页最近 3 期条目：中文解读标题 + X 原帖链接",
     "attribution": "保留周刊条目链接与 X 原帖作者/链接。"},
    {"id": "blog-feeds", "name": "博客/周刊 RSS",
     "url": "https://www.ezindie.com/", "docs": "https://www.ezindie.com/",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "独立开发/搞钱/创业博客与周刊公开 RSS 注册表，轮换采集+搞钱过滤",
     "attribution": "保留作者与原文链接，内容为作者观点。"},
    {"id": "job-feeds", "name": "职位 RSS 扩容",
     "url": "https://vuejobs.com/", "docs": "https://vuejobs.com/",
     "intervalMs": 3600000, "kind": "jobs",
     "scope": "核验公开职位 RSS 全量：VueJobs/CryptoJobs/Dribbble/Jobspresso 等",
     "attribution": "保留来源名与原始职位链接。"},
    _key_source("reddit-api-signals", "Reddit 官方 API",
                "https://www.reddit.com/dev/api/",
                "官方 API（client_credentials）搞钱版块周榜，需 "
                "REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET",
                ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"],
                "未配置 REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET，官方 API 未启用"),
    _key_source("youtube-api-signals", "YouTube Data API",
                "https://developers.google.com/youtube/v3",
                "Data API search.list 搞钱关键词新视频，需 YOUTUBE_API_KEY",
                ["YOUTUBE_API_KEY"],
                "未配置 YOUTUBE_API_KEY，Data API 未启用（频道 RSS 照常）"),
    _key_source("x-api-signals", "X 官方 API",
                "https://developer.x.com/",
                "官方 API recent search 搞钱帖子（按量付费），需 X_BEARER_TOKEN",
                ["X_BEARER_TOKEN"],
                "未配置 X_BEARER_TOKEN，X 官方 API 未启用（精选人工核验照常）"),
]
