import gzip
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from subprocess import CalledProcessError, CompletedProcess, DEVNULL
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/sentrybox-events/scripts"))
import events


class TransportTest(unittest.TestCase):
    def setUp(self):
        self.origin = "https://errors.example.org"
        self.token = "A" * 42 + "E"
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        directory = Path(temp.name).resolve()
        directory.chmod(0o700)
        config = directory / "config.json"
        config.write_text(json.dumps({"origin": self.origin}))
        config.chmod(0o600)
        self.token_file = directory / "token"
        self.token_file.write_text(self.token + "\n")
        self.token_file.chmod(0o600)
        mock = patch.object(events, "CONFIG", config)
        mock.start()
        self.addCleanup(mock.stop)

    @patch.object(events.subprocess, "run")
    def test_sends_bearer_only_through_curl_stdin(self, run):
        run.return_value = CompletedProcess([], 0, stdout=b"{}\n200")
        self.assertEqual(events.request(self.origin, "projects"), b"{}")
        self.assertNotIn(self.token, repr(run.call_args.args))
        self.assertEqual(run.call_args.kwargs["input"],
                         f"Authorization: Bearer {self.token}\n".encode("ascii"))
        args = run.call_args.args[0]
        self.assertEqual(args[:2], ["curl", "-q"])
        header = args.index("--header")
        self.assertEqual(args[header + 1], "@-")
        self.assertEqual(args[-1], self.origin + "/api/projects")

    @patch.object(events.subprocess, "run")
    def test_lists_projects(self, run):
        run.return_value = CompletedProcess([], 0, stdout=b'{"items":[{"slug":"shop","enabled":true}]}\n200')
        output = io.StringIO()
        with patch.object(sys, "argv", ["events.py", "projects"]), patch.object(sys, "stdout", output):
            with patch.object(events.os, "umask"):
                events.main()
        self.assertEqual(output.getvalue(), "shop True\n")
        run.assert_called_once()

    @patch.object(events.subprocess, "run")
    def test_export_preserves_binary_response(self, run):
        content = gzip.compress(b'{"environment":"prod"}\n')
        route = "export?project=shop-prod&environment=prod"
        run.return_value = CompletedProcess([], 0, stdout=content + b"\n200")
        self.assertEqual(events.request(self.origin, route), content)
        self.assertEqual(run.call_args.args[0][-1], self.origin + "/api/" + route)

    @patch.object(events.subprocess, "run")
    def test_resolve_sends_origin_and_if_match(self, run):
        run.return_value = CompletedProcess([], 0, stdout=b"{}\n200")
        events.request(self.origin, "issues/7/resolve", '"v1"')
        args = run.call_args.args[0]
        self.assertEqual(args[-1], self.origin + "/api/issues/7/resolve")
        self.assertIn("Origin: " + self.origin, args)
        self.assertIn('If-Match: "v1"', args)
        self.assertIn("Content-Type: application/json", args)
        self.assertEqual(args[args.index("--data") + 1], "{}")
        self.assertEqual(run.call_args.kwargs["input"],
                         f"Authorization: Bearer {self.token}\n".encode("ascii"))

    @patch.object(events.subprocess, "run")
    def test_rejects_nonconfigured_origin_before_curl(self, run):
        with self.assertRaisesRegex(ValueError, "differs from"):
            events.request("https://other.example.org", "projects")
        run.assert_not_called()

    @patch.object(events.subprocess, "run")
    def test_refuses_redirect_without_a_second_request(self, run):
        run.return_value = CompletedProcess([], 0, stdout=b"redirect body\n302")
        with self.assertRaisesRegex(RuntimeError, "^SentryBox redirect refused$"):
            events.request(self.origin, "projects")
        run.assert_called_once()
        self.assertNotIn("--location", run.call_args.args[0])
        self.assertNotIn("-L", run.call_args.args[0])

    @patch.object(events.subprocess, "run")
    def test_does_not_retry_anonymously_on_unauthorized(self, run):
        run.return_value = CompletedProcess([], 0, stdout=self.token.encode("ascii") + b"\n401")
        with self.assertRaisesRegex(RuntimeError, "^HTTP 401\\.") as error:
            events.request(self.origin, "projects")
        self.assertNotIn(self.token, str(error.exception))
        run.assert_called_once()

    @patch.object(events.subprocess, "run")
    def test_sanitizes_curl_failure(self, run):
        run.side_effect = CalledProcessError(35, ["curl"], stderr=self.token.encode("ascii"))
        with self.assertRaisesRegex(RuntimeError, "^SentryBox request failed\\.") as error:
            events.request(self.origin, "projects")
        self.assertNotIn(self.token, str(error.exception))
        self.assertEqual(run.call_args.kwargs["stderr"], DEVNULL)
        run.assert_called_once()

    @patch.object(events.subprocess, "run")
    def test_missing_token_stops_request(self, run):
        self.token_file.unlink()
        with self.assertRaisesRegex(ValueError, "^Cannot read the private SentryBox token file$"):
            events.request(self.origin, "projects")
        run.assert_not_called()

    def test_validates_canonical_token_format(self):
        self.assertEqual(events.read_token(), self.token)
        self.token_file.write_text(self.token)
        self.assertEqual(events.read_token(), self.token)
        for invalid in [self.token + "\n\n", self.token + " ",
                        "A" * 42 + "B", self.token + "\nAuthorization: Bearer other"]:
            with self.subTest(length=len(invalid)):
                self.token_file.write_text(invalid)
                with self.assertRaisesRegex(ValueError, "^Invalid SentryBox token format$"):
                    events.read_token()

    def test_rejects_unsafe_file_and_directory_modes(self):
        self.token_file.chmod(0o640)
        with self.assertRaises(ValueError):
            events.read_token()
        self.token_file.chmod(0o600)
        self.token_file.parent.chmod(0o750)
        with self.assertRaises(ValueError):
            events.read_token()

    def test_rejects_wrong_owner(self):
        with patch.object(events.os, "geteuid", return_value=os.geteuid() + 1):
            with self.assertRaises(ValueError):
                events.read_token()

    def test_rejects_symlink_token_and_directory(self):
        real_file = self.token_file.with_name("real-token")
        self.token_file.rename(real_file)
        self.token_file.symlink_to(real_file)
        with self.assertRaises(ValueError):
            events.read_token()
        self.token_file.unlink()
        real_file.rename(self.token_file)
        directory = self.token_file.parent / "private"
        directory.mkdir(mode=0o700)
        self.token_file.rename(directory / "token")
        alias = directory.with_name("alias")
        alias.symlink_to(directory, target_is_directory=True)
        with patch.object(events, "CONFIG", alias / "config.json"):
            with self.assertRaises(ValueError):
                events.read_token()

    def test_rejects_nonregular_token(self):
        self.token_file.unlink()
        os.mkfifo(self.token_file, mode=0o600)
        with self.assertRaises(ValueError):
            events.read_token()

    @patch.object(events.subprocess, "run")
    def test_reads_atomic_token_replacement_on_next_request(self, run):
        run.return_value = CompletedProcess([], 0, stdout=b"{}\n200")
        events.request(self.origin, "projects")
        replacement = self.token_file.with_name("replacement")
        replacement.write_text("A" * 42 + "I")
        replacement.chmod(0o600)
        replacement.replace(self.token_file)
        events.request(self.origin, "projects")
        self.assertEqual([call.kwargs["input"] for call in run.call_args_list], [
            f"Authorization: Bearer {self.token}\n".encode("ascii"),
            b"Authorization: Bearer " + b"A" * 42 + b"I\n",
        ])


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
