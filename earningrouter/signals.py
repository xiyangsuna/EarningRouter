"""全网信号层采集：YouTube 频道官方 RSS + Telegram 公开频道预览页。

合规边界与 Node 版 server/signals.mjs 一致：只读公开 RSS / 公开预览页，
遇 403/429/登录墙进入冷却不绕过；X/小红书/抖音/B站/知乎不抓取内容，
前端只做精选目录 + 官方链接 + 关键词直达搜索。
"""
from __future__ import annotations

import hashlib
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET
from html.parser import HTMLParser

from .connectors import COLORS
from .enrich import assess_risk
from .http_client import SourceError, call_fetcher, request, safe_url
from .progress import log
from .money import money_keywords
from .textutil import js_slice, plain_text, timestamp

SIGNAL_TOPICS = ["副业", "远程工作", "跨境电商", "AI变现", "自由职业", "内容创作", "本地生意"]

YOUTUBE_CHANNELS = [
    {"name": "Starter Story", "handle": "@StarterStory", "channelId": "UChhw6DlKKTQ9mYSpTfXUYqA", "topic": "副业"},
    {"name": "Alex Hormozi", "handle": "@AlexHormozi", "channelId": "UCUyDOdBWhC1MCxEjC46d-zw", "topic": "副业"},
    {"name": "Think Media", "handle": "@ThinkMediaTV", "channelId": "UCGxjDWAN1KwrkXYVi8CXtjQ", "topic": "内容创作"},
    {"name": "Roberto Blake", "handle": "@RobertoBlake", "channelId": "UCovtFObhY9NypXcyHxAS7-Q", "topic": "内容创作"},
    {"name": "Jungle Scout", "handle": "@JungleScout", "channelId": "UC0iJ3ldvDUGiUPfGiiifzVQ", "topic": "跨境电商"},
    {"name": "Wholesale Ted", "handle": "@WholesaleTed", "channelId": "UCC8wczy7734jKPhiR2UkS9A", "topic": "跨境电商"},
    {"name": "外贸麦克", "handle": "@waimaomike", "channelId": "UCOy29uWmed6CePBHcCokk7g", "topic": "跨境电商"},
    {"name": "Matt Wolfe", "handle": "@mreflow", "channelId": "UChpleBmo18P08aKCIgti38g", "topic": "AI变现"},
    {"name": "The AI Advantage", "handle": "@aiadvantage", "channelId": "UCHhYXsLBEVVnbvsq57n1MTQ", "topic": "AI变现"},
    {"name": "The Futur", "handle": "@thefutur", "channelId": "UC-b3c7kxa5vU-bnmaROgvog", "topic": "自由职业"},
    {"name": "FlexJobs", "handle": "@FlexJobs", "channelId": "UCDT4e-nrTF71jEwuMOLXkbA", "topic": "远程工作"},
    {"name": "Ali Abdaal", "handle": "@aliabdaal", "channelId": "UCoOae5nYA7VqaXzerajD0lg", "topic": "内容创作"},
    {"name": "Graham Stephan", "handle": "@GrahamStephan", "channelId": "UCV6KDgJskWaEckne5aPA0aQ", "topic": "副业"},
    {"name": "Pat Flynn", "handle": "@patflynn", "channelId": "UCGk1LitxAZVnqQn0_nt5qxw", "topic": "副业"},
    {"name": "Income School", "handle": "@IncomeSchool", "channelId": "UCytOqtKYpACcWMD14UjhSeQ", "topic": "副业"},
    {"name": "Greg Isenberg", "handle": "@GregIsenberg", "channelId": "UCPjNBjflYl0-HQtUvOx0Ibw", "topic": "副业"},
    {"name": "Indie Hackers", "handle": "@IndieHackers", "channelId": "UCJiSw1RWy_IZlZMX09UwjCw", "topic": "副业"},
    {"name": "Pieter Levels", "handle": "@levelsio", "channelId": "UCSw5U1MuzDED2Nvlx9m65-Q", "topic": "副业"},
    {"name": "vidIQ", "handle": "@vidIQ", "channelId": "UCZLFu8bHbwtnIgWLg5UtINw", "topic": "内容创作"},
    {"name": "Justin Brown - Primal Video", "handle": "@primalvideo", "channelId": "UCO4Nw0vUpxgb0zsziJ1SaMg", "topic": "内容创作"},
    {"name": "Skill Leap AI", "handle": "@SkillLeapAI", "channelId": "UCwSozl89jl2zUDzQ4jGJD3g", "topic": "AI变现"},
    {"name": "TheAIGRID", "handle": "@TheAIGRID", "channelId": "UCbY9xX3_jW5c2fjlZVBI4cg", "topic": "AI变现"},
    {"name": "Helium 10", "handle": "@Helium10", "channelId": "UCpBvckYg2UXArcfzRcjpPjw", "topic": "跨境电商"},
    {"name": "Shopify", "handle": "@shopify", "channelId": "UCIv38OrggTu3vNkCAo96-CQ", "topic": "跨境电商"},
    {"name": "硬核的半佛仙人", "handle": "@banfoxianren", "channelId": "UCyO-Rh1EX_6VNn3RKPeJ6kQ", "topic": "副业"},
    {"name": "WaytoAGI", "handle": "@waytoagi", "channelId": "UCwwCAjPwe0OVP1p8EorIx4Q", "topic": "AI变现"},
    {"name": "UpFlip", "handle": "@UpFlip", "channelId": "UChFahjDeMBV67DSXiF5pwBA", "topic": "本地生意"},
    {"name": "Etsy Success", "handle": "@EtsySuccess", "channelId": "UCO9e0tqE1Zh-iHtofu08pxA", "topic": "跨境电商"},
]

TELEGRAM_CHANNELS = [
    {"name": "远程工作者", "username": "remote_cn", "topic": "远程工作"},
    {"name": "Remote Jobs by Remote OK", "username": "remoteok", "topic": "远程工作"},
    {"name": "TalentsForAI Jobs", "username": "talentsforai", "topic": "AI变现"},
    {"name": "LaborX - Web3 Jobs", "username": "laborx", "topic": "自由职业"},
    {"name": "Fiverr", "username": "fiverr", "topic": "自由职业"},
    {"name": "Remote Jobs", "username": "remotejobs", "topic": "远程工作"},
    {"name": "RemoteJobs.co.in", "username": "remotejobsofficial", "topic": "远程工作"},
    {"name": "CryptoJobsList | Web3 Jobs", "username": "cryptojobslist", "topic": "自由职业"},
    {"name": "Remote Rocketship", "username": "remoterocketship", "topic": "远程工作"},
    {"name": "YC Jobs", "username": "ycjobs", "topic": "远程工作"},
    {"name": "Remote IT (Inflow)", "username": "remoteit", "topic": "远程工作"},
    {"name": "Pieter Levels", "username": "levelsio", "topic": "副业"},
    {"name": "Remote Jobs EU", "username": "remotejobs_eu", "topic": "自由职业"},
]

_TOPIC_CATEGORY = {"副业": "tasks", "远程工作": "freelance", "跨境电商": "commerce",
                   "AI变现": "digital", "自由职业": "freelance", "内容创作": "content",
                   "本地生意": "local"}


def _signal_item(source_id, original_id, title, subtitle, description,
                 platform, topic, url, published_at) -> dict:
    category = _TOPIC_CATEGORY.get(topic, "content")
    item = {
        "id": f"{source_id}-{hashlib.sha256(str(original_id).encode()).hexdigest()[:20]}",
        "sourceId": source_id, "originalId": str(original_id), "kind": "signal",
        "origin": "auto", "signalPlatform": platform, "signalTopic": topic,
        "title": title, "subtitle": subtitle, "description": description,
        "platform": platform, "category": category, "color": COLORS[category],
        "mark": "", "mode": "online", "budget": "unknown", "difficulty": "未知",
        "regions": ["global"],
        "locationText": "全网信号 · 内容为作者观点，地区与资格需自行核验",
        "skills": [topic],
        "revenue": "信号内容不承诺收入",
        "settlement": "信号为公开内容聚合，不构成交易或收益承诺；涉及付费课程/社群先核验主体与退款规则。",
        "risk": "中等",
        "riskNote": "自媒体/社群内容可能含营销与卖课引流，收益截图与案例不可直接采信；先核验主体、合同与退款规则，拒绝保证收益话术。",
        "steps": ["打开原始内容，核对作者身份与发布时间。",
                  "区分经验分享与卖课/引流：出现保证收益、限时名额、私域催付先停下。",
                  "把可执行的方法拆成小规模试运行，记录真实成本与回款。",
                  "收藏到跟进列表，标注你的核验结论再决定是否投入。"],
        "source": {"name": f"{platform} · {subtitle}", "url": url},
        "featured": False, "publishedAt": published_at, "expiresAt": None,
        "company": subtitle, "employmentType": "信号", "level": "未披露",
        "moneyKeywords": money_keywords(f"{title} {description}"),
    }
    item["riskAssessment"] = assess_risk(item)
    return item


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def parse_youtube_rss(text: str, channel: dict) -> list:
    items = []
    try:
        root = ET.fromstring(str(text or ""))
    except ET.ParseError:
        return items
    for entry in root.iter():
        if _local(entry.tag) != "entry":
            continue
        fields = {}
        link = ""
        for child in entry:
            name = _local(child.tag)
            if name == "link" and not link:
                link = child.get("href") or ""
            elif name == "group":  # media:group
                for sub in child:
                    fields.setdefault(_local(sub.tag), sub.text or "")
            else:
                fields.setdefault(name, child.text or "")
        video_id = (fields.get("videoId") or "").strip()
        title = plain_text(fields.get("title"), 240)
        url = safe_url(link, ["youtube.com", "www.youtube.com", "youtu.be"])
        published_at = timestamp(fields.get("published", "").strip())
        description = plain_text(fields.get("description"), 1500)
        if not title or not url or not video_id:
            continue
        items.append(_signal_item(
            "youtube-signals", video_id, title, channel["name"],
            description or "（频道 RSS 未提供摘要，打开原视频查看）",
            "YouTube", channel["topic"], url, published_at))
    return items


class _TelegramParser(HTMLParser):
    """抽取 t.me/s 预览页的 .tgme_widget_message 块。"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.messages = []
        self._current = None
        self._div_depth = 0
        self._in_text = False
        self._text_depth = 0

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        classes = (attr.get("class") or "").split()
        if tag == "div" and "tgme_widget_message" in classes and self._current is None:
            self._current = {"post": attr.get("data-post") or "", "text": [], "time": ""}
            self._div_depth = 1
            return
        if self._current is None:
            return
        if tag == "div":
            self._div_depth += 1
            if "tgme_widget_message_text" in classes:
                self._in_text = True
                self._text_depth = self._div_depth
        elif tag == "time" and not self._current["time"]:
            self._current["time"] = attr.get("datetime") or ""
        elif tag == "br" and self._in_text:
            self._current["text"].append("\n")

    def handle_endtag(self, tag):
        if self._current is None or tag != "div":
            return
        if self._in_text and self._div_depth == self._text_depth:
            self._in_text = False
        self._div_depth -= 1
        if self._div_depth == 0:
            self.messages.append(self._current)
            self._current = None

    def handle_data(self, data):
        if self._current is not None and self._in_text:
            self._current["text"].append(data)


def parse_telegram_preview(html: str, channel: dict) -> list:
    parser = _TelegramParser()
    try:
        parser.feed(str(html or ""))
        parser.close()
    except Exception:
        return []
    items = []
    for message in parser.messages:
        post = message["post"]
        text = plain_text("".join(message["text"]), 1500)
        published_at = timestamp(message["time"])
        url = safe_url(f"https://t.me/{post}", ["t.me"]) if post else None
        if not post or not text or not url:
            continue
        title = js_slice(text.split("\n")[0], 120)
        items.append(_signal_item(
            "telegram-signals", post, title, channel["name"], text,
            "Telegram", channel["topic"], url, published_at))
    return items


PER_CHANNEL_CAP = 15


def collect_signals(source: dict, fetcher=request, budget_seconds: float = 120.0) -> dict:
    deadline = time.monotonic() + budget_seconds
    channels = (YOUTUBE_CHANNELS if source["id"] == "youtube-signals"
                else TELEGRAM_CHANNELS if source["id"] == "telegram-signals" else [])
    if not channels:
        raise SourceError("该信号源暂无已核验频道，未启用采集。", "blocked")
    items, failures = [], []
    for channel in channels:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            failures.append(f"信号采集超时（>{budget_seconds:.0f}s 预算），其余频道跳过")
            log(f"{source['id']} 超预算，剩余频道跳过")
            break
        try:
            if source["id"] == "youtube-signals":
                url = ("https://www.youtube.com/feeds/videos.xml?channel_id="
                       + urllib.parse.quote(channel["channelId"]))
                result = call_fetcher(fetcher, url, allowed_hosts=["www.youtube.com", "youtube.com"], timeout=min(12.0, remaining))
                items.extend(parse_youtube_rss(result.text, channel)[:PER_CHANNEL_CAP])
            else:
                url = f"https://t.me/s/{urllib.parse.quote(channel['username'])}"
                result = call_fetcher(fetcher, url, allowed_hosts=["t.me"], timeout=min(12.0, remaining))
                items.extend(parse_telegram_preview(result.text, channel)[-PER_CHANNEL_CAP:])
        except Exception as error:  # 单频道失败容忍，全部失败才抛
            failures.append(f"{channel['name']}：{error}")
    if not items:
        raise SourceError(f"信号采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered, "complete": not failures,
            "totalAvailable": None, "failures": failures}


SIGNAL_SOURCES = [
    {"id": "youtube-signals", "name": "YouTube 信号",
     "url": "https://www.youtube.com/feeds/videos.xml", "docs": "https://www.youtube.com/",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "精选频道官方 RSS 自动收集（标题/频道/时间/链接/摘要，不下载视频）",
     "attribution": "保留频道名与原视频链接，内容为作者观点。"},
    {"id": "telegram-signals", "name": "Telegram 信号", "url": "https://t.me/",
     "docs": "https://telegram.org/", "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "精选公开频道公开预览页自动收集（消息摘要/时间/链接）",
     "attribution": "保留频道名与原消息链接，内容为发布者观点。"},
]

signal_item = _signal_item
