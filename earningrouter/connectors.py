"""职位采集器与平台入口检查（与 Node 版 server/connectors.mjs 对齐）。"""
from __future__ import annotations

import hashlib
import json
import time
import re
import xml.etree.ElementTree as ET

from .enrich import enrich_item, parse_salary_text
from .http_client import (SourceError, cached_request, call_fetcher,
                          collect_parallel, request, robots_allowed, safe_url,
                          scrub_surrogates)
from .progress import log
from .textutil import plain_text, timestamp

__all__ = ["collect_jobs", "collect_platform", "normalize_job", "parse_wwr_rss",
           "platform_item", "regions_for", "content_hash", "SourceError"]

_REGION_MATCHERS = {
    "CN": r"\bchina\b|中国大陆",
    "NA": r"\b(united states|usa|u\.s\.|canada|north america|us|ca)\b",
    "EU": r"\b(europe|european|united kingdom|uk|gb|ireland|germany|france|spain|italy|netherlands|poland|portugal|sweden|norway|finland|denmark|austria|switzerland|belgium|czech|romania|greece|ukraine|hungary|bulgaria|eea|eu|berlin|munich|hamburg|amsterdam|paris|madrid|barcelona|lisbon|warsaw|dublin|london|zurich|vienna|prague|budapest|bucharest|athens|stockholm|oslo|helsinki|copenhagen|brussels|milan|rome|deutschland)\b",
    "APAC": r"\b(apac|asia|australia|new zealand|india|japan|singapore|philippines|indonesia|malaysia|vietnam|thailand|south korea|taiwan|hong kong|pakistan|bangladesh)\b",
    "LATAM": r"\b(latin america|latam|brazil|mexico|argentina|colombia|chile|peru|costa rica)\b",
    "MENA": r"\b(africa|middle east|emea|israel|south africa|egypt|nigeria|kenya|morocco|uae|united arab emirates|saudi|turkey)\b",
}


def regions_for(location: str, worldwide: bool = False) -> list:
    if worldwide or re.fullmatch(r"(worldwide|anywhere|global|world)", (location or "").strip(), re.I):
        return ["global"]
    regions = [rid for rid, pattern in _REGION_MATCHERS.items()
               if re.search(pattern, location or "", re.I | re.ASCII)]
    return regions or ["unknown"]


def _category_for(text: str) -> str:
    if re.search(r"freelance|contractor|contract\b|兼职|接单|外包|自由职业", text, re.I | re.ASCII):
        return "freelance"
    if re.search(r"design|designer|creative|illustrat|ux|ui\b|设计", text, re.I | re.ASCII):
        return "freelance"
    if re.search(r"engineer|develop|software|data|product|it\b|开发|工程师|前端|后端|全栈|算法", text, re.I | re.ASCII):
        return "digital"
    if re.search(r"marketing|content|writer|editor|media|运营|文案|编辑", text, re.I):
        return "content"
    if re.search(r"sales|commerce|supply|procurement|销售", text, re.I):
        return "commerce"
    return "tasks"


COLORS = {"freelance": "#e9f4ef", "digital": "#f0ebfa", "commerce": "#fff1e7",
          "content": "#fff0f1", "local": "#eaf2ff", "retail": "#f7efe3",
          "rental": "#e8f5f3", "tasks": "#eef0f6", "jobs": "#e6f4ea", "deals": "#fff4e0"}


def _number_or_null(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0 else None


def _str_slice(value, limit):
    return value[:limit] if isinstance(value, str) else ""


def content_hash(item) -> str:
    # Node 版对 JSON.stringify(item) 取 sha256；键序不同导致哈希不同，
    # 但哈希只用于变更检测，跨语言不要求一致（报告中注明）。
    # surrogatepass：历史快照含孤代理字符（JS 截断残留），严格
    # utf-8 编码会抛错中断整轮构建；哈希只需确定性。
    payload = json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8", "surrogatepass")).hexdigest()


_SOURCE_NAMES = {"himalayas": "Himalayas", "jobicy": "Jobicy", "remoteok": "Remote OK",
                 "remotive": "Remotive", "arbeitnow": "Arbeitnow",
                 "weworkremotely": "We Work Remotely", "v2ex": "V2EX 酷工作",
                 "workingnomads": "Working Nomads"}
_EMPTY_SALARY = {"min": None, "max": None, "currency": "", "period": ""}


def normalize_job(source_id: str, raw):
    if not isinstance(raw, dict):
        return None
    title = description = company = location = url = original_id = None
    worldwide = False
    published_at = expires_at = employment_type = level = None
    salary = dict(_EMPTY_SALARY)
    tags: list = []
    mode = "online"
    regions_override = None

    if source_id == "himalayas":
        if not isinstance(raw.get("locationRestrictions"), list):
            return None
        title, description, company = raw.get("title"), raw.get("description") or raw.get("excerpt"), raw.get("companyName")
        location = ", ".join(str(x) for x in raw["locationRestrictions"]) or "Worldwide"
        worldwide = len(raw["locationRestrictions"]) == 0
        url = safe_url(raw.get("applicationLink"), ["himalayas.app", "www.himalayas.app"])
        original_id = raw.get("guid")
        published_at, expires_at = timestamp(raw.get("pubDate")), timestamp(raw.get("expiryDate"))
        employment_type = raw.get("employmentType")
        seniority = raw.get("seniority")
        level = ", ".join(str(x) for x in seniority) if isinstance(seniority, list) else seniority
        tags = [*(raw.get("categories") or []), *(raw.get("parentCategories") or [])] \
            if isinstance(raw.get("categories"), list) or isinstance(raw.get("parentCategories"), list) else []
        salary = {"min": _number_or_null(raw.get("minSalary")),
                  "max": _number_or_null(raw.get("maxSalary")),
                  "currency": _str_slice(raw.get("currency"), 10),
                  "period": _str_slice(raw.get("salaryPeriod"), 20) or "annual"}
    elif source_id == "jobicy":
        title, description, company = raw.get("jobTitle"), raw.get("jobDescription") or raw.get("jobExcerpt"), raw.get("companyName")
        location = raw.get("jobGeo") or ""
        url = safe_url(raw.get("url"), ["jobicy.com", "www.jobicy.com"])
        original_id = raw.get("id")
        published_at, expires_at = timestamp(raw.get("pubDate")), timestamp(raw.get("expiryDate"))
        job_type = raw.get("jobType")
        employment_type = ", ".join(str(x) for x in job_type) if isinstance(job_type, list) else job_type
        level = raw.get("jobLevel")
        tags = raw.get("jobIndustry") if isinstance(raw.get("jobIndustry"), list) else []
        salary = {"min": _number_or_null(raw.get("salaryMin")),
                  "max": _number_or_null(raw.get("salaryMax")),
                  "currency": _str_slice(raw.get("salaryCurrency"), 10),
                  "period": _str_slice(raw.get("salaryPeriod"), 20)}
    elif source_id == "remoteok":
        title, description, company = raw.get("position"), raw.get("description"), raw.get("company")
        location = raw.get("location") or ""
        url = safe_url(raw.get("url"), ["remoteok.com", "www.remoteok.com"])
        original_id = raw.get("id")
        published_at = timestamp(raw.get("date") or raw.get("epoch"))
        employment_type, level = "", ""
        tags = raw.get("tags") if isinstance(raw.get("tags"), list) else []
        salary = {"min": _number_or_null(raw.get("salary_min")),
                  "max": _number_or_null(raw.get("salary_max")), "currency": "", "period": ""}
    elif source_id == "remotive":
        title, description, company = raw.get("title"), raw.get("description"), raw.get("company_name")
        location = raw.get("candidate_required_location") or ""
        worldwide = bool(re.search(r"worldwide|anywhere", location, re.I))
        url = safe_url(raw.get("url"), ["remotive.com", "www.remotive.com"])
        original_id = raw.get("id")
        published_at = timestamp(raw.get("publication_date"))
        employment_type, level = raw.get("job_type"), ""
        tags = [*(raw.get("tags") if isinstance(raw.get("tags"), list) else []),
                *([raw["category"]] if raw.get("category") else [])]
        salary = parse_salary_text(raw.get("salary")) or dict(_EMPTY_SALARY)
    elif source_id == "arbeitnow":
        title, description, company = raw.get("title"), raw.get("description"), raw.get("company_name")
        location = raw.get("location") or ""
        url = safe_url(raw.get("url"), ["arbeitnow.com", "www.arbeitnow.com",
                                         "www.arbeitnow.co.uk", "www.arbeitnow.fr",
                                         "www.arbeitnow.ch", "www.arbeitnow.nl"])
        original_id = raw.get("slug")
        published_at = timestamp(raw.get("created_at"))
        job_types = raw.get("job_types")
        employment_type = ", ".join(str(x) for x in job_types) if isinstance(job_types, list) else job_types
        level = ""
        tags = raw.get("tags") if isinstance(raw.get("tags"), list) else []
        mode = "online" if raw.get("remote") else "hybrid"
        salary = parse_salary_text(f"{raw.get('title')} {plain_text(raw.get('description'), 2000)}") or dict(_EMPTY_SALARY)
        if salary.get("min") and not re.search(r"[$€£¥]|\b(EUR|USD|GBP)\b", salary.get("raw") or "", re.I):
            salary = dict(_EMPTY_SALARY)
    elif source_id == "weworkremotely":
        title, description, company = raw.get("title"), raw.get("description"), raw.get("company")
        location = raw.get("region") or ""
        worldwide = bool(re.search(r"anywhere|world", location, re.I))
        url = safe_url(raw.get("link"), ["weworkremotely.com", "www.weworkremotely.com"])
        original_id = raw.get("guid") or raw.get("link")
        published_at, expires_at = timestamp(raw.get("pubDate")), timestamp(raw.get("expiresAt"))
        employment_type, level = raw.get("type"), ""
        skills = [s.strip() for s in re.split(r"[,/]", str(raw["skills"])) if s.strip()] if raw.get("skills") else []
        tags = [*skills, *([raw["category"]] if raw.get("category") else [])]
    elif source_id == "v2ex":
        if raw.get("deleted"):
            return None
        title, description = raw.get("title"), raw.get("content")
        username = plain_text((raw.get("member") or {}).get("username"), 60)
        company = f"V2EX 发布者 @{username}" if username else ""
        location = "中国大陆 / 远程（以帖子为准）"
        regions_override = ["global", "CN"] if re.search(
            r"全球|anywhere|worldwide", f"{raw.get('title')} {raw.get('content') or ''}", re.I) else ["CN"]
        url = safe_url(raw.get("url"), ["v2ex.com", "www.v2ex.com"])
        original_id = raw.get("id")
        published_at = timestamp(raw.get("created"))
        body = f"{raw.get('title')} {raw.get('content') or ''}"
        employment_type = ("兼职（帖子声明）" if re.search(r"兼职|part[- ]?time", body, re.I)
                           else "远程（帖子声明）" if re.search(r"远程|remote", body, re.I)
                           else "未披露")
        level, tags = "", []
        segment_match = re.search(
            r"(?:薪资|月薪|年薪|工资|薪酬)[^\n]{0,40}|\d+\s*[-~至]\s*\d+\s*k|[¥￥]\s*[\d,]+\s*[-~至]\s*[\d,]+",
            f"{raw.get('title')}\n{str(raw.get('content') or '')[:2000]}", re.I)
        salary = (parse_salary_text(segment_match.group(0), assume_cny_monthly=True)
                  if segment_match else None) or dict(_EMPTY_SALARY)
    elif source_id == "workingnomads":
        title, description, company = raw.get("title"), raw.get("description"), raw.get("company_name")
        location = raw.get("location") or ""
        worldwide = bool(re.search(r"anywhere|world", location, re.I))
        url = safe_url(raw.get("url"), ["workingnomads.com", "www.workingnomads.com"])
        original_id = raw.get("url")
        published_at = timestamp(raw.get("pub_date"))
        employment_type, level = "远程", ""
        tags = [*([raw["category_name"]] if raw.get("category_name") else []),
                *([t.strip() for t in raw["tags"].split(",") if t.strip()]
                  if isinstance(raw.get("tags"), str) else [])]
    else:
        return None

    title = plain_text(title, 240)
    company = plain_text(company, 180)
    location = plain_text(location, 10000)
    if not title or not url or not original_id or not company:
        return None
    if re.search(r"(casino|gambling|pyramid scheme|sports betting|adult entertainment)",
                 f"{title} {company}", re.I):
        return None
    source_name = _SOURCE_NAMES[source_id]
    category = _category_for(f"{title} {' '.join(str(t) for t in tags)}")
    timezone_text = "时区条件请阅读原始职位"
    if source_id == "himalayas":
        tz = raw.get("timezoneRestrictions")
        if isinstance(tz, list) and 0 < len(tz) < 25:
            timezone_text = f"来源 UTC 时区：{', '.join(str(x) for x in tz)}"
    return enrich_item({
        "id": f"{source_id}-{hashlib.sha256(str(original_id).encode()).hexdigest()[:20]}",
        "sourceId": source_id, "originalId": str(original_id), "kind": "job",
        "title": title, "subtitle": company, "company": company,
        "description": plain_text(description), "platform": source_name,
        "category": category, "color": COLORS[category], "mark": "", "mode": mode,
        "budget": "unknown", "difficulty": "未知",
        "regions": regions_override or regions_for(location, worldwide),
        "locationText": location or "来源未披露",
        "skills": [plain_text(t, 80) for t in tags if isinstance(t, str)][:8],
        "revenue": "按劳动 / 服务合同结算",
        "settlement": "具体支付周期、税务和用工关系以原始职位及正式合同为准。",
        "risk": "中等",
        "riskNote": "公开职位不代表已核实雇主或保证录用；核验劳动资格、公司主体及合同，拒绝入职付费和代收转账。",
        "steps": ["阅读原始职位的工作范围与所在地要求。",
                  "核验招聘主体、用工关系、报酬与支付周期。",
                  "准备真实简历与对应作品，按来源网站申请。",
                  "确认正式合同后再提交敏感资料，不支付入职押金。"],
        "source": {"name": source_name, "url": url}, "featured": False,
        "publishedAt": published_at, "expiresAt": expires_at,
        "employmentType": plain_text(employment_type, 100) or "未披露",
        "level": plain_text(level, 100) or "未披露",
        "salary": salary, "timezoneText": timezone_text,
    })


def parse_wwr_rss(text: str) -> list:
    """We Work Remotely RSS -> raw 行（供 normalize_job）。"""
    rows = []
    try:
        root = ET.fromstring(str(text or ""))
    except ET.ParseError:
        return rows
    for item in root.iter("item"):
        def field(name):
            el = item.find(name)
            return (el.text or "").strip() if el is not None and el.text else ""
        full_title = field("title")
        split_at = full_title.find(":")
        company = full_title[:split_at].strip() if split_at > 0 else ""
        title = full_title[split_at + 1:].strip() if split_at > 0 else full_title
        rows.append({
            "title": title, "company": company, "region": field("region"),
            "category": field("category"), "type": field("type"),
            "skills": field("skills"), "description": field("description"),
            "pubDate": field("pubDate"), "guid": field("guid"),
            "link": field("guid") or field("link"),
            "expiresAt": field("expires_at") or None,
        })
    return rows


FEED_CAPS = {"himalayas": 40000, "jobicy": 20000, "remoteok": 10000, "remotive": 20000,
             "arbeitnow": 60000, "weworkremotely": 2000, "v2ex": 1000, "workingnomads": 10000}


def collect_jobs(source: dict, fetcher=request, budget_seconds: float = 90.0,
                 cache=None) -> dict:
    """职位 feed 采集（分页 API/RSS）。

    v0.17：超预算时返回已得条目（complete=False，store 合并旧快照），
    不再整源抛错丢弃（himalayas/jobicy 深分页曾整轮浪费预算）；
    单页源走条件请求（ETag/Last-Modified 未变跳过正文解析）；
    arbeitnow 页码可预测，改为并行分页。逐页失败记 failures。
    """
    import urllib.parse

    deadline = time.monotonic() + max(0.05, budget_seconds - (2.0 if budget_seconds >= 20 else budget_seconds * 0.1))  # 提前返回部分结果，避免与调度join同刻竞态被整源丢弃
    items, seen_cursors, cursor = [], set(), None
    complete, total_available = False, None
    failures = []
    pages_fetched = 0
    cap = FEED_CAPS.get(source["id"], 200)
    max_pages = {"himalayas": 600, "jobicy": 200, "arbeitnow": 600}.get(source["id"], 1)

    def page_url(page_cursor):
        parts = urllib.parse.urlsplit(source["url"])
        query = dict(urllib.parse.parse_qsl(parts.query))
        if source["id"] == "himalayas":
            query["limit"] = "20"  # limit100服务端超时，20x300页
        if source["id"] == "jobicy":
            query["count"] = "100"
        if source["id"] == "remotive":
            query["limit"] = str(cap)
        if page_cursor:
            if source["id"] == "arbeitnow":
                query["page"] = str(page_cursor)
            else:
                query["cursor"] = page_cursor
        return urllib.parse.urlunsplit(
            parts._replace(query=urllib.parse.urlencode(query)))

    def fetch_rows(url):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError(f"{source['id']} 采集超时（>{budget_seconds:.0f}s 预算）")
        if max_pages == 1 and cache is not None:
            result, _nm = cached_request(url, cache, fetcher=fetcher,
                                         timeout=min(15.0, remaining),
                                         retries=1)
        else:
            result = call_fetcher(fetcher, url, timeout=min(15.0, remaining),
                                  retries=1)
        if source["id"] == "weworkremotely":
            rows = parse_wwr_rss(result.text)
            if not rows:
                raise SourceError("来源 RSS 没有有效条目；未覆盖已有快照。")
            return rows, None, None
        try:
            data = scrub_surrogates(json.loads(result.text))
        except (ValueError, TypeError):
            raise SourceError("来源没有返回有效 JSON；未覆盖已有快照。")
        if source["id"] in ("remoteok", "v2ex", "workingnomads"):
            rows = data
        elif source["id"] == "arbeitnow":
            rows = data.get("data") if isinstance(data, dict) else None
        else:
            rows = data.get("jobs") if isinstance(data, dict) else None
        if not isinstance(rows, list) or (source["id"] == "jobicy"
                                          and isinstance(data, dict)
                                          and data.get("success") is False):
            raise SourceError("来源数据结构不符合接口约定；未覆盖已有快照。")
        total = None
        next_cursor = None
        if isinstance(data, dict):
            total = (data.get("totalCount") if isinstance(data.get("totalCount"), (int, float))
                     else data.get("job-count") if isinstance(data.get("job-count"), (int, float))
                     else None)
            next_cursor = data.get("nextCursor") or None
            if source["id"] == "arbeitnow":
                links = data.get("links") or {}
                next_cursor = "next" if links.get("next") else None
        return rows, total, next_cursor

    if source["id"] == "arbeitnow":
        # 页码可预测：先取第 1 页确认有下一页，再并行批量翻页
        rows, total_available, cursor = fetch_rows(page_url(None))
        pages_fetched += 1
        for raw in rows:
            item = normalize_job(source["id"], raw)
            if item:
                items.append(item)
        page = 2
        while cursor and page <= max_pages and len(items) < cap:
            if deadline - time.monotonic() <= 0:
                failures.append(f"arbeitnow 超预算，已取 {pages_fetched} 页部分返回")
                break
            batch = list(range(page, min(page + 10, max_pages + 1)))

            def fetch_page(p):
                rows_p, _t, next_p = fetch_rows(page_url(p))
                return rows_p, next_p

            results, batch_failures = collect_parallel(
                [(f"arbeitnow p{p}", (lambda p=p: fetch_page(p))) for p in batch],
                deadline, max_workers=5)
            failures.extend(batch_failures)
            pages_fetched += len(results)
            last_next = None
            for p in batch:
                if p not in results:
                    continue
                rows_p, next_p = results[p]
                for raw in rows_p:
                    item = normalize_job(source["id"], raw)
                    if item:
                        items.append(item)
                last_next = next_p
                if not rows_p:
                    last_next = None
                    break
            cursor = last_next
            page += len(batch)
        complete = not cursor and not failures
    else:
        for _page in range(max_pages):
            if deadline - time.monotonic() <= 0:
                failures.append(
                    f"{source['id']} 超预算（已取 {pages_fetched} 页），部分返回")
                break
            try:
                rows, total, cursor = fetch_rows(page_url(cursor))
            except SourceError as error:
                if not items:
                    raise
                failures.append(f"{source['id']} 第 {_page + 1} 页：{error}")
                break
            pages_fetched += 1
            if total is not None:
                total_available = total
            for raw in rows:
                item = normalize_job(source["id"], raw)
                if item:
                    items.append(item)
            if not cursor:
                complete = (len(items) < cap if source["id"] == "remotive"
                            else source["id"] not in ("remoteok", "arbeitnow", "weworkremotely",
                                                      "v2ex", "workingnomads"))
                break
            if not isinstance(cursor, str) or len(cursor) > 3000 or cursor in seen_cursors:
                if not items:
                    raise SourceError("来源分页游标异常；未覆盖已有快照。")
                failures.append("来源分页游标异常，部分返回")
                break
            seen_cursors.add(cursor)
    if not items:
        raise SourceError("来源没有有效记录，保留上次快照并等待下次检查。")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:cap], "complete": complete,
            "totalAvailable": total_available, "failures": failures,
            "stats": {"pages": pages_fetched, "rawCount": len(items)}}


def collect_platform(platform: dict, cache: dict | None = None, fetcher=request) -> dict:
    import urllib.parse

    cache = cache or {}
    url = platform["url"]
    host = urllib.parse.urlsplit(url).hostname or ""
    apex = host[4:] if host.startswith("www.") else host
    allowed_hosts = list({host, apex, f"www.{apex}"})
    if not robots_allowed(url, allowed_hosts, fetcher=fetcher):
        raise SourceError("robots 禁止采集此入口，仅保留官方链接。", "blocked")
    headers = {}
    if cache.get("etag"):
        headers["If-None-Match"] = cache["etag"]
    if cache.get("lastModified"):
        headers["If-Modified-Since"] = cache["lastModified"]
    response = call_fetcher(fetcher, url, headers=headers, allowed_hosts=allowed_hosts, max_bytes=3_000_000, timeout=12.0)
    if response.status == 304:
        return {"items": [], "notModified": True, "cache": cache}
    if not re.search(r"text/html|application/xhtml",
                     response.headers.get("Content-Type") or "", re.I):
        raise SourceError("来源不是可解析的公开网页。")
    title = plain_text(_meta_content(response.text, "og:title") or _title_tag(response.text), 300)
    description = plain_text(
        _meta_content(response.text, "description", attr="name")
        or _meta_content(response.text, "og:description"), 600)
    if not title or re.search(
            r"just a moment|access denied|security check|verify you|captcha|robot check|sign in|log in",
            title, re.I):
        raise SourceError("入口要求登录或人机验证，仅保留官方链接。", "blocked")
    return {"metadata": {"title": title, "description": description, "finalURL": response.url},
            "cache": {"etag": response.headers.get("ETag"),
                      "lastModified": response.headers.get("Last-Modified")},
            "complete": True}


def _meta_content(html: str, key: str, attr: str = "property") -> str:
    for match in re.finditer(r"<meta\b[^>]*>", html or "", re.I):
        tag = match.group(0)
        key_match = re.search(rf'{attr}\s*=\s*["\']([^"\']*)["\']', tag, re.I)
        if key_match and key_match.group(1).lower() == key.lower():
            content = re.search(r'content\s*=\s*["\']([^"\']*)["\']', tag, re.I)
            if content:
                import html as html_module
                return html_module.unescape(content.group(1))
    return ""


def _title_tag(html: str) -> str:
    match = re.search(r"<title[^>]*>(.*?)</title>", html or "", re.I | re.S)
    return match.group(1) if match else ""


def platform_item(platform: dict) -> dict:
    return {
        **platform, "sourceId": platform["id"], "kind": "platform",
        "subtitle": "官方变现入口 · 非当前订单",
        "source": {"name": f"{platform['platform']} 官方入口", "url": platform["url"]},
        "mark": "", "color": COLORS[platform["category"]],
        "budget": "unknown", "difficulty": "未知", "regions": ["unknown"], "skills": [],
        "revenue": "按商品 / 服务 / 平台规则结算",
        "settlement": "官方入口说明不代表当前可申请、正在招募或已有订单；费用与支付周期须在来源平台确认。",
        "risk": "较高" if platform["mode"] == "offline" or platform["category"] == "rental" else "中等",
        "riskNote": "核验当地准入、税务、保险、版权及支付条件；不得将页面宣传的收入视为实际预期收益。",
        "steps": ["阅读官方入口，确认当前规则而非历史宣传。",
                  "核验所在地资格、收款方式、许可、税务和保险。",
                  "先验证客户需求，准备小规模样品或试服务。",
                  "记录成本、时间与真实回款后再扩大投入。"],
        "featured": False, "publishedAt": None, "expiresAt": None, "metadata": None,
    }
