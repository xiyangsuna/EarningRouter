"""快照门禁回归（线5）：分片清单顺序、详情哈希路由、懒加载合并顺序。

与 scripts/check-snapshot.mjs 的校验契约对齐：CI 的 snapshot-gate job
校验真实 docs/ 快照，本文件校验生成端 split/merge 的数据层行为。

v0.17 索引瘦身镜像（Node 版 scripts/build-data.mjs splitStaticCatalog
+ slimItem + src/ranking.ts rankDefault）：摘要 120 字、项目头 500 +
project 分片、stepSource/收入备注入详情桶、可推导字段删除口径逐字段
对齐，见 SlimmingMirror。
"""
import hashlib
import unittest
from unittest import mock

from earningrouter import build_data
from earningrouter.build_data import (
    detail_bucket_for_id,
    merge_shards,
    merge_static_details,
    rank_default,
    split_static_catalog,
)
from earningrouter.textutil import js_len, parse_iso_ms

GENERATED_AT = "2026-12-14T00:00:00.000Z"


def _item(item_id, kind):
    return {"id": item_id, "kind": kind, "title": item_id,
            "description": f"desc-{item_id}"}


def _catalog():
    items = (
        [_item(f"job-{i}", "job") for i in range(7)]
        + [_item("p1", "project")]
        + [_item(f"s{i}", "signal") for i in range(4)]
        + [_item("platform-upwork", "platform"), _item("p2", "project")]
    )
    return {"items": items,
            "archived": [_item("a1", "job"), _item("a2", "signal")],
            "generatedAt": GENERATED_AT}


def _bucket(item_id, shard_count=8):
    return int(hashlib.sha256(item_id.encode()).hexdigest()[:8], 16) % shard_count


class SnapshotGate(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(build_data, "SHARD_SIZE", 3)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.data = _catalog()
        self.index, self.payload = split_static_catalog(self.data)

    def test_manifest_is_canonical_and_counts_match(self):
        manifest = [(s["file"], s["kind"], s["count"])
                    for s in self.index["shards"]]
        self.assertEqual(manifest, [
            ("shards/job-0.json", "job", 3),
            ("shards/job-1.json", "job", 3),
            ("shards/job-2.json", "job", 1),
            ("shards/signal-0.json", "signal", 3),
            ("shards/signal-1.json", "signal", 1),
            ("shards/archived-0.json", "archived", 2),
        ])
        for entry in self.index["shards"]:
            shard = self.payload["shards"][entry["file"]]
            self.assertEqual(shard["kind"], entry["kind"])
            self.assertEqual(len(shard["items"]), entry["count"])
            self.assertEqual(shard["generatedAt"], GENERATED_AT)

    def test_head_contains_only_project_and_platform_in_order(self):
        # Node 版 rankedHead：项目头按 rankDefault 排序在前，平台入口随后。
        self.assertEqual([it["id"] for it in self.index["items"]],
                         ["p1", "p2", "platform-upwork"])
        self.assertEqual(self.index["archived"], [])
        self.assertTrue(all(it["hasDetail"] for it in self.index["items"]))

    def test_detail_shards_route_by_sha256_bucket(self):
        self.assertEqual(self.index["detailsFiles"],
                         [f"details-{i}.json" for i in range(8)])
        seen = {}
        for name, bucket_items in self.payload["detailShards"].items():
            shard_index = int(name.removeprefix("details-").removesuffix(".json"))
            for item_id in bucket_items:
                self.assertEqual(_bucket(item_id), shard_index,
                                 f"{item_id} 应路由到 details-{_bucket(item_id)}.json")
                self.assertNotIn(item_id, seen)
                seen[item_id] = name
        expected = {it["id"] for it in self.data["items"]}
        expected |= {it["id"] for it in self.data["archived"]}
        self.assertEqual(set(seen), expected)

    def test_merge_shards_preserves_manifest_order(self):
        payloads = [self.payload["shards"][s["file"]]
                    for s in self.index["shards"]]
        merged = merge_shards(self.index, payloads)
        self.assertEqual(
            [it["id"] for it in merged["items"]],
            ["p1", "p2", "platform-upwork"]
            + [f"job-{i}" for i in range(7)]
            + [f"s{i}" for i in range(4)],
        )
        self.assertEqual([it["id"] for it in merged["archived"]], ["a1", "a2"])

    def test_round_trip_restores_details_and_id_set(self):
        payloads = [self.payload["shards"][s["file"]]
                    for s in self.index["shards"]]
        merged = merge_shards(self.index, payloads)
        restored = merge_static_details(
            merged, {"details": self.payload["details"]})
        by_id = {it["id"]: it for it in restored["items"]}
        self.assertEqual(by_id["job-3"]["description"], "desc-job-3")
        original_ids = {it["id"] for it in self.data["items"]}
        self.assertEqual(set(by_id), original_ids)
        archived_ids = {it["id"] for it in restored["archived"]}
        self.assertEqual(archived_ids, {"a1", "a2"})


def _slim_catalog(items, archived=()):
    return {"items": items, "archived": list(archived),
            "generatedAt": GENERATED_AT}


def _light_by_id(index, payload):
    light = {it["id"]: it for it in index["items"]}
    for shard in payload["shards"].values():
        for it in shard["items"]:
            light[it["id"]] = it
    return light


class SlimmingMirror(unittest.TestCase):
    """v0.17 瘦身口径：与 Node 版 splitStaticCatalog/slimItem 对齐。"""

    def test_excerpt_truncated_to_120_js_units(self):
        items = [
            {"id": "p-long", "kind": "project", "description": "长" * 400},
            # JS String.slice 按 UTF-16 码元截断：星平面字符占 2 码元，
            # 120 码元 = 60 个 emoji，Python len 同样为 60。
            {"id": "p-emoji", "kind": "project", "description": "😀" * 200},
            {"id": "p-short", "kind": "project", "description": "短"},
        ]
        index, _ = split_static_catalog(_slim_catalog(items))
        by_id = {it["id"]: it for it in index["items"]}
        self.assertEqual(by_id["p-long"]["descriptionExcerpt"], "长" * 120)
        self.assertEqual(js_len(by_id["p-emoji"]["descriptionExcerpt"]), 120)
        self.assertEqual(by_id["p-emoji"]["descriptionExcerpt"], "😀" * 60)
        self.assertEqual(by_id["p-short"]["descriptionExcerpt"], "短")
        self.assertEqual(build_data.EXCERPT_LIMIT, 120)

    def test_detail_fields_moved_to_bucket(self):
        item = {"id": "p1", "kind": "project", "description": "正文",
                "steps": ["第一步"], "settlement": "月结", "riskNote": "风险",
                "detail": {"oneLiner": "一句话"}, "summaryZh": "总结",
                "stepSource": "步骤出处", "revenueEvidenceNote": "证据备注",
                "revenueBandNote": "区间备注", "summaryMethod": "rule",
                "contentBasis": "原文"}
        index, payload = split_static_catalog(_slim_catalog([item]))
        head = index["items"][0]
        for field in ("description", "steps", "settlement", "riskNote",
                      "detail", "summaryZh", "stepSource",
                      "revenueEvidenceNote", "revenueBandNote",
                      "summaryMethod", "contentBasis"):
            self.assertNotIn(field, head)
            self.assertEqual(payload["details"]["p1"][field], item[field])
        bucket = payload["detailShards"][f"details-{detail_bucket_for_id('p1')}.json"]
        self.assertEqual(bucket["p1"]["stepSource"], "步骤出处")
        self.assertEqual(bucket["p1"]["revenueBandNote"], "区间备注")
        self.assertEqual(index["detailsFile"], "details.json")

    def test_head_project_limit_and_project_shards(self):
        items = [{"id": f"proj-{i}", "kind": "project",
                  "description": "长" * 400,
                  "publishedAt": "2026-12-14T00:00:00.000Z",
                  "projectPlatform": "Hacker News", "platform": "Hacker News"}
                 for i in range(600)]
        items.append({"id": "platform-upwork", "kind": "platform",
                      "description": "短"})
        index, payload = split_static_catalog(_slim_catalog(items))
        self.assertEqual(
            len([it for it in index["items"] if it["kind"] == "project"]), 500)
        self.assertEqual(
            len([it for it in index["items"] if it["kind"] == "platform"]), 1)
        self.assertEqual(index["shards"], [
            {"file": "shards/project-0.json", "kind": "project", "count": 100}])
        self.assertEqual(
            len(payload["shards"]["shards/project-0.json"]["items"]), 100)
        all_ids = [it["id"] for it in index["items"]]
        all_ids += [it["id"] for s in payload["shards"].values()
                    for it in s["items"]]
        self.assertEqual(len(all_ids), len(set(all_ids)))
        self.assertEqual(set(all_ids), {it["id"] for it in items})

    def test_project_shard_naming_with_small_limits(self):
        items = [{"id": f"proj-{i}", "kind": "project", "description": "d"}
                 for i in range(7)]
        items.append({"id": "job-0", "kind": "job", "description": "d"})
        index, _ = split_static_catalog(
            _slim_catalog(items), head_project_limit=2, shard_size=3)
        # 清单顺序与 Node 版一致：project → job → signal → archived，
        # 清单字段只有 file/kind/count。
        self.assertEqual(index["shards"], [
            {"file": "shards/project-0.json", "kind": "project", "count": 3},
            {"file": "shards/project-1.json", "kind": "project", "count": 2},
            {"file": "shards/job-0.json", "kind": "job", "count": 1},
        ])

    def test_derivable_fields_dropped_only_when_lossless(self):
        base = {"kind": "project", "description": "d",
                "projectPlatform": "Hacker News", "platform": "Hacker News"}
        items = [
            {**base, "id": "p-derivable", "author": "Alice Smith",
             "authorKey": "alicesmith", "mark": "", "featured": False,
             "metadata": None, "fetchedAt": None, "expiresAt": None,
             "descriptionTruncated": False,
             "source": {"name": "Hacker News",
                        "url": "https://example.com/p", "extra": "x"},
             "url": "https://example.com/p"},
            {**base, "id": "p-kept", "author": "Bob", "authorKey": "robert",
             "mark": "H", "featured": True, "metadata": {"title": "t"},
             "fetchedAt": "2026-12-14T00:00:00.000Z",
             "expiresAt": "2027-01-01T00:00:00.000Z",
             "descriptionTruncated": True,
             "source": {"name": "Hacker News 原文 · Bob",
                        "url": "https://example.com/q", "extra": "y"},
             "url": "https://example.com/other"},
            # Node authorKeyOf 只去单个前导 @：author='@@bob' 的可推导键
            # 是 '@bob'，authorKey='bob' 不可推导，必须保留。
            {**base, "id": "p-at", "author": "@@bob", "authorKey": "bob"},
            {**base, "id": "p-at-ok", "author": "@ Bob", "authorKey": "bob"},
            # source.name 可由 platform 推导（无 projectPlatform 时）；
            # url 与 source.url 不同则保留。
            {"id": "j-platform", "kind": "job", "description": "d",
             "platform": "Himalayas",
             "source": {"name": "Himalayas", "url": "https://example.com/j"},
             "url": "https://example.com/apply"},
            {"id": "p-notes", "kind": "project", "description": "d",
             "salaryNorm": {"min": 10, "note": "长备注"},
             "riskAssessment": {"level": "low", "note": "长备注"}},
        ]
        index, payload = split_static_catalog(_slim_catalog(items))
        light = _light_by_id(index, payload)

        derivable = light["p-derivable"]
        for field in ("authorKey", "mark", "featured", "metadata",
                      "fetchedAt", "expiresAt", "descriptionTruncated", "url"):
            self.assertNotIn(field, derivable)
        self.assertEqual(derivable["source"], {"url": "https://example.com/p"})

        kept = light["p-kept"]
        self.assertEqual(kept["authorKey"], "robert")
        self.assertEqual(kept["mark"], "H")
        self.assertIs(kept["featured"], True)
        self.assertEqual(kept["metadata"], {"title": "t"})
        self.assertEqual(kept["fetchedAt"], "2026-12-14T00:00:00.000Z")
        self.assertEqual(kept["expiresAt"], "2027-01-01T00:00:00.000Z")
        self.assertIs(kept["descriptionTruncated"], True)
        self.assertEqual(kept["source"],
                         {"name": "Hacker News 原文 · Bob",
                          "url": "https://example.com/q", "extra": "y"})
        self.assertEqual(kept["url"], "https://example.com/other")

        self.assertEqual(light["p-at"]["authorKey"], "bob")
        self.assertNotIn("authorKey", light["p-at-ok"])
        self.assertEqual(light["j-platform"]["source"],
                         {"url": "https://example.com/j"})
        self.assertEqual(light["j-platform"]["url"],
                         "https://example.com/apply")
        self.assertEqual(light["p-notes"]["salaryNorm"], {"min": 10})
        self.assertEqual(light["p-notes"]["riskAssessment"], {"level": "low"})

    def test_rank_default_diversity_and_stale_sink(self):
        # 镜像 Node 版 v16 默认排序用例：HN 占池 90% 时首屏被平台
        # 多样性惩罚稀释，过期条目沉底。
        now_ms = parse_iso_ms(GENERATED_AT)
        hour = 3_600_000

        def at(offset_hours):
            from datetime import datetime, timezone
            return datetime.fromtimestamp(
                (now_ms - offset_hours * hour) / 1000,
                tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")

        items = [{"id": f"hn-{i}", "kind": "project",
                  "projectPlatform": "Hacker News",
                  "revenueEvidence": "unverified",
                  "publishedAt": at(i + 2), "availability": "listed"}
                 for i in range(90)]
        items += [{"id": f"yt-{i}", "kind": "project",
                   "projectPlatform": "YouTube",
                   "revenueEvidence": "author-claimed",
                   "moneyKeywords": ["副业"],
                   "publishedAt": at(i + 1), "availability": "listed"}
                  for i in range(10)]
        items.append({"id": "old-1", "kind": "project",
                      "projectPlatform": "YouTube", "publishedAt": at(0),
                      "availability": "expired"})
        ranked = rank_default(items, now_ms)
        self.assertEqual(ranked[-1]["id"], "old-1")
        self.assertEqual(ranked[0]["projectPlatform"], "YouTube")
        hn_share_9 = sum(1 for it in ranked[:9]
                         if it["projectPlatform"] == "Hacker News") / 9
        self.assertLessEqual(hn_share_9, 0.67)
        hn_share_50 = sum(1 for it in ranked[:50]
                          if it["projectPlatform"] == "Hacker News") / 50
        self.assertLess(hn_share_50, 0.9)


if __name__ == "__main__":
    unittest.main()
