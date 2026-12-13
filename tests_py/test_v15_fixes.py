"""v0.15 修复回归：SSRF IPv6 NAT64、羊毛时区、热点同帖去重。"""
import unittest
from datetime import timedelta, timezone

from earningrouter.deals_ai import parse_xianbao_items
from earningrouter.hot import rank_hot
from earningrouter.http_client import _is_private_ip
from earningrouter.textutil import iso_now, timestamp

NOW = 1_800_000_000_000


class SsrfIpv6Test(unittest.TestCase):
    def test_nat64_public_allowed(self):
        # 64:ff9b::8.8.8.8 / api.github.com 类公开地址不误杀
        self.assertFalse(_is_private_ip("64:ff9b::808:808"))
        self.assertFalse(_is_private_ip("64:ff9b::8c52:7904"))  # 140.82.121.4
        self.assertFalse(_is_private_ip("::ffff:8.8.8.8"))

    def test_nat64_private_blocked(self):
        self.assertTrue(_is_private_ip("64:ff9b::a00:1"))       # 10.0.0.1
        self.assertTrue(_is_private_ip("64:ff9b::c0a8:101"))    # 192.168.1.1
        self.assertTrue(_is_private_ip("::ffff:127.0.0.1"))
        self.assertTrue(_is_private_ip("::1"))
        self.assertTrue(_is_private_ip("fd00::1"))


class DealTimezoneTest(unittest.TestCase):
    def test_beijing_naive_not_future(self):
        beijing = timezone(timedelta(hours=8))
        self.assertEqual(
            timestamp("2026-12-13 19:00:00", naive_tz=beijing),
            "2026-12-13T11:00:00.000Z")

    def test_xianbao_published_beijing(self):
        data = {"data": {"items": [{
            "id": 1, "title": "测试羊毛", "url": "https://new.xianbao.fun/x/1.html",
            "published_at": "2026-12-13 19:00:00", "author": "甲",
            "category": {"name": "食品"}, "content": "", "price": 1,
        }]}}
        items = parse_xianbao_items(data, "好单线报")
        self.assertEqual(items[0]["publishedAt"], "2026-12-13T11:00:00.000Z")


class HotDedupeTest(unittest.TestCase):
    def test_same_title_diff_url_deduped(self):
        def it(i, url):
            return {"id": i, "kind": "signal", "platform": "V2EX",
                    "title": "副业月入过万的真实复盘分享帖子",
                    "publishedAt": iso_now(NOW - 3600_000),
                    "source": {"name": "V2EX", "url": url}, "moneyKeywords": []}
        top, _stream = rank_hot(
            [it("a", "https://www.v2ex.com/t/1"),
             it("b", "https://www.v2ex.com/t/1?p=2"),
             it("c", "https://example.com/repost")], NOW)
        self.assertEqual(len(top), 1)


if __name__ == "__main__":
    unittest.main()
