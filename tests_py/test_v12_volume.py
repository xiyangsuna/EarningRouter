"""v0.12 量级与分片单测。"""
import json
import unittest
from pathlib import Path

from earningrouter.build_data import merge_shards, split_static_catalog
from earningrouter.rotation import rotate_slice
from earningrouter.signals import TELEGRAM_CHANNELS, YOUTUBE_CHANNELS

DATA = Path(__file__).resolve().parent.parent / "earningrouter" / "data"


class VolumeRegistries(unittest.TestCase):
    def test_registries_expanded(self):
        self.assertGreaterEqual(len(YOUTUBE_CHANNELS), 50)
        self.assertGreaterEqual(len(TELEGRAM_CHANNELS), 30)
        ats = json.loads((DATA / "ats_companies.json").read_text("utf-8"))
        self.assertGreaterEqual(len(ats["companies"]), 200)
        routes = json.loads((DATA / "rsshub_routes.json").read_text("utf-8"))
        self.assertGreaterEqual(len(routes["routes"]), 100)
        projects = json.loads((DATA / "projects.json").read_text("utf-8"))
        x = [p for p in projects["projects"] if p["platform"] == "X"]
        self.assertGreaterEqual(len(x), 120)
        feeds = json.loads((DATA / "blog_feeds.json").read_text("utf-8"))
        self.assertGreaterEqual(len(feeds["feeds"]), 30)

    def test_rotation(self):
        subset, info = rotate_slice(list(range(100)), 30, slot=1)
        self.assertEqual(subset, list(range(30, 60)))
        self.assertTrue(info["rotated"])
        subset, info = rotate_slice([1, 2], 30, slot=1)
        self.assertFalse(info["rotated"])


class Sharding(unittest.TestCase):
    def test_split_and_merge(self):
        items = ([{"id": f"job-{i}", "kind": "job", "description": "d"}
                  for i in range(6000)]
                 + [{"id": "p1", "kind": "project", "description": "d"},
                    {"id": "s1", "kind": "signal", "description": "d"}])
        data = {"items": items, "archived": [{"id": "a1", "kind": "job"}],
                "generatedAt": "2026-12-13T00:00:00.000Z"}
        index, payload = split_static_catalog(data)
        self.assertEqual([it["kind"] for it in index["items"]], ["project"])
        self.assertEqual(sum(s["count"] for s in index["shards"]), 6002)
        merged = merge_shards(index, list(payload["shards"].values()))
        self.assertEqual(len(merged["items"]), 6002)
        self.assertEqual(len(merged["archived"]), 1)
        self.assertEqual(len(payload["detailShards"]), 8)


if __name__ == "__main__":
    unittest.main()
