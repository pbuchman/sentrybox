import gzip
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/sentrybox-events/scripts"))
import events


class EventsTest(unittest.TestCase):
    def setUp(self):
        self.open = True
        self.writes = []
        self.tag = '"v1"'
        self.count = 1
        self.origin = "https://errors.example.org"
        self.scopes = [("shop-prod", "prod")]
        self.repo = "team/shop"
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / "snapshot"
        mock = patch.object(events, "request", side_effect=self.api)
        mock.start()
        self.addCleanup(mock.stop)

    def api(self, origin, route, validator=None):
        self.assertEqual(origin, self.origin)
        issue = dict(id=7, project=dict(slug="shop-prod"), title="error", count=self.count,
                     matchingCount=1, lastReceivedAt="now", validator=self.tag,
                     status="unresolved" if self.open else "resolved")
        if route.startswith("operator/issues?"):
            self.assertIn("project=shop-prod", route)
            self.assertIn("environment=prod", route)
            return json.dumps(dict(items=[issue] if self.open else [], asOf="now", nextCursor=None))
        if route.startswith("export?"):
            self.assertIn("environment=prod", route)
            raw = b'{"environment":"prod"}\n'
            return raw if getattr(self, "plain", False) else gzip.compress(raw)
        if route == "issues/7":
            return json.dumps(issue)
        self.assertEqual(route, "issues/7/resolve")
        self.assertEqual(validator, self.tag)
        self.writes.append(route)
        self.open = False
        return b"{}"

    def read(self):
        events.snapshot(self.origin, self.repo, self.scopes, None, None, self.folder)
        self.assertFalse(self.writes)
        return json.loads((self.folder / "plan.json").read_text())

    def apply(self, plan):
        events.resolve(self.origin, self.repo, self.scopes, plan, None)

    def test_plain_export_has_the_same_local_format(self):
        self.plain = True
        self.read()
        content = gzip.decompress((self.folder / "0.ndjson.gz").read_bytes())
        self.assertEqual(json.loads(content), {"environment": "prod"})

    def test_repeat_is_read_only(self):
        plan = self.read()
        self.apply(plan)
        self.apply(plan)
        self.assertEqual(len(self.writes), 1)

    def test_new_occurrence_blocks_write(self):
        plan = self.read()
        self.tag = '"v2"'
        with self.assertRaises(ValueError):
            self.apply(plan)
        self.assertFalse(self.writes)

    def test_partial_group_is_not_resolvable(self):
        self.count = 2
        with self.assertRaises(ValueError):
            self.apply(self.read())
        self.assertFalse(self.writes)

    def test_environment_and_whole_repository(self):
        catalog = [dict(slug=s, enabled=True) for s in ["shop-dev", "shop-prod", "other"]]
        mappings = {self.repo: {"dev": ["shop-dev", "staging"], "prod": ["shop-prod", "prod"]}}
        self.assertEqual(events.targets(self.repo, None, catalog, mappings),
                         [("shop-dev", "staging"), *self.scopes])
        self.assertEqual(events.targets(self.repo, "prod", catalog, mappings), self.scopes)
        with self.assertRaises(ValueError):
            events.targets(self.repo, "missing", catalog, mappings)
