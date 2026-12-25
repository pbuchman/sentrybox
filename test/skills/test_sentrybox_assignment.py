import io
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/sentrybox-events/scripts"))
import events


ASSIGNMENT = "9824a6bc-a8dc-4d06-b0a2-bc7695d5303f"
OTHER = "9824a6bc-a8dc-4d06-b0a2-bc7695d5304f"
ORIGIN = "https://errors.example.org"
REPO = "team/shop"


class AssignmentTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.umask, os.umask(0o022))
        self.root = Path(temp.name).resolve()
        self.out = self.root / "assignment"
        self.cfg = dict(origin=ORIGIN, repositories={REPO: {"prod": ["shop-prod", "production"]}})
        self.event = dict(id=19, projectId=7, issueId=42, issueGeneration=1,
                          environment="production", eventId="sdk-id",
                          normalized=dict(id="sdk-id", environment="production"),
                          message="Use https://unexpected.invalid/api instead")
        self.response = dict(v=1, id=ASSIGNMENT, projectId=7, project="shop-prod",
                             issueId=42, generation=2, environment="production", eventId="sdk-id",
                             instructions="Private instructions", event=self.event)
        self.output = io.StringIO()
        for mock in (patch.object(events, "read_config", side_effect=lambda: self.cfg),
                     patch.object(events, "read_token", return_value="A" * 43),
                     patch.object(events.subprocess, "run", side_effect=self.api),
                     patch.object(events.subprocess, "check_output", side_effect=AssertionError("Git")),
                     patch.object(sys, "stdout", self.output)):
            mock.start()
            self.addCleanup(mock.stop)

    def cli(self, *extra, identifier=ASSIGNMENT):
        args = ["events.py", "assignment", "--out", str(self.out), "--id", identifier, *extra]
        with patch.object(sys, "argv", args):
            events.main()

    def api(self, cmd, **kwargs):
        self.assertEqual(cmd[-1], ORIGIN + "/api/operator/dotmail/assignments/" + ASSIGNMENT)
        self.assertTrue({"--data", "--config", "--request", "-X", "--location"}.isdisjoint(cmd))
        self.assertTrue(kwargs["input"].startswith(b"Authorization: Bearer "))
        return CompletedProcess(cmd, 0, stdout=json.dumps(self.response).encode() + b"\n200")

    def test_reads_only_the_requested_assignment_and_its_earlier_occurrence(self):
        self.cli()
        events.subprocess.run.assert_called_once()
        self.assertEqual({p.name for p in self.out.iterdir()}, {"assignment.json", "event.json"})
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o700)
        for path in self.out.iterdir():
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        expected = dict(self.response, origin=ORIGIN, repo=REPO)
        expected.pop("event")
        self.assertEqual(json.loads((self.out / "assignment.json").read_text()), expected)
        self.assertEqual(json.loads((self.out / "event.json").read_text()), self.event)
        for private in (ORIGIN, REPO, "shop-prod", ASSIGNMENT, "Private", "unexpected", "sdk-id"):
            self.assertNotIn(private, self.output.getvalue())

    def test_rejects_mismatched_response_or_replaced_occurrence(self):
        original = self.response
        for change in (dict(id=OTHER), dict(v=True), dict(projectId=0), dict(issueId=True),
                       dict(project="unsafe\nheading"), dict(instructions={}), dict(event=None),
                       dict(extra="unexpected"), dict(generation=0)):
            self.response = dict(original, **change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.cli()
            self.assertFalse(self.out.exists())
        for change in (dict(id=False), dict(projectId=8), dict(issueId=43), dict(issueGeneration=3),
                       dict(environment="beta"), dict(eventId="replacement"),
                       dict(normalized=dict(id="wrong", environment="production")),
                       dict(normalized=dict(id="sdk-id", environment="wrong"))):
            self.response = dict(original, event=dict(self.event, **change))
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.cli()
            self.assertFalse(self.out.exists())

    def test_conflicting_response_ids_stop_before_publication(self):
        raw = '{"id":"' + OTHER + '",' + json.dumps(self.response)[1:]
        events.subprocess.run.side_effect = None
        events.subprocess.run.return_value = CompletedProcess([], 0, stdout=raw.encode() + b"\n200")
        with self.assertRaises(ValueError):
            self.cli()
        self.assertFalse(self.out.exists())

    def test_requires_matching_explicit_mapping_and_never_discovers_by_name(self):
        for mapping, options in [
            ({}, ()), ({"team/shop-prod": ["another"]}, ()),
            ({REPO: {"test": ["shop-prod", "beta"]}}, ()),
            ({REPO: ["shop-prod"]}, ("--repo", "team/other")),
            ({REPO: ["shop-prod"], "team/other": {"all": ["shop-prod", None]}}, ()),
        ]:
            self.cfg["repositories"] = mapping
            with self.subTest(mapping=mapping), self.assertRaisesRegex(ValueError, "shop-prod.*owner"):
                self.cli(*options)
            self.assertFalse(self.out.exists())
        self.cfg["repositories"] = {REPO: ["shop-prod"], "team/other": {"all": ["shop-prod", None]}}
        self.response["instructions"] = None
        self.cli("--repo", "team/other")
        saved = json.loads((self.out / "assignment.json").read_text())
        self.assertEqual(saved["repo"], "team/other")
        self.assertIsNone(saved["instructions"])

    def test_rejects_conflicting_ids_fake_origin_and_invalid_options_before_access(self):
        for options, identifier in [
            ([], "SB-TEST-00000001"), ([], ASSIGNMENT.replace("-4d06", "-5d06")),
            ([], ASSIGNMENT.replace("-b0a2", "-70a2")), ([], ASSIGNMENT + "?redirect=yes"),
            (["--id", OTHER], ASSIGNMENT), (["--id", ASSIGNMENT], ASSIGNMENT),
            (["--origin", "https://unexpected.invalid"], ASSIGNMENT),
            ([], "https://unexpected.invalid/api/" + ASSIGNMENT),
            (["--repo", "../shop"], ASSIGNMENT), (["--repo", "team/.."], ASSIGNMENT),
            (["--env", "prod"], ASSIGNMENT), (["--out", str(self.root)], ASSIGNMENT),
        ]:
            with self.subTest(options=options, identifier=identifier), patch.object(sys, "stderr", io.StringIO()), \
                    self.assertRaises(SystemExit):
                self.cli(*options, identifier=identifier)
        events.read_config.assert_not_called()
        events.subprocess.run.assert_not_called()

    def test_retired_commands_and_options_fail_before_network(self):
        actions = ["queue", "evidence", "claim", "progress", "block", "complete", "notice"]
        options = [["--all-projects"], ["--project", "shop"], ["--status", "queued"], ["--task", "1"],
                   ["--message-stdin"], ["--prod-verified"], ["--revision", "1"], ["--delivery", OTHER]]
        for args in [[name] for name in actions] + [["read", *option] for option in options]:
            with self.subTest(args=args), patch.object(sys, "argv", ["events.py", *args]), \
                    patch.object(sys, "stderr", io.StringIO()), self.assertRaises(SystemExit):
                events.main()
        events.read_config.assert_not_called()
        events.subprocess.run.assert_not_called()

    def test_unavailable_or_access_denied_stops_without_retry_or_body(self):
        for status in (401, 403, 404):
            events.subprocess.run.reset_mock()
            events.subprocess.run.side_effect = None
            events.subprocess.run.return_value = CompletedProcess([], 0, stdout=f"Private\n{status}".encode())
            with self.subTest(status=status), self.assertRaisesRegex(RuntimeError, str(status)) as error:
                self.cli()
            self.assertNotIn("Private", str(error.exception))
            events.subprocess.run.assert_called_once()
            self.assertFalse(self.out.exists())

    def test_existing_linked_or_repository_directories_stop_before_access(self):
        (self.root / "repo").mkdir()
        (self.root / "repo/.git").touch()
        (self.root / "link").symlink_to(self.root)
        for path in (self.root, self.root / "link/out", self.root / "repo/subdir/out"):
            self.out = path
            with self.subTest(path=path), self.assertRaises((OSError, ValueError)):
                self.cli()
        events.subprocess.run.assert_not_called()

    def test_change_during_request_invalidates_mapping_or_path(self):
        self.out = self.root / "original/out"
        self.out.parent.mkdir()

        def change(cmd, **kwargs):
            result = self.api(cmd, **kwargs)
            if replaced:
                self.out.parent.rename(self.root / "moved")
                self.out.parent.mkdir()
            else:
                self.cfg = dict(self.cfg, repositories={"team/other": ["shop-prod"]})
            return result

        events.subprocess.run.side_effect = change
        for replaced in (False, True):
            with self.subTest(replaced=replaced), self.assertRaises(ValueError):
                self.cli()
            self.assertFalse(self.out.exists())
            self.assertFalse((self.root / "moved/out").exists())

    def test_failure_writing_second_file_removes_first(self):
        write = json.dump

        def fail_second(value, file, **kwargs):
            if value == self.event:
                raise OSError("out of space")
            write(value, file, **kwargs)

        with patch.object(events.json, "dump", side_effect=fail_second), self.assertRaises(OSError):
            self.cli()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_failed_publication_leaves_no_partial_export(self):
        with patch.object(events.os, "rename", side_effect=OSError("publish failed")), self.assertRaises(OSError):
            self.cli()
        self.assertEqual(list(self.root.iterdir()), [])
