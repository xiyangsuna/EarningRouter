"""开源收集路线（A 档公开数据，零依赖标准库直连）。

- Hacker News Algolia API：Show HN / Ask HN / Who is hiring / 搞钱关键词搜索
- Product Hunt Atom feed：每日新品
- GitHub Search API：topic/创建时间/star 找新项目（可选 GITHUB_TOKEN）
- ATS 公开职位 API：Greenhouse / Lever / Ashby 精选远程友好公司 slug 注册表
- RSSHub feed 消费器：RSSHUB_BASE_URL 配置后解析精选路由 feed，未配置跳过

合规：只读公开 API/feed，不绕登录/验证码/限流；失败保留旧快照。
搞钱关键词矩阵（money.py）应用于全部新来源，命中随条目标注。
"""
from __future__ import annotations

import json
import os
import time
import re
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .connectors import COLORS, _category_for, regions_for
from .enrich import enrich_item
from .http_client import (SourceError, cached_request, call_fetcher,
                          collect_parallel, request, safe_url,
                          scrub_surrogates)
from .progress import log
from .rotation import rotate_slice
from .money import is_money_post, money_keywords
from .signals import signal_item
from .textutil import plain_text, timestamp

DATA_DIR = Path(__file__).parent / "data"


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _json(text: str):
    try:
        return scrub_surrogates(json.loads(text))
    except (ValueError, TypeError):
        raise SourceError("来源没有返回有效 JSON；未覆盖已有快照。")


# ---------------------------------------------------------------- Hacker News
HN_QUERIES = [
    # (query, tags, topic, cap, require_money) v0.12 量级：多查询+每查100
    ("", "show_hn", "副业", 100, False),
    ("", "ask_hn", "副业", 100, True),
    ("side hustle", "story", "副业", 100, True),
    ("make money online", "story", "副业", 100, True),
    ("indie hacker revenue", "story", "副业", 100, True),
    ("freelance", "ask_hn", "自由职业", 100, True),
    ("passive income", "story", "副业", 100, True),
    ("MRR", "story", "副业", 100, True),
    ("bootstrapped", "story", "副业", 100, True),
    ("first customers", "story", "副业", 100, True),
    ("remote job", "story", "远程工作", 100, True),
    ("saas revenue", "story", "副业", 100, True),
    ("build in public", "story", "副业", 100, True),
    ("solopreneur", "story", "副业", 100, True),
    ("digital product", "story", "副业", 100, True),
    ("etsy", "story", "副业", 100, True),
    ("shopify store", "story", "副业", 100, True),
    ("newsletter revenue", "story", "副业", 100, True),
    ("consulting income", "ask_hn", "自由职业", 100, True),
    ("quit my job", "ask_hn", "副业", 100, True),
]


def parse_hn_hits(data, topic: str, require_money: bool = False) -> list:
    items = []
    for hit in (data or {}).get("hits") or []:
        if not isinstance(hit, dict):
            continue
        title = plain_text(hit.get("title") or hit.get("story_title"), 240)
        author = plain_text(hit.get("author"), 80)
        object_id = str(hit.get("objectID") or "")
        if not title or not object_id:
            continue
        text = plain_text(hit.get("story_text") or hit.get("comment_text"), 1500)
        points = hit.get("points")
        comments = hit.get("num_comments")
        meta = []
        if isinstance(points, (int, float)):
            meta.append(f"HN {int(points)} 分")
        if isinstance(comments, (int, float)):
            meta.append(f"{int(comments)} 条评论")
        description = text or "（HN 原帖未提供正文摘要，打开原帖查看讨论）"
        if meta:
            description = f"{' · '.join(meta)}。{description}"
        if require_money and not is_money_post(f"{title} {text}"):
            continue
        url = safe_url(hit.get("url")) or f"https://news.ycombinator.com/item?id={object_id}"
        items.append(signal_item(
            "hn-signals", object_id, title, author or "Hacker News",
            description, "Hacker News", topic, url,
            timestamp(hit.get("created_at"))))
    return items


def _remaining(deadline: float) -> float:
    return deadline - time.monotonic()


def collect_hn(source: dict, fetcher=request, budget_seconds: float = 90.0,
               light: bool = False) -> dict:
    """HN 采集。light=True 为热点轮次轻量模式：只取最新页（Show HN 2 页
    + 搞钱查询各 1 页），跳过月切片与 Who is hiring，硬截止内返回
    已得条目（旧版尾部段落超预算导致整源被外层丢弃，discovered 卡点之一）。
    全量模式保持深分页+月切片，但每段都受剩余预算约束：剩余 <8s 时
    跳过尾部段落并记 failures，不再超预算返回。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    items, failures = [], []
    requests_made = 0
    queries = HN_QUERIES[:8] if light else HN_QUERIES
    max_pages = 2 if light else 8

    def fetch_query(query, tags, topic, cap, require_money):
        """单查询分页抓取；返回 (hits, 请求数)。轻量模式不重试、
        单请求超时压到 8s，保证硬截止内返回已得条目。"""
        hits_all, made = [], 0
        for page in range(max_pages):
            if _remaining(deadline) < 2.0:
                break
            params = {"tags": tags, "hitsPerPage": str(cap), "page": str(page)}
            if query:
                params["query"] = query
            endpoint = "search_by_date" if tags == "show_hn" else "search"
            url = f"https://hn.algolia.com/api/v1/{endpoint}?" + urllib.parse.urlencode(params)
            result = call_fetcher(
                fetcher, url, allowed_hosts=["hn.algolia.com"],
                timeout=min(8.0 if light else 12.0, _remaining(deadline)),
                retries=0 if light else 1)
            made += 1
            hits = parse_hn_hits(_json(result.text), topic, require_money)
            hits_all.extend(hits)
            if len(hits) < 10:
                break
        return hits_all, made

    if light:
        # 轻量模式并行跑查询：慢网络下串行 16 请求必然超 30s 预算，
        # 并行 + 硬截止保证部分结果可用（discovered 卡点修复）。
        jobs = [(f"HN {tags}/{query or 'latest'}",
                 (lambda q=query, t=tags, tp=topic, c=cap, rm=require_money:
                  fetch_query(q, t, tp, c, rm)))
                for query, tags, topic, cap, require_money in queries]
        results, par_failures = collect_parallel(jobs, deadline,
                                                 max_workers=3)
        failures.extend(par_failures)
        for hits, made in results.values():
            items.extend(hits)
            requests_made += made
    else:
        # 全量模式同样并行查询（v0.17：串行 12 查询×8 页是 HN 慢的
        # 主因；Algolia 公开 API 允许适度并发，3 并发+硬截止）。
        jobs = [(f"HN {tags}/{query or 'latest'}",
                 (lambda q=query, t=tags, tp=topic, c=cap, rm=require_money:
                  fetch_query(q, t, tp, c, rm)))
                for query, tags, topic, cap, require_money in queries]
        results, par_failures = collect_parallel(jobs, deadline,
                                                 max_workers=3)
        failures.extend(par_failures)
        for hits, made in results.values():
            items.extend(hits)
            requests_made += made
    if not light and _remaining(deadline) >= 8.0:
        # v0.15 Show HN 月切片深挖：单查询硬顶1000，numericFilters按月切片
        # v0.17：24 个月切片并行（串行约 200s+，并行约 1/4）。
        now_s = int(time.time())

        def fetch_slice(m):
            hi = now_s - m * 30 * 86400
            lo = hi - 30 * 86400
            params = {"tags": "show_hn", "hitsPerPage": "1000",
                      "numericFilters": f"created_at_i>{lo},created_at_i<={hi}"}
            url = "https://hn.algolia.com/api/v1/search_by_date?" + urllib.parse.urlencode(params)
            result = call_fetcher(fetcher, url, allowed_hosts=["hn.algolia.com"],
                                  timeout=min(15.0, _remaining(deadline)),
                                  retries=1)
            return parse_hn_hits(_json(result.text), "副业", False)

        results, slice_failures = collect_parallel(
            [(f"HN ShowHN月切片 m{m}", (lambda m=m: fetch_slice(m)))
             for m in range(24)], deadline, max_workers=4)
        failures.extend(slice_failures)
        for hits in results.values():
            items.extend(hits)
            requests_made += 1
    elif not light:
        failures.append("HN ShowHN月切片跳过：剩余预算不足")
    # Who is hiring 最新月帖的评论（远程岗位线索）；轻量模式跳过
    if not light and _remaining(deadline) >= 8.0:
        try:
            url = ("https://hn.algolia.com/api/v1/search?"
                   + urllib.parse.urlencode({"query": "Ask HN: Who is hiring?",
                                             "tags": "story", "hitsPerPage": "3"}))
            stories = (_json(call_fetcher(fetcher, url, allowed_hosts=["hn.algolia.com"],
                                          timeout=min(12.0, _remaining(deadline)),
                                          retries=1).text)
                       .get("hits") or [])
            requests_made += 1
            story = next((s for s in stories
                          if "who is hiring" in (s.get("title") or "").lower()), None)
            if story and _remaining(deadline) >= 3.0:
                curl = ("https://hn.algolia.com/api/v1/search_by_date?"
                        + urllib.parse.urlencode(
                            {"tags": f"comment,story_{story['objectID']}",
                             "hitsPerPage": "200"}))
                comments = _json(call_fetcher(fetcher, curl, allowed_hosts=["hn.algolia.com"],
                                              timeout=min(12.0, _remaining(deadline)),
                                              retries=1).text)
                requests_made += 1
                for hit in comments.get("hits") or []:
                    text = plain_text(hit.get("comment_text"), 1500)
                    if not text or not re.search(r"remote|远程", text, re.I):
                        continue
                    title = plain_text(text.split("\n")[0], 120)
                    items.append(signal_item(
                        "hn-signals", str(hit.get("objectID")), title,
                        plain_text(hit.get("author"), 80) or "Hacker News",
                        text, "Hacker News", "远程工作",
                        f"https://news.ycombinator.com/item?id={hit.get('objectID')}",
                        timestamp(hit.get("created_at"))))
        except Exception as error:
            failures.append(f"HN Who is hiring：{error}")
    if not items:
        raise SourceError(f"HN 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:35000], "complete": not failures,
            "totalAvailable": None, "failures": failures,
            "stats": {"requests": requests_made, "rawCount": len(items),
                      "light": light}}


# ---------------------------------------------------------------- Product Hunt
def parse_producthunt_atom(text: str, source_id: str = "producthunt-signals") -> list:
    items = []
    try:
        root = ET.fromstring(str(text or ""))
    except ET.ParseError:
        return items
    for entry in root.iter():
        if _local(entry.tag) != "entry":
            continue
        fields, link = {}, ""
        for child in entry:
            name = _local(child.tag)
            if name == "link" and child.get("rel") in (None, "alternate"):
                link = child.get("href") or link
            elif name == "author":
                for sub in child:
                    fields.setdefault("author", sub.text or "")
            else:
                fields.setdefault(name, child.text or "")
        title = plain_text(fields.get("title"), 240)
        url = safe_url(link, ["www.producthunt.com", "producthunt.com"])
        if not title or not url:
            continue
        summary = plain_text(fields.get("content") or fields.get("summary"), 1500)
        summary = re.sub(r"(\s*(Discussion|Link)\s*\|?)+\s*$", "", summary)
        summary = re.sub(r"\s+", " ", summary).strip()
        items.append(signal_item(
            source_id, fields.get("id") or url, title,
            plain_text(fields.get("author"), 80) or "Product Hunt",
            summary or "Product Hunt 每日新品，打开原页看产品与讨论。",
            "Product Hunt", "副业", url,
            timestamp((fields.get("published") or fields.get("updated") or "").strip())))
    return items


def collect_producthunt(source: dict, fetcher=request, cache=None,
                        budget_seconds: float = 20.0) -> dict:
    """Product Hunt Atom（带 ETag 条件请求：未变时 304 沿用缓存正文）。"""
    result, not_modified = cached_request(
        "https://www.producthunt.com/feed", cache, fetcher=fetcher,
        allowed_hosts=["www.producthunt.com", "producthunt.com"],
        timeout=min(18.0, max(2.0, budget_seconds)), retries=1)
    items = parse_producthunt_atom(result.text)
    if not items:
        raise SourceError("Product Hunt feed 没有有效条目；未覆盖已有快照。")
    return {"items": items[:200], "complete": True, "totalAvailable": None,
            "stats": {"notModified": not_modified}}


# ---------------------------------------------------------------- GitHub
def _github_queries(now: datetime) -> list:
    since = (now - timedelta(days=120)).date().isoformat()
    return [
        (f"topic:saas created:>{since} stars:>20", "副业"),
        (f"topic:indie-hacker created:>{since} stars:>5", "副业"),
        (f"topic:build-in-public created:>{since} stars:>5", "副业"),
        (f"topic:ai-tools created:>{since} stars:>50", "AI变现"),
        ('"make money" in:name,description stars:>50', "副业"),
        (f"topic:side-project created:>{since} stars:>20", "副业"),
        (f"topic:micro-saas created:>{since} stars:>5", "副业"),
        (f"topic:passive-income stars:>20", "副业"),
        (f"topic:ecommerce created:>{since} stars:>20", "跨境电商"),
        (f"topic:ai-agent created:>{since} stars:>50", "AI变现"),
        ('"side hustle" in:name,description stars:>20', "副业"),
        (f"topic:remote-work created:>{since} stars:>10", "远程工作"),
        ('"print on demand" in:name,description stars:>20', "跨境电商"),
        (f"topic:shopify-app created:>{since} stars:>5", "跨境电商"),
        ('"gumroad" in:name,description stars:>20', "数字产品"),
        (f"topic:chrome-extension created:>{since} stars:>50", "AI变现"),
        ('"build in public" in:description stars:>20', "副业"),
        (f"topic:newsletter created:>{since} stars:>20", "内容创作"),
    ]


def parse_github_repos(data, topic: str, source_id: str = "github-signals") -> list:
    items = []
    for repo in (data or {}).get("items") or []:
        if not isinstance(repo, dict):
            continue
        full_name = plain_text(repo.get("full_name"), 140)
        url = safe_url(repo.get("html_url"), ["github.com"])
        if not full_name or not url:
            continue
        description = plain_text(repo.get("description"), 1200)
        # 刷星垃圾仓库过滤：无描述、币圈引流、批量同前缀
        if len(description) < 15:
            continue
        if re.search(r"coregold|usdt|casino|gambling|airdrop|free crypto|"
                     r"vcc|gift card generator|vpn|梯子|翻墙|科学上网",
                     f"{full_name} {description}", re.I):
            continue
        stars = repo.get("stargazers_count")
        language = plain_text(repo.get("language"), 40)
        topics = [t for t in (repo.get("topics") or []) if isinstance(t, str)][:6]
        meta = []
        if isinstance(stars, (int, float)):
            meta.append(f"★ {int(stars)}")
        if language:
            meta.append(language)
        if topics:
            meta.append("topics: " + ", ".join(topics))
        body = " · ".join(meta)
        if description:
            body = f"{body}。{description}" if body else description
        items.append(signal_item(
            source_id, str(repo.get("id") or full_name),
            f"{full_name}：{description[:80]}" if description else full_name,
            plain_text((repo.get("owner") or {}).get("login"), 80) or "GitHub",
            body or "GitHub 新项目，打开仓库看 README 与变现方式。",
            "GitHub", topic, url, timestamp(repo.get("created_at"))))
    return items


def collect_github(source: dict, fetcher=request, budget_seconds: float = 90.0,
                   light: bool = False) -> dict:
    """GitHub Search 采集：全量模式每查询翻 2 页（per_page=100），
    轻量模式（热点轮次）前 6 查询各 1 页。硬截止内返回已得条目；
    Search API 未认证限流 10 次/分，请求间隔 0.4s 尊重限流。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    headers = {"Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    items, failures = [], []
    requests_made = 0
    queries = _github_queries(datetime.now(timezone.utc))
    if light:
        queries = queries[:6]
    pages = 1 if light else 2

    def fetch_query(query, topic):
        got, made = [], 0
        for page in range(1, pages + 1):
            if _remaining(deadline) < 2.0:
                break
            url = ("https://api.github.com/search/repositories?"
                   + urllib.parse.urlencode({"q": query, "sort": "stars",
                                             "order": "desc", "per_page": "100",
                                             "page": str(page)}))
            result = call_fetcher(
                fetcher, url, headers=headers,
                allowed_hosts=["api.github.com"],
                timeout=min(9.0 if light else 12.0, _remaining(deadline)),
                retries=0 if light else 1)
            made += 1
            parsed = parse_github_repos(_json(result.text), topic)
            got.extend(parsed)
            if len(parsed) < 20:
                break
        return got, made

    if light:
        # 轻量模式并行（3 并发）：慢网络串行必超 30s；限流 403 记
        # failures 并保留已得部分，不整源丢弃。
        jobs = [(f"GitHub {query}",
                 (lambda q=query, t=topic: fetch_query(q, t)))
                for query, topic in queries]
        results, par_failures = collect_parallel(jobs, deadline,
                                                 max_workers=3)
        failures.extend(par_failures)
        for got, made in results.values():
            items.extend(got)
            requests_made += made
    else:
        for query, topic in queries:
            if _remaining(deadline) < 2.0:
                failures.append("GitHub 采集超时，其余查询跳过")
                break
            try:
                if requests_made:
                    time.sleep(0.4)
                got, made = fetch_query(query, topic)
                items.extend(got)
                requests_made += made
            except Exception as error:
                failures.append(f"GitHub {query}：{error}")
    if not items:
        raise SourceError(f"GitHub 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:2000], "complete": not failures,
            "totalAvailable": None, "failures": failures,
            "stats": {"requests": requests_made, "rawCount": len(items),
                      "light": light}}


# ---------------------------------------------------------------- GitHub Trending
# 借用方法：imsyy/DailyHotApi（MIT）与 ourongxing/newsnow（MIT）的
# github trending 路由——解析 github.com/trending 公开页的仓库行
# （仓库名/描述/语言/总星/当日星），薄适配为信号条目。见
# data/source-decisions.md。只读公开页，不绕登录。
_TRENDING_ROW_RE = re.compile(r'<article class="Box-row">(.*?)</article>', re.S)
_TRENDING_REPO_RE = re.compile(r'href="/([\w.-]+/[\w.-]+)"[^>]*>\s*(?:<[^>]+>\s*)*([\w.-]+)\s*/\s*(?:<[^>]+>\s*)*([\w.-]+)', re.S)


def parse_github_trending(html: str, since: str = "daily") -> list:
    items = []
    for block in _TRENDING_ROW_RE.findall(str(html or "")):
        repo_match = re.search(r'href="/([\w.-]+/[\w.-]+)"', block)
        if not repo_match:
            continue
        full_name = repo_match.group(1)
        if full_name.count("/") != 1 or full_name.startswith("trending"):
            continue
        desc_match = re.search(r'<p[^>]*class="[^"]*col-9[^"]*"[^>]*>(.*?)</p>',
                               block, re.S)
        description = plain_text(re.sub(r"<[^>]+>", " ", desc_match.group(1))
                                 if desc_match else "", 600)
        lang_match = re.search(r'itemprop="programmingLanguage"[^>]*>([^<]+)<', block)
        language = plain_text(lang_match.group(1), 40) if lang_match else ""
        stars_match = re.search(r'/stargazers"[^>]*>\s*(?:<[^>]+>\s*)*([\d,]+)', block)
        today_match = re.search(r'([\d,]+)\s+stars?\s+(?:today|this week|this month)', block)
        meta = []
        if stars_match:
            meta.append(f"★ {stars_match.group(1)}")
        if today_match:
            meta.append(f"近期 +{today_match.group(1)} 星")
        if language:
            meta.append(language)
        body = " · ".join(meta)
        if description:
            body = f"{body}。{description}" if body else description
        items.append(signal_item(
            "github-trending-signals", full_name,
            f"{full_name}：{description[:80]}" if description else full_name,
            full_name.split("/")[0],
            body or "GitHub Trending 热门仓库，打开仓库看 README 与变现方式。",
            "GitHub", "副业", f"https://github.com/{full_name}", None))
    return items


def collect_github_trending(source: dict, fetcher=request,
                            budget_seconds: float = 60.0,
                            cache=None) -> dict:
    """GitHub Trending 日榜+周榜（公开页解析，借 DailyHotApi/newsnow 方法）。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    items, failures = [], []

    def fetch_since(since):
        result, _nm = cached_request(
            f"https://github.com/trending?since={since}", cache,
            fetcher=fetcher, allowed_hosts=["github.com"],
            timeout=min(15.0, max(2.0, _remaining(deadline))), retries=1)
        parsed = parse_github_trending(result.text, since)
        if not parsed:
            raise SourceError(f"GitHub Trending {since} 无有效条目")
        return parsed

    results, par_failures = collect_parallel(
        [(f"GitHub Trending {since}", (lambda s=since: fetch_since(s)))
         for since in ("daily", "weekly")], deadline, max_workers=2)
    failures.extend(par_failures)
    for parsed in results.values():
        items.extend(parsed)
    if not items:
        raise SourceError(f"GitHub Trending 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:100], "complete": not failures,
            "totalAvailable": None, "failures": failures,
            "stats": {"rawCount": len(items)}}


# ---------------------------------------------------------------- DEV Community
# 借用方法：Forem 官方公开 API（dev.to/api/articles，免登录只读；
# Forem 本体 AGPL-3.0，本站只调用其公开 API 不借代码）。按搞钱相关
# tag 拉取，条目带反应数/评论数作热度标注。见 data/source-decisions.md。
DEVTO_TAGS = [
    ("saas", "副业"), ("buildinpublic", "副业"), ("indiehackers", "副业"),
    ("monetization", "副业"), ("showdev", "副业"), ("freelance", "自由职业"),
    ("entrepreneur", "副业"), ("passiveincome", "副业"), ("startups", "副业"),
]


def parse_devto_articles(data, topic: str) -> list:
    items = []
    for raw in data if isinstance(data, list) else []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 240)
        url = safe_url(raw.get("url"), ["dev.to"])
        if not title or not url:
            continue
        user = raw.get("user") or {}
        author = plain_text(user.get("name") or user.get("username"), 80) or "DEV Community"
        tags = [t for t in (raw.get("tag_list") or []) if isinstance(t, str)][:6]
        meta = []
        reactions = raw.get("positive_reactions_count")
        comments = raw.get("comments_count")
        if isinstance(reactions, (int, float)) and reactions > 0:
            meta.append(f"{int(reactions)} 赞")
        if isinstance(comments, (int, float)) and comments > 0:
            meta.append(f"{int(comments)} 评论")
        if tags:
            meta.append("tags: " + ", ".join(tags))
        description = plain_text(raw.get("description"), 1200)
        body = " · ".join(meta)
        if description:
            body = f"{body}。{description}" if body else description
        items.append(signal_item(
            "devto-signals", str(raw.get("id") or url), title, author,
            body or "DEV Community 文章，打开原文查看。",
            "DEV Community", topic, url,
            timestamp(raw.get("published_at") or raw.get("published_timestamp"))))
    return items


def collect_devto(source: dict, fetcher=request, budget_seconds: float = 60.0,
                  cache=None) -> dict:
    """DEV Community 公开 API：搞钱 tag 各取最新 100 条（热门 tag 翻 2 页）。"""
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    jobs = []
    for tag, topic in DEVTO_TAGS:
        pages = 2 if tag in ("saas", "buildinpublic", "indiehackers") else 1
        for page in range(1, pages + 1):
            jobs.append((tag, topic, page))

    def fetch(job):
        tag, topic, page = job
        url = ("https://dev.to/api/articles?"
               + urllib.parse.urlencode({"tag": tag, "per_page": "100",
                                         "page": str(page)}))
        result, _nm = cached_request(
            url, cache, fetcher=fetcher, allowed_hosts=["dev.to"],
            timeout=min(12.0, max(2.0, _remaining(deadline))), retries=1)
        return parse_devto_articles(_json(result.text), topic)

    results, failures = collect_parallel(
        [(f"DEV {tag} p{page}", (lambda job=job: fetch(job)))
         for job in jobs], deadline, max_workers=3)
    items = [item for batch in results.values() for item in batch]
    if not items:
        raise SourceError(f"DEV Community 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:1500], "complete": not failures,
            "totalAvailable": None, "failures": failures,
            "stats": {"rawCount": len(items),
                      "successRate": round(len(results) / max(1, len(jobs)), 3)}}


# ---------------------------------------------------------------- ATS 职位
def load_ats_companies() -> list:
    path = DATA_DIR / "ats_companies.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text("utf-8"))
    except (ValueError, OSError):
        return []
    return [c for c in data.get("companies") or []
            if isinstance(c, dict) and c.get("company") and c.get("slug")
            and c.get("ats") in ("greenhouse", "lever", "ashby",
                                 "workable", "smartrecruiters", "bamboohr")]


def _ats_job(company: str, ats: str, title, location, url, original_id,
             published_at, employment_type, department, description) -> dict | None:
    title = plain_text(title, 240)
    location = plain_text(location, 300)
    if not title or not url or not original_id:
        return None
    if re.search(r"(casino|gambling|pyramid scheme)", f"{title} {company}", re.I):
        return None
    worldwide = bool(re.search(r"worldwide|anywhere|global|remote.*world", location, re.I))
    category = _category_for(f"{title} {department or ''}")
    return enrich_item({
        "id": f"ats-{hashlib_id(f'{ats}:{company}:{original_id}')}",
        "sourceId": "ats-jobs", "originalId": str(original_id), "kind": "job",
        "title": title, "subtitle": company, "company": company,
        "description": plain_text(description) or (
            f"{company} 官方招聘职位：{title}"
            f"{'（' + plain_text(department, 80) + '）' if department else ''}"
            f"，地点 {location or '来源未披露'}。"
            "完整职位描述、资格要求与申请入口见官方招聘链接。"),
        "platform": f"{company} · {ats.title()}",
        "category": category, "color": COLORS[category], "mark": "", "mode": "online",
        "budget": "unknown", "difficulty": "未知",
        "regions": regions_for(location, worldwide),
        "locationText": location or "来源未披露",
        "skills": [plain_text(department, 80)] if department else [],
        "revenue": "按劳动 / 服务合同结算",
        "settlement": "具体支付周期、税务和用工关系以原始职位及正式合同为准。",
        "risk": "中等",
        "riskNote": "公司官网 ATS 公开职位不代表保证录用；核验劳动资格与合同，拒绝入职付费。",
        "steps": ["阅读原始职位的工作范围与所在地要求。",
                  "核验招聘主体、用工关系、报酬与支付周期。",
                  "准备真实简历与对应作品，按来源网站申请。",
                  "确认正式合同后再提交敏感资料，不支付入职押金。"],
        "source": {"name": f"{company} 官方招聘（{ats.title()}）", "url": url},
        "featured": False, "publishedAt": published_at, "expiresAt": None,
        "employmentType": plain_text(employment_type, 100) or "未披露",
        "level": "未披露",
        "salary": {"min": None, "max": None, "currency": "", "period": ""},
        "timezoneText": "时区条件请阅读原始职位",
        "moneyKeywords": money_keywords(title),
    })


def hashlib_id(value: str) -> str:
    import hashlib
    return hashlib.sha256(value.encode()).hexdigest()[:20]


def parse_ats_jobs(company: dict, data) -> list:
    """解析单个 ATS 公司响应，远程优先排序（调用方截断）。"""
    ats, name = company["ats"], company["company"]
    jobs = []
    if ats == "greenhouse":
        for raw in (data or {}).get("jobs") or []:
            if not isinstance(raw, dict):
                continue
            loc = (raw.get("location") or {}).get("name") or ""
            depts = raw.get("departments") or []
            jobs.append(_ats_job(
                name, ats, raw.get("title"), loc,
                safe_url(raw.get("absolute_url")),
                raw.get("id"), timestamp(raw.get("updated_at")), "",
                (depts[0] or {}).get("name") if depts else "",
                raw.get("content") or ""))
    elif ats == "lever":
        for raw in data if isinstance(data, list) else []:
            if not isinstance(raw, dict):
                continue
            cats = raw.get("categories") or {}
            jobs.append(_ats_job(
                name, ats, raw.get("text"),
                cats.get("location") or raw.get("workplaceType") or "",
                safe_url(raw.get("hostedUrl")),
                raw.get("id"), timestamp(raw.get("createdAt")),
                cats.get("commitment") or "", cats.get("department") or "",
                raw.get("descriptionPlain") or raw.get("description") or ""))
    elif ats == "ashby":
        for raw in (data or {}).get("jobs") or []:
            if not isinstance(raw, dict) or raw.get("isListed") is False:
                continue
            loc = raw.get("location") or ""
            if raw.get("isRemote") and "remote" not in loc.lower():
                loc = f"Remote · {loc}" if loc else "Remote"
            jobs.append(_ats_job(
                name, ats, raw.get("title"), loc,
                safe_url(raw.get("jobUrl") or raw.get("applyUrl")),
                raw.get("id"), timestamp(raw.get("publishedAt")),
                raw.get("employmentType") or "", raw.get("department") or "",
                raw.get("descriptionPlain") or raw.get("descriptionHtml") or ""))
    elif ats == "workable":
        for raw in (data or {}).get("jobs") or []:
            if not isinstance(raw, dict):
                continue
            location = ", ".join(part for part in (
                plain_text(raw.get("city"), 60),
                plain_text(raw.get("state"), 60),
                plain_text(raw.get("country"), 60),
            ) if part)
            if raw.get("telecommuting"):
                location = f"Remote · {location}" if location else "Remote"
            jobs.append(_ats_job(
                name, ats, raw.get("title"), location,
                safe_url(raw.get("url") or raw.get("application_url")),
                raw.get("shortcode") or raw.get("id"),
                timestamp(raw.get("published_on") or raw.get("created_at")),
                raw.get("employment_type") or "", raw.get("department") or "",
                raw.get("description") or ""))
    elif ats == "smartrecruiters":
        for raw in (data or {}).get("content") or []:
            if not isinstance(raw, dict):
                continue
            loc = raw.get("location") or {}
            location = ", ".join(part for part in (
                plain_text(loc.get("city"), 60), plain_text(loc.get("country"), 60),
            ) if part)
            if loc.get("remote"):
                location = f"Remote · {location}" if location else "Remote"
            dept = (raw.get("department") or {}).get("label") or ""
            emp = (raw.get("typeOfEmployment") or {}).get("label") or ""
            jobs.append(_ats_job(
                name, ats, raw.get("name"), location,
                safe_url(f"https://jobs.smartrecruiters.com/{company['slug']}/{raw.get('id')}"),
                raw.get("id"), timestamp(raw.get("releasedDate")),
                emp, dept or ((raw.get("function") or {}).get("label") or ""), ""))
    elif ats == "bamboohr":
        for raw in (data or {}).get("result") or []:
            if not isinstance(raw, dict):
                continue
            loc = raw.get("location") or {}
            location = ", ".join(part for part in (
                plain_text(loc.get("city"), 60) if isinstance(loc, dict) else "",
                plain_text(loc.get("state"), 60) if isinstance(loc, dict) else "",
                plain_text(loc.get("country"), 60) if isinstance(loc, dict) else "",
            ) if part)
            if raw.get("isRemote"):
                location = f"Remote · {location}" if location else "Remote"
            jobs.append(_ats_job(
                name, ats, raw.get("jobOpeningName"), location,
                safe_url(f"https://{company['slug']}.bamboohr.com/careers/{raw.get('id')}"),
                raw.get("id"), timestamp(raw.get("datePosted")),
                raw.get("employmentStatusLabel") or "",
                raw.get("departmentLabel") or "", ""))
    jobs = [job for job in jobs if job]
    jobs.sort(key=lambda job: (
        0 if re.search(r"remote|worldwide|anywhere|global",
                       job.get("locationText") or "", re.I) else 1,
        str(job.get("publishedAt") or "")), reverse=False)
    # 远程优先组内按时间倒序
    remote = sorted([j for j in jobs if re.search(
        r"remote|worldwide|anywhere|global", j.get("locationText") or "", re.I)],
        key=lambda j: str(j.get("publishedAt") or ""), reverse=True)
    onsite = [j for j in jobs if j not in remote]
    return remote + onsite


_ATS_ENDPOINTS = {
    "greenhouse": ("https://boards-api.greenhouse.io/v1/boards/{slug}/jobs",
                   ["boards-api.greenhouse.io"]),
    "lever": ("https://api.lever.co/v0/postings/{slug}?mode=json", ["api.lever.co"]),
    "ashby": ("https://api.ashbyhq.com/posting-api/job-board/{slug}",
              ["api.ashbyhq.com"]),
    "workable": ("https://apply.workable.com/api/v1/widget/accounts/{slug}?details=false",
                 ["apply.workable.com"]),
    "smartrecruiters": ("https://api.smartrecruiters.com/v1/companies/{slug}/postings",
                        ["api.smartrecruiters.com"]),
    "bamboohr": ("https://{slug}.bamboohr.com/careers/list", None),  # host 逐公司
}
ATS_PER_COMPANY_CAP = 900  # v0.12 远程优先+全部岗位分层
ATS_TOTAL_CAP = 200000  # v0.17 扩容：注册表扩至数千家后的容量上限
SR_PAGE_SIZE = 100
SR_MAX_PAGES = 10  # SmartRecruiters 分页上限（单家最多 1000 岗）


def _ats_fetch_company(company, fetcher, deadline):
    """单家公司采集：返回 (jobs, requests)。SmartRecruiters 分页拉取。"""
    ats = company["ats"]
    slug = urllib.parse.quote(company["slug"])
    requests_made = 0
    if ats == "smartrecruiters":
        jobs, offset = [], 0
        for _page in range(SR_MAX_PAGES):
            if _remaining(deadline) < 2.0:
                break
            url = (f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?"
                   + urllib.parse.urlencode({"limit": str(SR_PAGE_SIZE),
                                             "offset": str(offset)}))
            result = call_fetcher(fetcher, url,
                                  allowed_hosts=["api.smartrecruiters.com"],
                                  max_bytes=24_000_000,
                                  timeout=min(20.0, _remaining(deadline)),
                                  retries=1)
            requests_made += 1
            data = _json(result.text)
            batch = parse_ats_jobs(company, data)
            jobs.extend(batch)
            total = data.get("totalFound") or 0
            offset += SR_PAGE_SIZE
            if offset >= total or not batch:
                break
        return jobs, requests_made
    template, hosts = _ATS_ENDPOINTS[ats]
    url = template.format(slug=slug)
    if ats == "bamboohr":
        hosts = [f"{company['slug']}.bamboohr.com"]
    try:
        result = call_fetcher(fetcher, url, allowed_hosts=hosts,
                              max_bytes=24_000_000,
                              timeout=min(20.0, max(2.0, _remaining(deadline))),
                              retries=1)
        requests_made += 1
        jobs = parse_ats_jobs(company, _json(result.text))
    except Exception:
        if ats != "lever":
            raise
        jobs = []
    if not jobs and ats == "lever" and _remaining(deadline) >= 2.0:
        # Lever EU 区域端点（13家公司只在EU有岗）
        eu_url = ("https://api.eu.lever.co/v0/postings/"
                  + slug + "?mode=json")
        result = call_fetcher(fetcher, eu_url, allowed_hosts=["api.eu.lever.co"],
                              max_bytes=24_000_000,
                              timeout=min(20.0, _remaining(deadline)), retries=1)
        requests_made += 1
        jobs = parse_ats_jobs(company, _json(result.text))
    return jobs, requests_made


def collect_ats(source: dict, fetcher=request, companies=None,
                budget_seconds: float = 240.0) -> dict:
    """ATS 全量采集（Greenhouse/Lever/Ashby/Workable/SmartRecruiters/BambooHR）。

    公司按「预期产量降序 + 小时槽轮换」排序：预算内先抓高产公司，
    尾部公司随槽位轮换覆盖；到期未完成的公司记 failures 且
    complete=False（store 合并旧快照，不丢数据）。逐公司失败计数
    进 stats（companiesOk/Empty/Failed/Timeout），不静默吞错。
    注册表 slug 来源与借用决策见 data/source-decisions.md。
    """
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    companies = companies if companies is not None else load_ats_companies()
    if not companies:
        raise SourceError("ATS 公司注册表为空，未启用采集。", "blocked")
    slot = int(time.time() // 3600)
    companies = sorted(
        companies,
        key=lambda c: (-(c.get("jobs") or 0),
                       hashlib_id(f"{slot}:{c['ats']}:{c['slug']}")))
    rotation = {"rotated": False, "total": len(companies),
                "selected": len(companies), "slot": slot, "slices": 1}

    def fetch_company(company):
        jobs, requests_made = _ats_fetch_company(company, fetcher, deadline)
        remote = [j for j in jobs if re.search(
            r"remote|worldwide|anywhere|global", j.get("locationText") or "", re.I)]
        remote_ids = {j["id"] for j in remote}
        for job in jobs:
            job["remoteTier"] = "remote" if job["id"] in remote_ids else "onsite"
        ordered_jobs = remote + [j for j in jobs if j["id"] not in remote_ids]
        return {"jobs": ordered_jobs[:ATS_PER_COMPANY_CAP],
                "requests": requests_made, "rawJobs": len(jobs)}

    results, failures = collect_parallel(
        [(f"{c['company']}（{c['ats']}）", (lambda c=c: fetch_company(c)))
         for c in companies], deadline, max_workers=24)
    items, companies_ok, companies_empty = [], 0, 0
    requests_made = 0
    for payload in results.values():
        requests_made += payload.get("requests") or 0
        if payload.get("rawJobs"):
            companies_ok += 1
        else:
            companies_empty += 1
        items.extend(payload.get("jobs") or [])
    companies_failed = len(companies) - len(results)
    log(f"ats-jobs 完成：{companies_ok} 家有岗 / {companies_empty} 家空岗 / "
        f"{companies_failed} 家失败，共 {len(items)} 条（{requests_made} 请求）")
    if not items:
        raise SourceError(f"ATS 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    # 少量公司失败仍视为完整一轮（旧条目下线，避免快照只增不减）；
    # 大面积失败才保留旧快照合并。
    complete = companies_failed <= max(2, len(companies) // 10)
    return {"items": list(deduped.values())[:ATS_TOTAL_CAP],
            "complete": complete, "rotation": rotation,
            "totalAvailable": None, "failures": failures,
            "stats": {"companiesTotal": len(companies),
                      "companiesOk": companies_ok,
                      "companiesEmpty": companies_empty,
                      "companiesFailed": companies_failed,
                      "requests": requests_made,
                      "successRate": round(len(results) / max(1, len(companies)), 3)}}


# ---------------------------------------------------------------- RSSHub
def load_rsshub_routes() -> list:
    path = DATA_DIR / "rsshub_routes.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text("utf-8"))
    except (ValueError, OSError):
        return []
    return [r for r in data.get("routes") or []
            if isinstance(r, dict) and r.get("path") and r.get("platform")]


def _feed_link(raw: str) -> str:
    """feed 条目链接归一：http 升级 https（下游 safe_url 再校验域名）。"""
    link = str(raw or "").strip()
    if link.startswith("http://"):
        link = "https://" + link[len("http://"):]
    return link if link.startswith("https://") else ""


def _parse_feed_entries_regex(text: str) -> list:
    """ET 解析失败时的容错回退（36氪 feed 含未闭合 CDATA 曾整源归零）。

    按 <item>/<entry> 切块正则提取字段；只取标题/链接/摘要/日期/作者，
    与 ET 路径同口径，下游 safe_url 校验不变。
    """
    entries = []

    def field(block, names):
        for name in names:
            match = re.search(
                rf"<{name}(?:\s[^>]*)?>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</{name}>",
                block, re.S | re.I)
            if match and match.group(1).strip():
                return match.group(1)
        return ""

    for block in re.findall(r"<(?:item|entry)\b[^>]*>(.*?)</(?:item|entry)>",
                            str(text or ""), re.S | re.I):
        title = plain_text(field(block, ["title"]), 240)
        link_match = re.search(r"<link[^>]*href=[\"']([^\"']+)[\"']", block, re.I)
        link = _feed_link(link_match.group(1) if link_match
                          else field(block, ["link"]))
        if not title or not link:
            continue
        entries.append({
            "title": title, "link": link,
            "summary": plain_text(field(
                block, ["description", "summary", "content"]), 1500),
            "published": field(block, ["pubDate", "published", "updated"]).strip(),
            "author": plain_text(field(block, ["author", "creator", "dc:creator"]), 80),
        })
    return entries


def parse_feed_entries(text: str) -> list:
    """通用 RSS/Atom 解析 -> [{title, link, summary, published, author}]。

    ET 解析失败（未闭合 CDATA/非法字符）回退正则容错解析，不整源归零。
    """
    entries = []
    try:
        root = ET.fromstring(str(text or ""))
    except ET.ParseError:
        return _parse_feed_entries_regex(text)
    for node in root.iter():
        if _local(node.tag) not in ("item", "entry"):
            continue
        fields, link = {}, ""
        for child in node:
            name = _local(child.tag)
            if name == "link":
                link = child.get("href") or (child.text or "").strip() or link
            elif name == "author":
                for sub in child:
                    fields.setdefault("author", sub.text or "")
                if child.text:
                    fields.setdefault("author", child.text)
            else:
                fields.setdefault(name, child.text or "")
        title = plain_text(fields.get("title"), 240)
        link = _feed_link(link)
        if not title or not link:
            continue
        entries.append({
            "title": title, "link": link,
            "summary": plain_text(fields.get("description")
                                  or fields.get("summary")
                                  or fields.get("content"), 1500),
            "published": (fields.get("pubDate") or fields.get("published")
                          or fields.get("updated") or "").strip(),
            "author": plain_text(fields.get("author") or fields.get("creator"), 80),
        })
    return entries


def collect_rsshub(source: dict, fetcher=request, base_url=None, routes=None,
                   budget_seconds: float = 180.0) -> dict:
    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    base = (base_url or os.environ.get("RSSHUB_BASE_URL") or "").rstrip("/")
    if not base:
        raise SourceError(
            "未配置 RSSHUB_BASE_URL（自托管 RSSHub 地址），跳过 RSSHub 采集，保留旧快照。",
            "blocked")
    routes = routes if routes is not None else load_rsshub_routes()
    host = urllib.parse.urlsplit(base).hostname
    # 本地自托管 sidecar（Actions Docker / 本机）走 http://localhost，
    # 这是运维者显式配置的本机服务，不走公网 SSRF 白名单；
    # 远程 RSSHUB_BASE_URL 仍走合规 https 客户端。
    if host in ("localhost", "127.0.0.1") and fetcher is request:
        import urllib.request as _urlreq

        class _Resp:
            pass

        def fetcher(url, timeout=12.0, **_kw):  # noqa: F811
            # RSSHub 路由生成可能很慢：socket 超时 + 读体总时限双重约束
            req = _urlreq.Request(url, headers={"User-Agent": "EarningRouter/1.0"})
            route_deadline = time.monotonic() + timeout
            with _urlreq.urlopen(req, timeout=timeout) as resp:
                chunks, total = [], 0
                while True:
                    left = route_deadline - time.monotonic()
                    if left <= 0:
                        raise TimeoutError("RSSHub 路由响应超时")
                    try:
                        resp.fp.raw._sock.settimeout(left)
                    except Exception:
                        pass
                    chunk = resp.read(min(65536, 8_000_000 - total))
                    if not chunk:
                        break
                    chunks.append(chunk)
                    total += len(chunk)
                    if total >= 8_000_000:
                        break
                out = _Resp()
                out.text = b"".join(chunks).decode("utf-8", "replace")
                out.status = resp.status
                return out
    runnable = [r for r in routes
                if not r.get("needsConfig") and "{" not in r["path"]]
    runnable, rotation = rotate_slice(runnable, 250, label="rsshub-signals")  # v0.15 并行全量
    items, failures = [], []
    def fetch_route(route):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError("RSSHub 超总预算，路由跳过")
        url = base + "/" + route["path"].lstrip("/")
        result = call_fetcher(fetcher, url, allowed_hosts=[host],
                              timeout=min(12.0, remaining), retries=1)
        out = []
        if True:
            for entry in parse_feed_entries(result.text)[:80]:
                text = f"{entry['title']} {entry['summary']}"
                if route.get("moneyOnly", True) and not is_money_post(text):
                    continue
                deal_item_ = signal_item(
                    "rsshub-signals", entry["link"], entry["title"],
                    entry["author"] or route.get("name") or route["platform"],
                    entry["summary"] or "RSSHub 路由聚合条目，打开原文查看。",
                    route["platform"], route.get("topic") or "副业",
                    entry["link"], timestamp(entry["published"]))
                if route.get("deal"):
                    from .deals_ai import _expiry
                    import re as _re
                    _pm = _re.search(r"(?:¥|￥)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*元",
                                     entry["title"])
                    _price = None
                    if _pm:
                        try:
                            _price = float((_pm.group(1) or _pm.group(2)).replace(",", ""))
                        except (ValueError, AttributeError):
                            _price = None
                    _cur = route.get("dealCurrency") or "CNY"
                    deal_item_.update({
                        "dealChannel": route.get("dealChannel") or route["platform"],
                        "dealCategory": route.get("dealCategory") or "好价线报",
                        "dealPrice": _price if _price is not None else route.get("dealPrice"),
                        "dealCurrency": _cur,
                        "dealPriceText": (f"¥{_price:g}" if _price is not None and _cur == "CNY"
                                          else route.get("dealPriceText") or ""),
                        "dealMall": route["platform"],
                        "expiresAt": _expiry(deal_item_.get("publishedAt"),
                                            route.get("dealTtlHours") or 72),
                        "dealExpiryEstimated": True,
                    })
                out.append(deal_item_)
        return out
    results, failures = collect_parallel(
        [(r.get("name") or r["path"], (lambda r=r: fetch_route(r)))
         for r in runnable], deadline, max_workers=12)
    items = [item for batch in results.values() for item in batch]
    if not items:
        raise SourceError(
            f"RSSHub 采集无有效条目，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:25000],
            "complete": not failures and not rotation["rotated"],
            "rotation": rotation,
            "totalAvailable": None, "failures": failures,
            "stats": {"routesTotal": len(runnable),
                      "routesOk": len(results),
                      "successRate": round(len(results) / max(1, len(runnable)), 3),
                      "rawCount": len(items)}}


from .deals_ai import DEALS_AI_COLLECTORS, DEALS_AI_SOURCES  # noqa: E402
from .more_sources import MORE_COLLECTORS, MORE_SOURCES  # noqa: E402


# ---------------------------------------------------------------- 国内源入全量构建
# v0.17：domestic_fast 的国内组此前只进 10 分钟热点轮次，不进全量
# 快照（国内信号无法沉淀为项目卡/归档）。此处以薄包装注册为全量
# 来源，复用 domestic_fast 的采集与标注（domestic=True 等），
# 懒导入避免循环依赖。
def _domestic_wrap(group_id, runner_name):
    def collect(source, fetcher=request, budget_seconds=120.0):
        from . import domestic_fast as df

        deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
        runner = getattr(df, runner_name)
        if runner_name == "collect_hotlists":
            items, failures = runner(fetcher, deadline)
        elif runner_name in ("_collect_v2ex", "_collect_juejin",
                             "_collect_bilibili", "_group_news"):
            items, failures = runner(fetcher, deadline)
        else:
            raise SourceError(f"未知国内组 {runner_name}")
        items = df._label_domestic(list(items or []), group_id)
        if not items:
            raise SourceError(
                f"国内源 {group_id} 本轮无有效条目，保留上次快照。"
                f"{'；'.join(str(f) for f in failures[:3])}")
        deduped = {item["id"]: item for item in items}
        ordered = sorted(deduped.values(),
                         key=lambda it: str(it.get("publishedAt") or ""),
                         reverse=True)
        return {"items": ordered[:6000], "complete": not failures,
                "totalAvailable": None, "failures": list(failures),
                "stats": {"rawCount": len(items)}}
    return collect


OPEN_COLLECTORS = {
    **MORE_COLLECTORS,
    **DEALS_AI_COLLECTORS,
    "hn-signals": collect_hn,
    "producthunt-signals": collect_producthunt,
    "github-signals": collect_github,
    "github-trending-signals": collect_github_trending,
    "devto-signals": collect_devto,
    "ats-jobs": collect_ats,
    "rsshub-signals": collect_rsshub,
    "domestic-news-signals": _domestic_wrap("domestic-news", "_group_news"),
    "v2ex-signals": _domestic_wrap("v2ex", "_collect_v2ex"),
    "juejin-signals": _domestic_wrap("juejin", "_collect_juejin"),
    "bilibili-signals": _domestic_wrap("bilibili", "_collect_bilibili"),
    "hotlist-signals": _domestic_wrap("hotlists", "collect_hotlists"),
}

# 源级间隔（v0.17 新鲜度 SLA）：职位源 ≤1 小时、快源信号 1 小时
# （10 分钟热点轮次另行刷新热点榜）；全量构建每小时强制到期，
# server 模式按 intervalMs 调度。
_HOUR = 3600000
OPEN_SOURCES = [
    *MORE_SOURCES,
    *DEALS_AI_SOURCES,
    {"id": "hn-signals", "name": "Hacker News 信号",
     "url": "https://hn.algolia.com/api", "docs": "https://hn.algolia.com/api",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "Algolia 公开 API：Show HN / Ask HN / Who is hiring / 搞钱关键词搜索",
     "attribution": "保留作者与 HN 原帖链接，内容为作者观点。"},
    {"id": "producthunt-signals", "name": "Product Hunt 新品",
     "url": "https://www.producthunt.com/feed", "docs": "https://www.producthunt.com/",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "官方 Atom feed 每日新品信号",
     "attribution": "保留产品名与 Product Hunt 原页链接。"},
    {"id": "github-signals", "name": "GitHub 新项目",
     "url": "https://api.github.com/search/repositories",
     "docs": "https://docs.github.com/rest/search",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "Search API 按 topic/创建时间/star 找新项目（可选 GITHUB_TOKEN 提额）",
     "attribution": "保留仓库全名与 GitHub 原链接。"},
    {"id": "github-trending-signals", "name": "GitHub Trending",
     "url": "https://github.com/trending", "docs": "https://github.com/trending",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "Trending 日榜/周榜公开页解析（借 DailyHotApi/newsnow 方法，MIT）",
     "attribution": "保留仓库全名与 GitHub 原链接；方法借自 imsyy/DailyHotApi（MIT）。"},
    {"id": "devto-signals", "name": "DEV Community 文章",
     "url": "https://dev.to/api/articles", "docs": "https://developers.forem.com/api",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "Forem 公开 API 按搞钱 tag 拉取文章（saas/buildinpublic/indiehackers 等）",
     "attribution": "保留作者与 DEV 原文链接，内容为作者观点。"},
    {"id": "ats-jobs", "name": "ATS 公司职位",
     "url": "https://boards-api.greenhouse.io/", "docs": "https://developers.greenhouse.io/job-board.html",
     "intervalMs": _HOUR, "kind": "jobs",
     "scope": "Greenhouse/Lever/Ashby/Workable/SmartRecruiters/BambooHR 公开职位 API，公司注册表（含开源数据集借用 slug 并逐家验证），远程岗优先",
     "attribution": "保留公司名与官方招聘链接；slug 数据集借自 Riley-Dorrington/job-board-aggregator（MIT）并逐家实测。"},
    {"id": "rsshub-signals", "name": "RSSHub 全网路由",
     "url": "https://docs.rsshub.app/", "docs": "https://docs.rsshub.app/",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "自托管 RSSHub 精选路由 feed 消费（B站/微博/知乎/Reddit/即刻等），"
              "RSSHUB_BASE_URL 未配置时跳过",
     "attribution": "保留原平台、作者与原文链接；RSSHub 为独立进程（AGPL，不改其代码）。",
     **({} if os.environ.get("RSSHUB_BASE_URL") else
        {"disabled": "未配置 RSSHUB_BASE_URL，RSSHub 自托管未启用"})},
    {"id": "domestic-news-signals", "name": "国内新闻 RSS",
     "url": "https://www.36kr.com/feed", "docs": "https://www.36kr.com/",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "36氪/少数派/虎嗅/IT之家/白鲸出海公开 RSS",
     "attribution": "保留平台与原文链接，只存标题/链接/日期与短摘要。"},
    {"id": "v2ex-signals", "name": "V2EX 主题",
     "url": "https://www.v2ex.com/api/topics/hot.json", "docs": "https://www.v2ex.com/help/api",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "V2EX 公开 API：热门/最新 + 搞钱相关节点（分享创造/酷工作/远程工作/接单/提钱退休计划等）",
     "attribution": "保留作者与 V2EX 原帖链接，内容为作者观点。"},
    {"id": "juejin-signals", "name": "掘金文章",
     "url": "https://juejin.cn/hot/articles", "docs": "https://juejin.cn/",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "掘金公开热榜 API（多分类分页）+ 官方 RSS",
     "attribution": "保留作者与掘金原文链接。"},
    {"id": "bilibili-signals", "name": "B站热门视频",
     "url": "https://www.bilibili.com/v/popular/rank/all", "docs": "https://www.bilibili.com/",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "B站公开热门/排行榜 API（WBI 签名借 DailyHotApi 方法，MIT；风控即停不绕过）",
     "attribution": "保留 UP 主与原视频链接。"},
    {"id": "hotlist-signals", "name": "国内热榜聚合",
     "url": "https://s.weibo.com/top/summary/", "docs": "https://github.com/imsyy/DailyHotApi",
     "intervalMs": _HOUR, "kind": "signals",
     "scope": "微博热搜/知乎热榜/头条热榜/百度热搜/36氪热榜/澎湃/华尔街见闻/财联社电报/金十快讯/虎嗅快讯/CSDN/51CTO/极客公园/HelloGitHub/什么值得买热榜（借 DailyHotApi 与 newsnow 公开接口方法，MIT）",
     "attribution": "保留原平台与原文链接；接口方法借自 imsyy/DailyHotApi、ourongxing/newsnow（MIT）。"},
]
