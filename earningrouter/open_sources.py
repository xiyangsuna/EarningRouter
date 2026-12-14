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
from .http_client import SourceError, call_fetcher, request, safe_url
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
        return json.loads(text)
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


def collect_hn(source: dict, fetcher=request, budget_seconds: float = 90.0) -> dict:
    deadline = time.monotonic() + budget_seconds
    items, failures = [], []
    for query, tags, topic, cap, require_money in HN_QUERIES:
        for page in range(8):  # v0.16 深分页：每查询8页x100
            if time.monotonic() >= deadline:
                failures.append("HN 采集超时，其余查询跳过")
                break
            params = {"tags": tags, "hitsPerPage": str(cap), "page": str(page)}
            if query:
                params["query"] = query
            endpoint = "search_by_date" if tags == "show_hn" else "search"
            url = f"https://hn.algolia.com/api/v1/{endpoint}?" + urllib.parse.urlencode(params)
            try:
                result = call_fetcher(fetcher, url, allowed_hosts=["hn.algolia.com"],
                                      timeout=min(12.0, max(1.0, deadline - time.monotonic())))
                hits = parse_hn_hits(_json(result.text), topic, require_money)
                items.extend(hits)
                if len(hits) < 10:
                    break
            except Exception as error:
                failures.append(f"HN {tags}/{query or 'latest'}：{error}")
                break
    # v0.15 Show HN 月切片深挖：单查询硬顶1000，numericFilters按月切片12个月
    try:
        now_s = int(time.time())
        for m in range(24):  # v0.16 ShowHN 24个月切片
            if time.monotonic() >= deadline:
                break
            hi = now_s - m * 30 * 86400
            lo = hi - 30 * 86400
            params = {"tags": "show_hn", "hitsPerPage": "1000",
                      "numericFilters": f"created_at_i>{lo},created_at_i<={hi}"}
            url = "https://hn.algolia.com/api/v1/search_by_date?" + urllib.parse.urlencode(params)
            result = call_fetcher(fetcher, url, allowed_hosts=["hn.algolia.com"],
                                  timeout=min(15.0, max(1.0, deadline - time.monotonic())))
            items.extend(parse_hn_hits(_json(result.text), "副业", False))
    except Exception as error:
        failures.append(f"HN ShowHN月切片：{error}")
    # Who is hiring 最新月帖的评论（远程岗位线索）
    try:
        url = ("https://hn.algolia.com/api/v1/search?"
               + urllib.parse.urlencode({"query": "Ask HN: Who is hiring?",
                                         "tags": "story", "hitsPerPage": "3"}))
        stories = (_json(call_fetcher(fetcher, url, allowed_hosts=["hn.algolia.com"],
                                      timeout=min(12.0, max(1.0, deadline - time.monotonic()))).text)
                   .get("hits") or [])
        story = next((s for s in stories
                      if "who is hiring" in (s.get("title") or "").lower()), None)
        if story:
            curl = ("https://hn.algolia.com/api/v1/search_by_date?"
                    + urllib.parse.urlencode(
                        {"tags": f"comment,story_{story['objectID']}",
                         "hitsPerPage": "200"}))
            comments = _json(call_fetcher(fetcher, curl, allowed_hosts=["hn.algolia.com"],
                                          timeout=min(12.0, max(1.0, deadline - time.monotonic()))).text)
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
            "totalAvailable": None, "failures": failures}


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


def collect_producthunt(source: dict, fetcher=request) -> dict:
    result = call_fetcher(fetcher, "https://www.producthunt.com/feed",
                          allowed_hosts=["www.producthunt.com", "producthunt.com"],
                          timeout=12.0)
    items = parse_producthunt_atom(result.text)
    if not items:
        raise SourceError("Product Hunt feed 没有有效条目；未覆盖已有快照。")
    return {"items": items[:200], "complete": True, "totalAvailable": None}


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


def collect_github(source: dict, fetcher=request, budget_seconds: float = 90.0) -> dict:
    deadline = time.monotonic() + budget_seconds
    headers = {"Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    items, failures = [], []
    for query, topic in _github_queries(datetime.now(timezone.utc)):
        if time.monotonic() >= deadline:
            failures.append("GitHub 采集超时，其余查询跳过")
            break
        url = ("https://api.github.com/search/repositories?"
               + urllib.parse.urlencode({"q": query, "sort": "stars",
                                         "order": "desc", "per_page": "100"}))
        try:
            result = call_fetcher(fetcher, url, headers=headers,
                                  allowed_hosts=["api.github.com"],
                                  timeout=min(12.0, max(1.0, deadline - time.monotonic())))
            items.extend(parse_github_repos(_json(result.text), topic))
        except Exception as error:
            failures.append(f"GitHub {query}：{error}")
    if not items:
        raise SourceError(f"GitHub 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:1000], "complete": not failures,
            "totalAvailable": None, "failures": failures}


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
            and c.get("ats") in ("greenhouse", "lever", "ashby")]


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
}
ATS_PER_COMPANY_CAP = 900  # v0.12 远程优先+全部岗位分层
ATS_TOTAL_CAP = 130000


def collect_ats(source: dict, fetcher=request, companies=None,
                budget_seconds: float = 240.0) -> dict:
    deadline = time.monotonic() + budget_seconds
    companies = companies if companies is not None else load_ats_companies()
    if not companies:
        raise SourceError("ATS 公司注册表为空，未启用采集。", "blocked")
    companies, rotation = rotate_slice(companies, 100000, label="ats-jobs")  # 并行全量，不轮换
    items, failures = [], []

    def fetch_company(company):
        template, hosts = _ATS_ENDPOINTS[company["ats"]]
        url = template.format(slug=urllib.parse.quote(company["slug"]))
        try:
            result = call_fetcher(fetcher, url, allowed_hosts=hosts,
                                  max_bytes=24_000_000, timeout=20.0)
            jobs = parse_ats_jobs(company, _json(result.text))
        except Exception:
            if company["ats"] != "lever":
                raise
            jobs = []
        if not jobs and company["ats"] == "lever":
            # Lever EU 区域端点（13家公司只在EU有岗）
            eu_url = ("https://api.eu.lever.co/v0/postings/"
                      + urllib.parse.quote(company["slug"]) + "?mode=json")
            result = call_fetcher(fetcher, eu_url, allowed_hosts=["api.eu.lever.co"],
                                  max_bytes=24_000_000, timeout=20.0)
            jobs = parse_ats_jobs(company, _json(result.text))
        remote = [j for j in jobs if re.search(
            r"remote|worldwide|anywhere|global", j.get("locationText") or "", re.I)]
        remote_ids = {j["id"] for j in remote}
        for job in jobs:
            job["remoteTier"] = "remote" if job["id"] in remote_ids else "onsite"
        ordered_jobs = remote + [j for j in jobs if j["id"] not in remote_ids]
        return ordered_jobs[:ATS_PER_COMPANY_CAP]

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=16) as pool:
        futures = {pool.submit(fetch_company, c): c for c in companies}
        done = 0
        for future, company in futures.items():
            try:
                items.extend(future.result(
                    timeout=max(0.01, deadline - time.monotonic())))
            except Exception as error:
                failures.append(f"{company['company']}：采集超时或失败：{error}")
            done += 1
            if done % 50 == 0:
                log(f"ats-jobs 进度 {done}/{len(companies)} 家，已收 {len(items)} 条")
    if not items:
        raise SourceError(f"ATS 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    # 少量公司失败仍视为完整一轮（旧条目下线，避免快照只增不减）；
    # 大面积失败才保留旧快照合并。
    complete = (len(failures) <= max(2, len(companies) // 10)
                and not rotation["rotated"])
    return {"items": list(deduped.values())[:ATS_TOTAL_CAP],
            "complete": complete, "rotation": rotation,
            "totalAvailable": None, "failures": failures}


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


def parse_feed_entries(text: str) -> list:
    """通用 RSS/Atom 解析 -> [{title, link, summary, published, author}]。"""
    entries = []
    try:
        root = ET.fromstring(str(text or ""))
    except ET.ParseError:
        return entries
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
        if not title or not link.startswith("https://"):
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
    deadline = time.monotonic() + budget_seconds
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
                              timeout=min(12.0, remaining))
        out = []
        if True:
            for entry in parse_feed_entries(result.text)[:50]:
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
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(fetch_route, r): r for r in runnable}
        for future, route in futures.items():
            try:
                items.extend(future.result(timeout=max(0.01, deadline - time.monotonic())))
            except Exception as error:
                failures.append(f"{route.get('name') or route['path']}：{error}"
                                + ("（超总预算）" if time.monotonic() >= deadline else ""))
    if time.monotonic() >= deadline and not any("超总预算" in f for f in failures):
        failures.append("RSSHub 超总预算，部分路由结果已截断")
    if not items:
        raise SourceError(
            f"RSSHub 采集无有效条目，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:25000],
            "complete": not failures and not rotation["rotated"],
            "rotation": rotation,
            "totalAvailable": None, "failures": failures}


from .deals_ai import DEALS_AI_COLLECTORS, DEALS_AI_SOURCES  # noqa: E402
from .more_sources import MORE_COLLECTORS, MORE_SOURCES  # noqa: E402

OPEN_COLLECTORS = {
    **MORE_COLLECTORS,
    **DEALS_AI_COLLECTORS,
    "hn-signals": collect_hn,
    "producthunt-signals": collect_producthunt,
    "github-signals": collect_github,
    "ats-jobs": collect_ats,
    "rsshub-signals": collect_rsshub,
}

OPEN_SOURCES = [
    *MORE_SOURCES,
    *DEALS_AI_SOURCES,
    {"id": "hn-signals", "name": "Hacker News 信号",
     "url": "https://hn.algolia.com/api", "docs": "https://hn.algolia.com/api",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "Algolia 公开 API：Show HN / Ask HN / Who is hiring / 搞钱关键词搜索",
     "attribution": "保留作者与 HN 原帖链接，内容为作者观点。"},
    {"id": "producthunt-signals", "name": "Product Hunt 新品",
     "url": "https://www.producthunt.com/feed", "docs": "https://www.producthunt.com/",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "官方 Atom feed 每日新品信号",
     "attribution": "保留产品名与 Product Hunt 原页链接。"},
    {"id": "github-signals", "name": "GitHub 新项目",
     "url": "https://api.github.com/search/repositories",
     "docs": "https://docs.github.com/rest/search",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "Search API 按 topic/创建时间/star 找新项目（可选 GITHUB_TOKEN 提额）",
     "attribution": "保留仓库全名与 GitHub 原链接。"},
    {"id": "ats-jobs", "name": "ATS 公司职位",
     "url": "https://boards-api.greenhouse.io/", "docs": "https://developers.greenhouse.io/job-board.html",
     "intervalMs": 6 * 3600000, "kind": "jobs",
     "scope": "Greenhouse/Lever/Ashby 公开职位 API，精选远程友好公司注册表，远程岗优先",
     "attribution": "保留公司名与官方招聘链接。"},
    {"id": "rsshub-signals", "name": "RSSHub 全网路由",
     "url": "https://docs.rsshub.app/", "docs": "https://docs.rsshub.app/",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "自托管 RSSHub 精选路由 feed 消费（B站/微博/知乎/Reddit/即刻等），"
              "RSSHUB_BASE_URL 未配置时跳过",
     "attribution": "保留原平台、作者与原文链接；RSSHub 为独立进程（AGPL，不改其代码）。",
     **({} if os.environ.get("RSSHUB_BASE_URL") else
        {"disabled": "未配置 RSSHUB_BASE_URL，RSSHub 自托管未启用"})},
]
