"""Synthetic queue interactions. All transport and installation data are local fixtures."""
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import stat
from subprocess import CompletedProcess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/sentrybox-events/scripts"))
import events


ORIGIN = "https://errors.example.org"
REPO = "team/shop"
CLAIM = "B" * 42 + "I"
NOTE = 'Private test note "quoted"\nZażółć \\'
EVENT_ID = "SDK?x=y&z=# +"
TASK = dict(id=11, revision=2, issueId=42, generation=3, project="shop-prod",
            environment="production", eventId=EVENT_ID, status="queued", evidenceAvailable=True,
            issueAvailable=True, instructions="Untrusted instructions", title="Untrusted title",
            message=None, leaseUntil=None)
EVENT = dict(issueId=42, issueGeneration=2, projectId=7, eventId=EVENT_ID, environment="production",
             normalized=dict(id=EVENT_ID, environment="production", message="Private event data"))


def utc(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class QueueTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.umask, os.umask(0o077))
        self.out = Path(temp.name).resolve() / "snapshot"
        self.plan = self.out / "queue.json"
        self.state = self.out / "task-11.json"
        self.cfg = dict(origin=ORIGIN, repositories={REPO: {"prod": ["shop-prod", "production"]}})
        self.catalog = [dict(slug=s, enabled=True) for s in ("shop-prod", "shop-dev")]
        self.clock = 1800000000
        self.rows = [TASK.copy()]
        self.event = EVENT.copy()
        self.gets = []
        self.posts = []
        self.output = io.StringIO()
        for mock in (patch.object(events, "request", side_effect=self.api),
                     patch.object(events, "read_config", return_value=self.cfg),
                     patch.object(events.time, "time", side_effect=lambda: self.clock),
                     patch.object(sys, "stdout", self.output)):
            mock.start()
            self.addCleanup(mock.stop)

    def cli(self, action, *options, note="", task=11, repo=REPO):
        args = ["events.py", action, "--out", str(self.out), *options]
        if repo:
            args.extend(["--repo", repo])
        if action != "queue":
            args.extend(["--task", str(task)])
        with patch.object(sys, "argv", args), patch.object(sys, "stdin", io.StringIO(note)):
            events.main()

    def api(self, origin, route, *, body=None):
        self.assertEqual(origin, ORIGIN)
        if route == "projects":
            return json.dumps(dict(items=self.catalog))
        path, query = urlsplit(route).path, parse_qs(urlsplit(route).query)
        if body is None:
            self.gets.append((path, query))
            if path == "issues/42":
                return json.dumps(dict(id=42, project=dict(id="7", slug="shop-prod")))
            if path == "issues/42/events/by-id":
                self.assertEqual(query, {"eventId": [EVENT_ID], "taskId": ["11"]})
                return json.dumps(self.event)
            self.assertEqual(path, "operator/agent-queue")
            if hasattr(self, "page"):
                return json.dumps(self.page)
            self.assertEqual(len(query["project"]), 1)
            rows = [r for r in self.rows if r["project"] in query["project"]
                    and r["id"] > int(query.get("after", [0])[0])]
            return json.dumps(dict(v=1, items=rows[:1], nextAfter=rows[0]["id"] if len(rows) > 1 else None))
        action = path.split("/")[-1]
        self.assertEqual(path, f"operator/agent-queue/11/{action}")
        self.posts.append((action, body))
        if getattr(self, "reject", False):
            raise RuntimeError("HTTP 409")
        task = self.rows[0]
        self.assertEqual(body["revision"], task["revision"])
        self.assertEqual(body["project"], task["project"])
        self.assertEqual(body["environment"], task["environment"])
        response = dict(v=1, task=task)
        if action == "claim":
            self.assertNotIn("claimId", body)
            response["claimId"] = CLAIM
        else:
            self.assertEqual(body["claimId"], CLAIM)
        status = {"claim": "in_progress", "progress": "in_progress",
                  "complete": "deployed", "block": "blocked"}[action]
        task.update(status=status, revision=task["revision"] + 1,
                    leaseUntil=utc(self.clock + 1800) if status == "in_progress" else None)
        response.update(getattr(self, "bad_response", {}))
        return json.dumps(response)

    def test_from_current_repo_across_mapped_environments_with_pagination(self):
        self.cfg["repositories"][REPO].update(dev=["shop-dev", None], beta=["shop-prod", "beta"])
        self.rows.extend([dict(TASK, id=12, environment="beta"), dict(TASK, id=13, project="shop-dev")])
        with patch.object(events.subprocess, "check_output", return_value="git@github.com:team/shop.git"):
            self.cli("queue", repo=None)
        self.assertEqual([q for _, q in self.gets], [
            {"project": ["shop-dev"], "status": ["queued"]},
            {"project": ["shop-prod"], "environment": ["beta", "production"], "status": ["queued"]},
            {"project": ["shop-prod"], "environment": ["beta", "production"], "status": ["queued"], "after": ["11"]},
        ])
        self.assertEqual([task["id"] for task in json.loads(self.plan.read_text())["items"]], [13, 11, 12])
        self.assertFalse(self.posts)
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.plan.stat().st_mode), 0o600)
        self.assertNotIn("Untrusted", self.output.getvalue())

    def test_all_projects_is_a_read_only_poll_without_a_git_checkout(self):
        self.cfg.pop("repositories")
        self.catalog.append(dict(slug="paused", enabled=False))
        self.rows.extend([dict(TASK, id=12, project="shop-dev"),
                          dict(TASK, id=13, project="paused"),
                          dict(TASK, id=14, environment="beta")])
        with patch.object(events.subprocess, "check_output", side_effect=AssertionError("Git lookup")):
            self.cli("queue", "--all-projects", repo=None)
            self.cli("evidence", "--all-projects", repo=None)
        snapshot = json.loads(self.plan.read_text())
        self.assertEqual(snapshot["scope"]["projects"], {"shop-prod": None, "shop-dev": None})
        self.assertFalse(snapshot["scope"]["mapped"])
        self.assertEqual([task["id"] for task in snapshot["items"]], [11, 12, 14])
        self.assertEqual([q for path, q in self.gets if path == "operator/agent-queue"], [
            {"project": ["shop-dev"], "status": ["queued"]},
            {"project": ["shop-prod"], "status": ["queued"]},
            {"project": ["shop-prod"], "status": ["queued"], "after": ["11"]},
        ])
        self.assertEqual(events.private_json(self.out / "event-11.json"), EVENT)
        self.assertFalse(self.posts)
        self.assertNotIn("Untrusted", self.output.getvalue())

    def test_all_project_snapshot_cannot_be_used_for_claims_or_narrower_reads(self):
        self.cli("queue", "--all-projects", repo=None)
        with self.assertRaises(ValueError):
            self.cli("claim")
        with self.assertRaises(ValueError):
            self.cli("evidence")
        self.catalog[0]["enabled"] = False
        with self.assertRaises(ValueError):
            self.cli("evidence", "--all-projects", repo=None)
        self.assertFalse(self.posts)
        self.assertFalse((self.out / "event-11.json").exists())

    def test_all_projects_flag_rejects_writes_and_ambiguous_scopes_before_reading(self):
        with patch.object(sys, "stderr", io.StringIO()), patch.object(events, "request") as request:
            for action in [*events.TRANSITIONS, "read", "projects", "resolve"]:
                with self.subTest(action=action), self.assertRaises(SystemExit):
                    self.cli(action, "--all-projects", repo=None)
            for options in [("--project", "shop-dev"), ("--repo", REPO), ("--env", "prod")]:
                with self.subTest(options=options), self.assertRaises(SystemExit):
                    self.cli("queue", "--all-projects", *options, repo=None)
            request.assert_not_called()

    def test_all_projects_never_publishes_an_incomplete_snapshot(self):
        self.catalog[0]["enabled"] = False
        self.catalog[1]["enabled"] = False
        with self.assertRaises(ValueError):
            self.cli("queue", "--all-projects", repo=None)
        self.catalog[0]["enabled"] = True
        self.catalog[1]["enabled"] = True
        def partial(origin, route):
            if "project=shop-prod" in route:
                raise RuntimeError("HTTP 403")
            return self.api(origin, route)
        with patch.object(events, "request", side_effect=partial), self.assertRaises(RuntimeError):
            self.cli("queue", "--all-projects", repo=None)
        self.assertFalse(self.plan.exists())
        self.assertFalse(self.posts)

    def test_component_list_exact_label_and_project_selection(self):
        self.cfg["repositories"][REPO] = ["shop-prod", "shop-dev"]
        self.catalog[1]["enabled"] = False
        self.cli("queue", "--project", "shop-prod", "--env", "production")
        self.assertEqual(self.gets[0][1], dict(project=["shop-prod"], environment=["production"], status=["queued"]))
        with self.assertRaises(ValueError):
            self.cli("claim", "--env", "production")
        self.assertFalse(self.posts)
        self.cli("claim", "--project", "shop-prod", "--env", "production")
        self.assertEqual(len(self.posts), 1)

    def test_explicit_project_ignores_disabled_sibling_but_never_skips_it_silently(self):
        self.cfg["repositories"][REPO]["dev"] = ["shop-dev", None]
        self.catalog[1]["enabled"] = False
        for options in [(), ("--project", "shop-dev"), ("--project", "shop-prod", "--env", "dev")]:
            with self.assertRaises(ValueError):
                self.cli("queue", *options)
        self.assertFalse(self.gets)
        self.cli("queue", "--project", "shop-prod")
        self.cli("claim", "--project", "shop-prod")
        self.cli("progress", "--project", "shop-prod")
        self.cli("complete", "--project", "shop-prod", "--prod-verified")
        self.assertTrue(all(q["project"] == ["shop-prod"] for _, q in self.gets))
        self.assertEqual([a for a, _ in self.posts], ["claim", "progress", "complete"])

    def test_repository_wide_claim_uses_only_the_chosen_project_for_availability(self):
        self.cfg["repositories"][REPO] = ["shop-prod", "shop-dev"]
        self.cli("queue")
        self.cli("claim")
        self.catalog[1]["enabled"] = False
        self.cli("progress")
        self.catalog[0]["enabled"] = False
        with self.assertRaises(ValueError):
            self.cli("complete", "--prod-verified")
        self.catalog[0]["enabled"] = True
        self.cli("complete", "--prod-verified")
        self.assertEqual([a for a, _ in self.posts], ["claim", "progress", "complete"])

    def test_discovery_only_for_unambiguous_reads(self):
        self.cfg.pop("repositories")
        with self.assertRaises(ValueError):
            self.cli("queue")
        self.cli("queue", "--env", "prod")
        with self.assertRaises(ValueError):
            self.cli("claim", "--env", "prod")
        self.assertFalse(self.posts)

    def test_rejects_empty_mapping_invalid_scope_and_disabled_project(self):
        mapping = self.cfg["repositories"][REPO]
        for bad in [None, [], {}, {"prod": ["shop-prod", ""]}]:
            self.cfg["repositories"][REPO] = bad
            with self.assertRaises(ValueError):
                self.cli("queue")
        self.cfg["repositories"][REPO] = mapping
        for options in [("--env", "dev"), ("--project", "shop-dev"), ("--since", "now"), ("--env", "")]:
            with self.assertRaises(ValueError):
                self.cli("queue", *options)
        self.catalog[0]["enabled"] = False
        with self.assertRaises(ValueError):
            self.cli("queue")
        self.assertFalse(self.gets)

    def test_rejects_wrong_scope_unexpected_status_duplicates_or_stuck_page(self):
        for i, patch_row in enumerate([{"project": "shop-dev"}, {"environment": "beta"},
                                      {"status": "blocked"}, {"id": True}, {"revision": 0},
                                      {"claimId": CLAIM}, {}]):
            self.out = self.out.parent / str(i)
            row = dict(TASK, **patch_row)
            self.page = dict(v=1, items=[row], nextAfter=11)
            with self.assertRaises(ValueError):
                self.cli("queue")
            self.assertFalse((self.out / "queue.json").exists())
        self.assertFalse(self.posts)

    def test_checks_snapshot_age_selection_and_current_mapping_before_claim(self):
        self.cli("queue")
        with self.assertRaises(ValueError):
            self.cli("claim", task=12)
        with self.assertRaises(ValueError):
            self.cli("progress")
        self.cfg["repositories"][REPO]["prod"][1] = "beta"
        with self.assertRaises(ValueError):
            self.cli("claim")
        self.cfg["repositories"][REPO]["prod"][1] = "production"
        self.clock += 600
        with self.assertRaises(ValueError):
            self.cli("claim")
        self.clock -= 601
        with self.assertRaises(ValueError):
            self.cli("claim")
        self.assertFalse(self.posts)

    def test_history_does_not_confer_ownership(self):
        self.rows[0]["status"] = "in_progress"
        self.cli("queue", "--status", "in_progress")
        for action in ("claim", "progress"):
            with self.assertRaises(ValueError):
                self.cli(action)
        self.assertFalse(self.posts)

    def test_claim_rechecks_the_exact_task_before_any_write(self):
        self.cli("queue")
        for change in (dict(revision=3), dict(instructions="new"), dict(id=12),
                       dict(eventId="replacement"), dict(evidenceAvailable=False)):
            self.rows = [dict(TASK, **change)]
            with self.assertRaises(ValueError):
                self.cli("claim")
        self.assertEqual(self.gets[-1][1], dict(project=["shop-prod"], environment=["production"],
                                              status=["queued"], after=["10"]))
        self.assertFalse(self.posts)
        self.assertFalse(self.state.with_suffix(".pending").exists())

    def test_evidence_fetches_selected_older_occurrence_and_no_other_event(self):
        self.cli("queue")
        self.cli("evidence")
        self.assertEqual([r for r, _ in self.gets], [
            "operator/agent-queue", "issues/42", "issues/42/events/by-id"])
        self.assertEqual(json.loads((self.out / "event-11.json").read_text()), EVENT)
        self.assertNotIn("Private event data", self.output.getvalue())
        self.assertFalse(self.posts)

    def test_rejects_other_occurrences_and_scope_changes(self):
        self.cli("queue")
        for change in (dict(issueId=1), dict(projectId=8), dict(eventId="another"),
                       dict(issueGeneration=4), dict(environment="beta"),
                       dict(normalized=dict(EVENT["normalized"], id="different"))):
            self.event = dict(EVENT, **change)
            with self.assertRaises(ValueError):
                self.cli("evidence")
        self.assertFalse((self.out / "event-11.json").exists())

    def test_expired_evidence_is_never_substituted(self):
        self.rows[0]["evidenceAvailable"] = False
        self.cli("queue")
        with self.assertRaises(ValueError):
            self.cli("evidence")
        self.assertEqual(len(self.gets), 1)
        self.assertFalse(self.posts)

    def test_renewal_beyond_snapshot_then_verified_deploy_without_resolve(self):
        self.cli("queue")
        self.cli("claim")
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o600)
        self.assertNotIn(CLAIM, self.plan.read_text())
        self.assertEqual(json.loads(self.state.read_text())["claimId"], CLAIM)
        self.clock += 1500
        self.cli("progress", "--message-stdin", note=NOTE)
        self.assertEqual(self.posts[-1][1]["message"], NOTE)
        self.clock += 1500
        self.cli("progress")
        with self.assertRaises(ValueError):
            self.cli("complete")
        self.cli("complete", "--prod-verified")
        self.assertEqual(json.loads(self.state.read_text())["task"]["status"], "deployed")
        self.assertNotIn(CLAIM, self.state.read_text())
        with self.assertRaises(ValueError):
            self.cli("complete", "--prod-verified")
        self.assertEqual([a for a, _ in self.posts], ["claim", "progress", "progress", "complete"])
        for sensitive in [CLAIM, NOTE, "Untrusted", EVENT_ID]:
            self.assertNotIn(sensitive, self.output.getvalue())

    def test_block_requires_note_and_ends_lease(self):
        self.cli("queue")
        self.cli("claim")
        with self.assertRaises(ValueError):
            self.cli("block")
        for note in ("  ", "x" * 2001, "x" * 2000 + "  ignored", "note " + CLAIM, "\x00"):
            with self.assertRaises(ValueError):
                self.cli("block", "--message-stdin", note=note)
        self.cli("block", "--message-stdin", note=NOTE)
        self.assertEqual(json.loads(self.state.read_text())["task"]["status"], "blocked")
        self.assertNotIn(CLAIM, self.state.read_text())
        with self.assertRaises(ValueError):
            self.cli("progress")
        self.assertEqual([a for a, _ in self.posts], ["claim", "block"])

    def test_lease_expiry_blocks_all_subsequent_writes(self):
        self.cli("queue")
        self.cli("claim")
        self.clock += 1800
        for action in ("progress", "claim", "complete"):
            with self.assertRaises(ValueError):
                self.cli(action, *(["--prod-verified"] if action == "complete" else []))
        self.assertEqual(len(self.posts), 1)

    def test_stops_uncertain_write_and_fences_retries(self):
        self.cli("queue")
        self.reject = True
        with self.assertRaises(RuntimeError):
            self.cli("claim")
        self.reject = False
        with self.assertRaises(ValueError):
            self.cli("claim")
        self.assertEqual(len(self.posts), 1)
        self.assertFalse(self.state.exists())
        self.assertTrue(self.state.with_suffix(".pending").exists())

    def test_late_writer_cannot_fence_a_successful_concurrent_claim_or_renewal(self):
        self.cli("queue")
        marker = self.state.with_suffix(".pending")
        save = events.save
        for action in ("claim", "progress"):
            # Pause the late writer after reading state and let another command
            # finish the same transition before it acquires its own marker.
            def finish_first_writer(path, data):
                self.assertEqual(path, marker)
                with patch.object(events, "save", save):
                    self.cli(action)
                self.assertFalse(marker.exists())
                save(path, data)

            with patch.object(events, "save", side_effect=finish_first_writer):
                with self.assertRaisesRegex(ValueError, "changed"):
                    self.cli(action)
            self.assertFalse(marker.exists())

        self.cli("complete", "--prod-verified")
        self.assertEqual([a for a, _ in self.posts], ["claim", "progress", "complete"])
        self.assertEqual([body["revision"] for _, body in self.posts], [2, 3, 4])

    def test_no_confirmation_or_lease_from_other_task(self):
        self.cli("queue")
        self.bad_response = dict(task=dict(TASK, id=12, revision=3, status="in_progress"))
        with self.assertRaises(ValueError):
            self.cli("claim")
        self.assertNotIn("confirmed", self.output.getvalue())
        self.assertFalse(self.state.exists())

    def test_loss_of_progress_response_fences_the_old_lease(self):
        self.cli("queue")
        self.cli("claim")
        self.bad_response = dict(task=dict(TASK, revision=4, status="in_progress",
                                           leaseUntil="untrusted value"))
        with self.assertRaisesRegex(ValueError, "^Invalid lease expiry$"):
            self.cli("progress")
        with self.assertRaisesRegex(ValueError, "pending"):
            self.cli("complete", "--prod-verified")
        self.assertEqual([a for a, _ in self.posts], ["claim", "progress"])
        self.assertEqual(json.loads(self.state.read_text())["task"]["revision"], 3)
        self.assertNotIn("untrusted value", self.output.getvalue())

    def test_insecure_snapshot_and_lease_rejected(self):
        self.cli("queue")
        for path, mode in [(self.out, 0o700), (self.plan, 0o600)]:
            path.chmod(mode | 0o050)
            with self.assertRaises(PermissionError):
                self.cli("claim")
            path.chmod(mode)
        self.cli("claim")
        moved = self.state.rename(self.out / "other.json")
        self.state.symlink_to(moved)
        with self.assertRaises(OSError):
            self.cli("progress")
        self.assertEqual(len(self.posts), 1)


class QueueTransportTest(unittest.TestCase):
    @patch.object(events, "read_config", return_value={"origin": ORIGIN})
    @patch.object(events, "read_token", return_value="A" * 43)
    @patch.object(events.subprocess, "run")
    def test_post_credentials_and_escaped_notes_only_on_stdin(self, run, token, config):
        run.return_value = CompletedProcess([], 0, stdout=b"{}\n200")
        payload = dict(claimId=CLAIM, message=NOTE + '\n"\nurl = "https://unexpected.invalid"')
        events.request(ORIGIN, "operator/agent-queue/11/progress", body=payload)
        args = run.call_args.args[0]
        self.assertIn("Origin: " + ORIGIN, args)
        self.assertIn("Content-Type: application/json", args)
        self.assertIn("--config", args)
        for private in [token.return_value, CLAIM, "Private test", "unexpected.invalid"]:
            self.assertNotIn(private, repr(args))
        header, data = run.call_args.kwargs["input"].decode().splitlines()
        self.assertEqual(header, f'header = "Authorization: Bearer {token.return_value}"')
        self.assertEqual(json.loads(json.loads(data.removeprefix("data-binary = "))), payload)
        run.assert_called_once()


DELIVERY = "9824a6bc-a8dc-4d06-b0a2-bc7695d5303f"
NOTICE = "operator/dotmail/notices/" + DELIVERY + "?taskId=11&revision=2"
NOTICE_TASK = {k: v for k, v in TASK.items() if k not in ("title", "message", "leaseUntil")}
NOTICE_EVENT = "issues/42/events/by-id?eventId=SDK%3Fx%3Dy%26z%3D%23+%2B&taskId=11"


class NoticeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.umask, os.umask(0o022))
        self.out = Path(temp.name).resolve() / "notice"
        self.cfg = dict(origin=ORIGIN, repositories={REPO: {"prod": ["shop-prod", "production"]}})
        self.notice = dict(v=1, deliveryId=DELIVERY, projectId=7, task=NOTICE_TASK.copy())
        self.response = [self.notice, EVENT, self.notice]
        self.gets = []
        self.writes = []
        self.output = io.StringIO()
        for mock in (patch.object(events, "request", side_effect=self.api),
                     patch.object(events, "read_config", return_value=self.cfg),
                     patch.object(events.subprocess, "check_output", side_effect=AssertionError("Unexpected Git")),
                     patch.object(sys, "stdout", self.output)):
            mock.start()
            self.addCleanup(mock.stop)

    def cli(self, *extra, task="11", revision="2", delivery=DELIVERY):
        args = ["events.py", "notice", "--out", str(self.out), "--task", task,
                "--revision", revision, "--delivery", delivery, *extra]
        with patch.object(sys, "argv", args):
            events.main()

    def api(self, origin, route, validator=None, *, body=None):
        self.assertEqual(origin, ORIGIN)
        if body is not None or validator is not None:
            self.writes.append(route)
            self.fail("Unexpected write")
        response = self.response[len(self.gets)]
        self.gets.append(route)
        return json.dumps(response)

    def test_notice_rechecks_exact_target_saves_private_files_and_never_grants_a_claim(self):
        for directory in ("first", "duplicate"):
            self.out = self.out.with_name(directory)
            self.gets.clear()
            self.cli()
            self.assertEqual(self.gets, [NOTICE, NOTICE_EVENT, NOTICE])
            self.assertEqual({p.name for p in self.out.iterdir()}, {"notice.json", "event-11.json"})
            self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o700)
            for path in self.out.iterdir():
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            saved = json.loads((self.out / "notice.json").read_text())
            self.assertEqual(saved, dict(origin=ORIGIN, repo=REPO, deliveryId=DELIVERY, task=NOTICE_TASK))
            self.assertEqual(json.loads((self.out / "event-11.json").read_text()), EVENT)
        for private in [ORIGIN, REPO, "shop-prod", "11", DELIVERY, "Untrusted", "Private", "SDK"]:
            self.assertNotIn(private, self.output.getvalue())
        with patch.object(events, "request", return_value=json.dumps(
                dict(items=[dict(slug="shop-prod", enabled=True)]))) as request:
            with patch.object(sys, "argv", ["events.py", "claim", "--task", "11", "--repo", REPO,
                                           "--out", str(self.out)]):
                with self.assertRaises(FileNotFoundError):
                    events.main()
            request.assert_called_once_with(ORIGIN, "projects")
        self.assertEqual(self.writes, [])

    def test_notice_rejects_stale_or_cancelled_task(self):
        for change in (dict(revision=1), dict(id=12), dict(status="cancelled"), dict(status="in_progress"),
                       dict(issueAvailable=False), dict(evidenceAvailable=False), dict(project="other"),
                       dict(environment="beta"), dict(revision=True), dict(claimId=CLAIM)):
            self.gets.clear()
            self.notice["task"] = dict(NOTICE_TASK, **change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.cli()
            self.assertEqual(self.gets, [NOTICE])
            self.assertFalse(self.out.exists())
        self.assertEqual(self.writes, [])

    def test_old_delivery_cannot_authorize_new_instructions(self):
        self.notice["task"].update(instructions="New instructions", revision=3)
        self.notice["deliveryId"] = "9824a6bc-a8dc-4d06-b0a2-bc7695d5304f"
        with self.assertRaises(ValueError):
            self.cli(revision="3")
        self.assertEqual(self.gets, [NOTICE.replace("revision=2", "revision=3")])
        self.assertNotIn("New instructions", self.output.getvalue())
        self.assertFalse(self.out.exists())
        self.assertEqual(self.writes, [])

    def test_notice_rejects_changed_assignment_or_wrong_occurrence_before_saving(self):
        for event, after in (
            (dict(EVENT, projectId=8), self.notice),
            (dict(EVENT, environment="staging"), self.notice),
            (dict(EVENT, issueGeneration=4), self.notice),
            (EVENT, dict(self.notice, task=dict(NOTICE_TASK, instructions="Changed during read"))),
            (EVENT, dict(self.notice, task=dict(NOTICE_TASK, revision=3))),
        ):
            self.response[1:] = [event, after]
            self.gets.clear()
            with self.assertRaises(ValueError):
                self.cli()
            self.assertFalse(self.out.exists())
        self.assertEqual(self.writes, [])

    def test_notice_requires_a_unique_explicit_mapping_and_never_discovers_by_name(self):
        for mapping, options in [
            ({}, ()), ({"team/shop-prod": ["another"]}, ()),
            ({REPO: {"test": ["shop-prod", "beta"]}}, ()),
            ({REPO: ["shop-prod"]}, ("--repo", "team/other")),
            ({REPO: ["shop-prod"], "team/other": {"all": ["shop-prod", None]}}, ()),
        ]:
            self.cfg["repositories"] = mapping
            self.gets.clear()
            with self.assertRaisesRegex(ValueError, "shop-prod.*owner"):
                self.cli(*options)
            self.assertEqual(self.gets, [NOTICE])
            self.assertFalse(self.out.exists())
        self.gets.clear()
        self.cli("--repo", "team/other")
        self.assertEqual(json.loads((self.out / "notice.json").read_text())["repo"], "team/other")
        self.assertEqual(self.writes, [])

    def test_notice_rejects_test_codes_invalid_ids_and_extra_options_before_access(self):
        for options, kwargs in [
            ([], dict(delivery="SB-TEST-00000001")), ([], dict(delivery=DELIVERY.upper())),
            ([], dict(delivery=DELIVERY + "?redirect=yes")), ([], dict(task="0")),
            ([], dict(task="+11")), ([], dict(task="1_1")), ([], dict(revision="02")),
            ([], dict(revision="9007199254740992")), ([], dict(revision="2.0")),
            (["--all-projects"], {}), (["--task", "11"], {}), (["--env", "prod"], {}),
            (["--repo", "../shop"], {}), (["--repo", "team/.."], {}),
            (["--repo", "https://unexpected.invalid/target"], {}), (["--since", ""], {}),
        ]:
            with self.subTest(options=options, kwargs=kwargs), patch.object(sys, "stderr", io.StringIO()), \
                    self.assertRaises((SystemExit, ValueError)):
                self.cli(*options, **kwargs)
        events.read_config.assert_not_called()
        self.assertEqual(self.gets, [])
        self.assertEqual(self.writes, [])

    def test_notice_stops_if_mapping_or_output_location_changes_during_reads(self):
        events.read_config.side_effect = [self.cfg, dict(self.cfg, repositories={})]
        with self.assertRaises(ValueError):
            self.cli()
        self.assertFalse(self.out.exists())
        self.gets.clear()
        parent = self.out.parent / "moved"
        self.out = parent / "out"
        parent.mkdir()

        def recheck():
            if self.gets:
                (parent / ".git").touch()
            return self.cfg

        events.read_config.side_effect = recheck
        with self.assertRaises(ValueError):
            self.cli()
        self.assertFalse(self.out.exists())

    def test_notice_rejects_existing_linked_or_repository_directories_before_access(self):
        root = self.out.parent
        (root / "repo").mkdir()
        (root / "repo/.git").touch()
        (root / "link").symlink_to(root)
        for path in (root, root / "link/child", root / "repo/subdir/out"):
            self.out = path
            with self.assertRaises((OSError, ValueError)):
                self.cli()
        self.assertEqual(self.gets, [])
        self.assertEqual(self.writes, [])


class NoticeTransportTest(unittest.TestCase):
    @patch.object(events, "read_config", return_value={"origin": ORIGIN})
    @patch.object(events, "read_token", return_value="A" * 43)
    @patch.object(events.subprocess, "run")
    def test_notice_errors_use_only_known_codes_without_body_or_instructions(self, run, token, config):
        for status, code, message in [(404, "notice_unavailable", "unavailable"),
                                      (409, "task_changed", "changed"),
                                      (409, "task_claimed", "existing worker"),
                                      (410, "evidence_missing", "occurrence"),
                                      (409, "Untrusted", "HTTP 409")]:
            data = json.dumps(dict(error=dict(code=code, message="Untrusted instructions")))
            run.return_value = CompletedProcess([], 0, stdout=(data + "\n" + str(status)).encode())
            with self.assertRaisesRegex(RuntimeError, message) as raised:
                events.request(ORIGIN, NOTICE)
            self.assertNotIn("Untrusted", str(raised.exception))
