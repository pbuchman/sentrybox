"""Exercise the portable checker against synthetic projects outside the checkout."""

import json
import runpy
import tempfile
import unittest
from pathlib import Path


KIT = Path(__file__).resolve().parents[2] / "skills" / "adopt-material-3"
check = runpy.run_path(str(KIT / "scripts" / "check_inventory.py"))["check"]


class InventoryTest(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name) / "product"
        self.data = json.loads((KIT / "assets" / "inventory.json").read_text())
        for client in self.data["clients"].values():
            for source in client["templates"].values():
                self.write(source, "shared layout")
        for view in self.data["views"]:
            self.write(view["source"], "synthetic screen")
            self.write(view["test"], view["journey"])

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def test_complete_requires_all_clients(self):
        self.assertEqual(check(self.root, self.data), (2, 2, 2))
        for row in self.data["views"]:
            with self.assertRaisesRegex(ValueError, "Unverified"):
                check(self.root, self.data, complete=True)
            row["stage"] = "verified"
        self.assertEqual(check(self.root, self.data, complete=True), (2, 2, 0))

    def test_discovers_omitted_nested_pages_and_stale_cases(self):
        source = self.write("web/pages/dispatch/New.tsx", "New")
        with self.assertRaisesRegex(ValueError, "Unmapped source"):
            check(self.root, self.data)
        source.unlink()
        view = self.data["views"][1]
        self.write(view["test"], "another journey")
        with self.assertRaisesRegex(ValueError, "Missing journey"):
            check(self.root, self.data)

    def test_absent_test_needs_a_gap_and_blocks_completion(self):
        view = self.data["views"][0]
        del view["test"], view["journey"]
        with self.assertRaisesRegex(ValueError, "absent test"):
            check(self.root, self.data)
        view["gap"] = "No offline controller yet"
        self.assertEqual(check(self.root, self.data)[2], 2)
        view["stage"] = "verified"
        with self.assertRaisesRegex(ValueError, "path"):
            check(self.root, self.data)

    def test_product_without_templates_can_start_but_cannot_claim_completion(self):
        view = self.data["views"][0]
        self.data["clients"]["web"]["templates"] = {}
        del view["template"]
        with self.assertRaisesRegex(ValueError, "absent template"):
            check(self.root, self.data)
        view["gap"] = "One inline list. No template yet."
        self.assertEqual(check(self.root, self.data), (2, 2, 2))
        for stage in ("migrated", "verified"):
            view["stage"] = stage
            with self.assertRaisesRegex(ValueError, "template"):
                check(self.root, self.data)
        self.data["clients"]["web"]["templates"]["List"] = "web/ui/Collection.tsx"
        view["template"] = "List"
        with self.assertRaisesRegex(ValueError, "Unresolved gap"):
            check(self.root, self.data)
        del view["gap"]
        self.assertEqual(check(self.root, self.data), (2, 2, 1))

    def test_missing_test_cannot_claim_a_journey(self):
        view = self.data["views"][0]
        del view["test"]
        view["gap"] = "No test"
        with self.assertRaisesRegex(ValueError, "journey without a test"):
            check(self.root, self.data)

    def test_inventory_cannot_read_sibling_files(self):
        outside = self.root.parent / "other-project"
        outside.write_text("unrelated", encoding="utf-8")
        (self.root / "elsewhere").symlink_to(outside)
        for path in ["../other-project", str(outside), "elsewhere"]:
            with self.subTest(path=path):
                self.data["views"][0]["test"] = path
                with self.assertRaisesRegex(ValueError, "Unsafe path|leaves project"):
                    check(self.root, self.data)

    def test_guards_duplicates_unknown_templates_and_empty_discovery(self):
        web = self.data["views"][0]
        self.data["views"].append(dict(web))
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            check(self.root, self.data)
        self.data["views"].pop()
        web["template"] = "Unregistered"
        with self.assertRaisesRegex(ValueError, "Unknown template"):
            check(self.root, self.data)
        self.data["clients"]["web"]["sources"] = ["missing/*"]
        with self.assertRaisesRegex(ValueError, "No files matched"):
            check(self.root, self.data)
