"""Private operator API client. Requires Python 3.9+ and curl."""
import argparse
import collections
from contextlib import contextmanager
from datetime import datetime, timezone
import gzip
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlencode

CONFIG = Path.home() / ".config/sentrybox-events/config.json"
# Match the server's canonical unpadded base64url encoding of 32 bytes.
SECRET_PATTERN = r"[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]"
TOKEN_PATTERN = SECRET_PATTERN.encode("ascii") + rb"\n?"
NOTICE_PATH = "operator/dotmail/notices/"
NOTICE_ERRORS = {
    (b"404", "notice_unavailable"): "Notice or target unavailable. Check the assignment with the owner.",
    (b"409", "task_changed"): "Assignment changed. Discard this notice.",
    (b"409", "task_claimed"): "Task already claimed. Check with the existing worker.",
    (b"410", "evidence_missing"): "Selected occurrence unavailable. Do not substitute another event.",
}


@contextmanager
def open_private_file(path, *, exact_mode=None):
    directory = path.parent
    if directory.resolve(strict=True) != directory:
        raise PermissionError("Expected a configuration directory without symlinks")
    owner = os.geteuid()
    directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        directory_info = os.fstat(directory_fd)
        if directory_info.st_uid != owner or stat.S_IMODE(directory_info.st_mode) != 0o700:
            raise PermissionError("Expected an owner-only configuration directory")
        flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
        fd = os.open(path.name, flags, dir_fd=directory_fd)
        try:
            info = os.fstat(fd)
            mode = stat.S_IMODE(info.st_mode)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != owner or info.st_nlink != 1
                    or mode & 0o077 or (exact_mode is not None and mode != exact_mode)):
                raise PermissionError("Expected an owner-only configuration file")
            with os.fdopen(fd, "rb", closefd=False) as file:
                yield file
        finally:
            os.close(fd)
    finally:
        os.close(directory_fd)


def read_token() -> str:
    try:
        with open_private_file(CONFIG.with_name("token"), exact_mode=0o600) as file:
            # Read one byte beyond the maximum length including a final LF.
            token = file.read(45)
    except (OSError, RuntimeError):
        raise ValueError("Cannot read the private SentryBox token file") from None
    if not re.fullmatch(TOKEN_PATTERN, token):
        raise ValueError("Invalid SentryBox token format")
    return token.rstrip(b"\n").decode("ascii")


def read_config():
    try:
        with open_private_file(CONFIG) as file:
            config = json.load(file)
        origin = config["origin"]
        if not isinstance(origin, str) or not re.fullmatch(r"https://[a-zA-Z0-9.-]+(:[0-9]+)?", origin):
            raise ValueError("Expected trusted HTTPS origin")
        return config
    except (KeyError, OSError, RuntimeError, TypeError, ValueError):
        raise ValueError("Cannot read the private SentryBox configuration with an HTTPS origin") from None


def request(origin, route, validator=None, *, body=None):
    if origin != read_config()["origin"]:
        raise ValueError("Request origin differs from the configured SentryBox origin")
    cmd = ["curl", "-q", "--silent", "--max-time", "90", "--globoff",
           "--proto", "=https", "--write-out", "\\n%{http_code}"]
    if validator is not None:
        if not re.fullmatch(r'"[a-zA-Z0-9_-]+"', validator):
            raise ValueError("Invalid issue validator")
        cmd += ["-H", "Origin: " + origin, "-H", "Content-Type: application/json",
                "-H", "If-Match: " + validator, "--data", "{}"]
    token = read_token()
    header = f"Authorization: Bearer {token}"
    if body is None:
        cmd += ["--header", "@-"]
        stdin = (header + "\n").encode("ascii")
    else:
        if token in body.get("message", ""):
            raise ValueError("Do not put credentials in a public note")
        # A curl config on stdin keeps both credentials and status notes out of argv.
        # JSON-quote the ASCII JSON again for curl's quoted config syntax.
        cmd += ["-H", "Origin: " + origin, "-H", "Content-Type: application/json", "--config", "-"]
        data = json.dumps(json.dumps(body, ensure_ascii=True))
        stdin = f'header = "{header}"\ndata-binary = {data}\n'.encode("ascii")
    try:
        result = subprocess.run(cmd + ["--", origin + "/api/" + route], input=stdin,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
    except (OSError, subprocess.CalledProcessError):
        raise RuntimeError("SentryBox request failed. Check connectivity and current issue state.") from None
    data, separator, code = result.stdout.rpartition(b"\n")
    if not separator or not re.fullmatch(rb"[1-5][0-9]{2}", code):
        raise RuntimeError("Invalid SentryBox HTTP response")
    if code.startswith(b"3"):
        raise RuntimeError("SentryBox redirect refused")
    if code != b"200":
        if route.startswith(NOTICE_PATH):
            # Never repeat a server message or a diagnostic from a failed read.
            try:
                reason = json.loads(data)["error"]["code"]
                message = NOTICE_ERRORS.get((code, reason))
            except (ValueError, KeyError, TypeError, RecursionError):
                message = None
            if message:
                raise RuntimeError(message)
        if body is not None:
            raise RuntimeError(f"HTTP {code.decode('ascii')}. Stop work and refresh the queue.")
        raise RuntimeError(f"HTTP {code.decode('ascii')}. Check current issue state before retrying.")
    return data


def mapped_pairs(mapped, env):
    if isinstance(mapped, list):
        return [(slug, env) for slug in mapped]
    if env and env not in mapped:
        raise ValueError("Unknown environment for repository")
    return [tuple(v) for k, v in mapped.items() if not env or env == k]


def targets(repo, env, catalog, mappings):
    available = {p["slug"] for p in catalog if p["enabled"]}
    mapped = mappings.get(repo, {})
    if isinstance(mapped, list) or mapped:
        pairs = mapped_pairs(mapped, env)
    else:
        name = repo.split("/")[-1]
        family = sorted(s for s in available if s.startswith(name + "-"))
        if name in available and family:
            raise ValueError("Ambiguous family. Configure repository mapping.")
        if name in available:
            pairs = [(name, env)]
        else:
            pairs = [(s, None) for s in family if not env or s == name + "-" + env]
    if not pairs or any(slug not in available for slug, _ in pairs):
        raise ValueError("No matching enabled project. Check projects and mapping.")
    return sorted(set(pairs), key=str)


def issues(origin, slug, label, since, until):
    args = {"project": slug, "status": "unresolved"}
    for key, value in (("environment", label), ("from", since), ("to", until)):
        if value:
            args[key] = value
    seen = set()
    while True:
        page = json.loads(request(origin, "operator/issues?" + urlencode(args)))
        args["asOf"] = page["asOf"]
        for row in page["items"]:
            if row["project"]["slug"] != slug or row["status"] != "unresolved" or row["id"] in seen:
                raise ValueError("Inconsistent page. Refresh the snapshot.")
            seen.add(row["id"])
            yield row
        if not page["nextCursor"]:
            return
        if not page["items"]:
            raise ValueError("Empty cursor page")
        args["cursor"] = page["nextCursor"]


def save(path, data):
    with path.open("xb") as file:
        file.write(data)


def snapshot(origin, repo, scopes, since, until, folder):
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    plan = dict(origin=origin, repo=repo, scopes=scopes, since=since, until=until, groups=[])
    for idx, (slug, label) in enumerate(scopes):
        before = list(issues(origin, slug, label, since, until))
        params = {"project": slug}
        for key, value in (("environment", label), ("from", since), ("to", until)):
            if value:
                params[key] = value
        data = request(origin, "export?" + urlencode(params))
        # Some operator versions return plain NDJSON. Store one portable format.
        if not data.startswith(b"\x1f\x8b"):
            data = gzip.compress(data)
        rows = [json.loads(line) for line in gzip.decompress(data).splitlines() if line]
        if label and any(e["environment"] != label for e in rows):
            raise ValueError("Export crossed environment boundary")
        save(folder / f"{idx}.ndjson.gz", data)
        after = {r["id"]: r["validator"] for r in issues(origin, slug, label, since, until)}
        if after != {r["id"]: r["validator"] for r in before}:
            raise ValueError("Issues changed during export. Take a new snapshot.")
        summary = dict(project=slug, environment=label, events=len(rows), unresolved=len(before),
                       by_environment=dict(collections.Counter(e["environment"] for e in rows)),
                       by_release=dict(collections.Counter(str(e.get("release")) for e in rows)),
                       groups=[])
        for r in before:
            eligible = r["count"] == r["matchingCount"] and r["count"] > 0
            summary["groups"].append(dict(id=r["id"], title=r["title"], matches=r["matchingCount"],
                                          retained=r["count"], last=r["lastReceivedAt"], eligible=eligible))
            plan["groups"].append(dict(id=r["id"], project=slug, validator=r["validator"], eligible=eligible))
        save(folder / f"{idx}.json", json.dumps(summary, indent=2).encode())
        print(slug, label or "*", "events", len(rows), "open groups", len(before),
              "partial groups", sum(not x["eligible"] for x in summary["groups"]))
    save(folder / "plan.json", json.dumps(plan, indent=2).encode())


def detail(origin, group):
    if type(group["id"]) is not int or group["id"] < 1:
        raise ValueError("Bad issue ID")
    issue = json.loads(request(origin, f"issues/{group['id']}"))
    if issue["id"] != group["id"] or issue["project"]["slug"] != group["project"]:
        raise ValueError("Issue changed scope")
    return issue["status"]


def resolve(origin, repo, scopes, plan, selected):
    if (origin != plan["origin"] or repo != plan["repo"] or
            [list(pair) for pair in scopes] != plan["scopes"]):
        raise ValueError("Scope changed")
    groups = [g for g in plan["groups"] if not selected or g["id"] in selected]
    if selected and set(selected) != {g["id"] for g in groups}:
        raise ValueError("Selection outside snapshot")
    allowed = {slug for slug, _ in scopes}
    if any(not g["eligible"] or g["project"] not in allowed for g in groups):
        raise ValueError("Cannot resolve partial groups. Select only eligible IDs.")
    live = {}
    for slug, label in scopes:
        for row in issues(origin, slug, label, plan["since"], plan["until"]):
            if row["matchingCount"] == row["count"] and row["count"] > 0:
                live[(slug, row["id"])] = row["validator"]
    pending = []
    for g in groups:
        status = detail(origin, g)
        current = live.get((g["project"], g["id"]))
        if status == "resolved":
            continue
        if status != "unresolved" or current != g["validator"]:
            raise ValueError("Stale group. No changes made.")
        pending.append(g)
    for g in pending:
        try:
            request(origin, f"issues/{g['id']}/resolve", g["validator"])
        except (RuntimeError, subprocess.CalledProcessError):
            if detail(origin, g) != "resolved":
                raise
        if detail(origin, g) != "resolved":
            raise ValueError("Resolution not confirmed. Stop and inspect.")
        print("confirmed resolved", g["project"], g["id"], flush=True)
    for slug, label in scopes:
        print(slug, "currently open", len(list(issues(origin, slug, label, None, None))))


QUEUE_STATUSES = ("queued", "in_progress", "blocked", "deployed", "cancelled")
TRANSITIONS = {"claim": "in_progress", "progress": "in_progress", "block": "blocked", "complete": "deployed"}
QUEUE_ACTIONS = ("queue", "evidence", *TRANSITIONS)
SNAPSHOT_SECONDS = 600


def check_mapping(mapping):
    if not mapping or not (
        isinstance(mapping, list) and all(isinstance(s, str) and s for s in mapping)
        or isinstance(mapping, dict) and all(
            isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str) and pair[0]
            and (pair[1] is None or isinstance(pair[1], str) and pair[1])
            for pair in mapping.values())
    ):
        raise ValueError("Invalid repository mapping")


def queue_scope(args, repo, cfg, catalog):
    if not isinstance(catalog, list) or any(type(p["enabled"]) is not bool for p in catalog):
        raise ValueError("Invalid project catalog")
    if args.all_projects:
        # A global read never identifies a repository or grants write scope.
        if repo is not None or args.action not in ("queue", "evidence"):
            raise ValueError("All-project snapshots are read-only")
        slugs = [p["slug"] for p in catalog if p["enabled"]]
        if (not slugs or any(not isinstance(s, str) or not s or s.strip() != s for s in slugs)
                or len(slugs) != len(set(slugs))):
            raise ValueError("Expected distinct enabled projects")
        return dict(origin=cfg["origin"], repo=None, allProjects=True,
                    mapped=False, projects=dict.fromkeys(sorted(slugs)))
    mappings = cfg.get("repositories", {})
    if not isinstance(mappings, dict) or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise ValueError("Expected owner/repository and a repository map")
    mapped = repo in mappings
    if mapped:
        # An empty/malformed explicit mapping must never fall back to discovery.
        check_mapping(mappings[repo])
    elif args.action in TRANSITIONS:
        raise ValueError("Register an explicit repository mapping before changing a task")
    if args.env == "" or args.project == "":
        raise ValueError("Empty queue filter")
    # Keep the configured scope stable across lease updates. Availability is
    # checked for the projects actually accessed by each command.
    scopes = (sorted(set(mapped_pairs(mappings[repo], args.env)), key=str) if mapped
              else targets(repo, args.env, catalog, mappings))
    if not mapped and len(scopes) != 1:
        raise ValueError("Ambiguous discovery. Configure a repository mapping.")
    projects = {}
    for slug, label in scopes:
        if args.project is not None and args.project != slug:
            continue
        labels = projects.setdefault(slug, [])
        if label is None:
            projects[slug] = None  # The configured project includes every label.
        elif labels is not None:
            labels.append(label)
    if not projects:
        raise ValueError("Project outside the repository scope")
    return dict(origin=cfg["origin"], repo=repo, env=args.env, project=args.project,
                mapped=mapped, projects=projects)


def positive(value):
    return type(value) is int and 0 < value <= 2**53 - 1


def check_task(task, slug, labels, status):
    if (not all(positive(task[k]) for k in ("id", "issueId", "revision", "generation"))
            or task["project"] != slug or task["status"] != status
            or not isinstance(task["environment"], str) or not task["environment"]
            or labels is not None and task["environment"] not in labels
            or not isinstance(task["eventId"], str) or not 1 <= len(task["eventId"]) <= 1024
            or type(task["evidenceAvailable"]) is not bool or "claimId" in task):
        raise ValueError("Invalid task or queue scope")


def queue_items(scope, status, *, after=0):
    seen = set()
    for slug, labels in scope["projects"].items():
        params = dict(project=slug, status=status)
        if after:
            params["after"] = after
        if labels is not None:
            params["environment"] = labels
        while True:
            route = "operator/agent-queue?" + urlencode(params, doseq=True)
            page = json.loads(request(scope["origin"], route))
            rows = page["items"]
            if page["v"] != 1 or not isinstance(rows, list) or len(rows) > 100:
                raise ValueError("Unexpected queue page")
            last = params.get("after", 0)
            for task in rows:
                check_task(task, slug, labels, status)
                last_id = task["id"]
                if last_id <= last or last_id in seen:
                    raise ValueError("Inconsistent queue order. Refresh the snapshot.")
                seen.add(last_id)
                last = last_id
                yield task
            if page["nextAfter"] is None:
                break
            if not rows or not positive(page["nextAfter"]) or page["nextAfter"] != last:
                raise ValueError("Invalid queue cursor")
            params["after"] = last


def private_json(path):
    with open_private_file(path, exact_mode=0o600) as file:
        return json.load(file)


def claim_state(path):
    try:
        state = private_json(path)
    except FileNotFoundError:
        return None
    if not isinstance(state, dict):
        raise ValueError("Invalid private claim state")
    return state


def evidence(origin, task, folder):
    if not task["evidenceAvailable"]:
        raise ValueError("Selected occurrence unavailable. Do not substitute another event.")
    issue = task["issueId"]
    detail = json.loads(request(origin, f"issues/{issue}"))
    if detail["id"] != issue or detail["project"]["slug"] != task["project"]:
        raise ValueError("Unexpected issue scope")
    event = selected_event(origin, task, detail["project"]["id"])
    save(folder / f"event-{task['id']}.json", json.dumps(event).encode())
    print("saved occurrence for task", task["id"])


def selected_event(origin, task, project_id):
    issue = task["issueId"]
    route = f"issues/{issue}/events/by-id?" + urlencode(dict(eventId=task["eventId"], taskId=task["id"]))
    event = json.loads(request(origin, route))
    # A user can select an earlier retained occurrence from this issue.
    if (event["issueId"] != issue or str(event["projectId"]) != str(project_id)
            or event["eventId"] != task["eventId"] or event["environment"] != task["environment"]
            or not positive(event["issueGeneration"]) or event["issueGeneration"] > task["generation"]
            or event["normalized"]["id"] != task["eventId"]
            or event["normalized"]["environment"] != task["environment"]):
        raise ValueError("Unexpected occurrence. No evidence saved.")
    return event


def check_lease(task, claim):
    if (task["status"] != "in_progress" or not isinstance(claim, str)
            or not re.fullmatch(SECRET_PATTERN, claim)):
        raise ValueError("No active claim")
    try:
        until = datetime.strptime(task["leaseUntil"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        raise ValueError("Invalid lease expiry") from None
    if until.timestamp() <= time.time():
        raise ValueError("Lease expired. Stop work and refresh the queue.")


def change_task(args, scope, task, state_path, state, note):
    action = args.action
    payload = dict(project=task["project"], environment=task["environment"], revision=task["revision"])
    if action == "claim":
        if state or task["status"] != "queued":
            raise ValueError("Claim requires a newly selected queued task")
        # Recheck the exact selected occurrence before taking ownership. The
        # server also checks the revision atomically in case of a concurrent edit.
        selected = dict(origin=scope["origin"], projects={task["project"]: [task["environment"]]})
        live = next(queue_items(selected, "queued", after=task["id"] - 1), None)
        if not live or any(live[k] != task[k] for k in (
                "id", "issueId", "generation", "eventId", "revision", "instructions", "evidenceAvailable")):
            raise ValueError("Task changed. Refresh the queue before claiming.")
    else:
        if not state:
            raise ValueError("Use the original claim directory")
        payload["claimId"] = state["claimId"]
    if note:
        if payload["claimId"] in note:
            raise ValueError("Do not put credentials in a public note")
        payload["message"] = note

    # An exclusive marker serializes concurrent writers and fences uncertain results,
    # including a lost claim response. Never replay a POST with unknown outcome.
    marker = state_path.with_suffix(".pending")
    try:
        save(marker, b"")
    except FileExistsError:
        raise ValueError("Previous write pending. Check the live queue before continuing.") from None
    # A writer may have committed between our first read and marker acquisition.
    # Only release our own marker when we know we have not attempted the POST.
    try:
        if claim_state(state_path) != state:
            raise ValueError("Local claim changed. Check the current task before continuing.")
    except (OSError, ValueError, RuntimeError):
        marker.unlink()
        raise
    route = f"operator/agent-queue/{task['id']}/{action}"
    response = json.loads(request(scope["origin"], route, body=payload))
    result = response["task"]
    check_task(result, task["project"], [task["environment"]], TRANSITIONS[action])
    if (response["v"] != 1 or result["revision"] != task["revision"] + 1
            or any(result[k] != task[k] for k in ("id", "issueId", "generation", "eventId"))
            or ("claimId" in response) != (action == "claim")):
        raise ValueError("Task change unconfirmed. Stop and refresh the queue.")
    updated = dict(scope=scope, task=result)
    if result["status"] == "in_progress":
        claim = response["claimId"] if action == "claim" else payload["claimId"]
        check_lease(result, claim)
        updated["claimId"] = claim
    file = tempfile.NamedTemporaryFile(dir=state_path.parent, delete=False)
    try:
        with file:
            file.write(json.dumps(updated).encode())
        os.replace(file.name, state_path)
    finally:
        Path(file.name).unlink(missing_ok=True)
    marker.unlink()
    print("confirmed task", result["id"], result["status"], "revision", result["revision"])


def queue_command(args, repo, cfg, catalog):
    if (args.issue or args.all_in_snapshot or args.since or args.until
            or (args.task is not None if args.action == "queue" else not positive(args.task))
            or args.status and args.action != "queue"
            or args.prod_verified != (args.action == "complete")
            or args.action == "block" and not args.message_stdin
            or args.message_stdin and args.action not in ("progress", "block", "complete")):
        raise ValueError("Invalid queue options. Select one task, supply a block note or verify production.")
    scope = queue_scope(args, repo, cfg, catalog)
    enabled = {p["slug"] for p in catalog if p["enabled"]}
    folder = args.out.absolute()
    if folder.resolve() != folder:
        raise ValueError("Use a private queue directory without symlinks")
    path = folder / "queue.json"
    if args.action == "queue":
        if not enabled.issuperset(scope["projects"]):
            raise ValueError("Unavailable project in scope. Check projects or select an enabled --project.")
        folder.mkdir(mode=0o700, parents=True, exist_ok=False)
        status = args.status or "queued"
        started = int(time.time())
        items = list(queue_items(scope, status))
        if args.all_projects:
            items.sort(key=lambda task: task["id"])
        snapshot = dict(scope=scope, status=status, fetchedAt=started, items=items)
        save(path, json.dumps(snapshot, indent=2).encode())
        print(status, "tasks", len(items))
        for item in items:
            print("task", item["id"], "issue", item["issueId"], "evidence", item["evidenceAvailable"])
        return

    note = None
    if args.message_stdin:
        text = sys.stdin.read(2002)
        note = text.strip()
        if not note or "\0" in note or len(text) >= 2002 or len(note.encode("utf-16-le")) > 4000:
            raise ValueError("Expected a nonempty public note of at most 2000 characters")

    snapshot = private_json(path)
    matches = [t for t in snapshot["items"] if t["id"] == args.task]
    if scope != snapshot["scope"] or len(matches) != 1:
        raise ValueError("Task outside original queue scope")
    task = matches[0]
    if task["project"] not in scope["projects"] or task["project"] not in enabled:
        raise ValueError("Task project unavailable or outside queue scope")
    check_task(task, task["project"], scope["projects"][task["project"]], snapshot["status"])
    state_path = folder / f"task-{args.task}.json"
    state = claim_state(state_path)
    if state is not None:
        current = state["task"]
        check_task(current, task["project"], [task["environment"]], "in_progress")
        if (state["scope"] != scope or current["revision"] <= task["revision"]
                or any(current[k] != task[k] for k in ("id", "issueId", "generation", "eventId"))):
            raise ValueError("Claim does not match the queue snapshot")
        check_lease(current, state["claimId"])
        task = current
    elif not 0 <= time.time() - snapshot["fetchedAt"] < SNAPSHOT_SECONDS:
        raise ValueError("Stale queue snapshot. Read the queue again.")
    if args.action == "evidence":
        evidence(scope["origin"], task, folder)
    else:
        change_task(args, scope, task, state_path, state, note)


def repo_name(value):
    return (re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+", value)
            and all(part not in (".", "..") for part in value.split("/")))


def notice_repo(mappings, project, environment, requested):
    if not isinstance(mappings, dict):
        raise ValueError("Invalid repository map")
    matches = []
    for repo, mapping in mappings.items():
        if requested is not None and requested != repo:
            continue
        check_mapping(mapping)
        if any(slug == project and label in (None, environment)
               for slug, label in mapped_pairs(mapping, None)):
            matches.append(repo)
    if len(matches) != 1:
        raise ValueError(f"Project {project} has no unique repository mapping. Ask the owner to decide.")
    if not repo_name(matches[0]):
        raise ValueError("Invalid configured repository")
    return matches[0]


def read_notice(origin, delivery, task_id, revision):
    route = NOTICE_PATH + delivery + "?" + urlencode(dict(taskId=task_id, revision=revision))
    data = json.loads(request(origin, route))
    if (not isinstance(data, dict) or set(data) != {"v", "deliveryId", "projectId", "task"}
            or not positive(data["v"]) or data["v"] != 1 or data["deliveryId"] != delivery
            or not positive(data["projectId"])):
        raise ValueError("Unexpected notice")
    task = data["task"]
    fields = {"id", "revision", "issueId", "generation", "project", "environment",
              "eventId", "status", "issueAvailable", "evidenceAvailable", "instructions"}
    if (not isinstance(task, dict) or set(task) != fields
            or task["id"] != task_id or task["revision"] != revision
            or task["issueAvailable"] is not True or task["evidenceAvailable"] is not True
            or not isinstance(task["project"], str)
            or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", task["project"])
            or task["instructions"] is not None and not isinstance(task["instructions"], str)):
        raise ValueError("Notice does not match an available assignment")
    check_task(task, task["project"], None, "queued")
    return data


def check_notice_folder(folder):
    if folder.resolve() != folder or folder.exists() or any((p / ".git").exists() for p in folder.parents):
        raise ValueError("Choose a new private directory outside repositories without symlinks")


def notice_command():
    parser = argparse.ArgumentParser(prog="events.py notice", allow_abbrev=False,
                                     description="Verify a Dotmail assignment without claiming work.")
    for name in ("task", "revision", "delivery", "out", "repo"):
        parser.add_argument("--" + name, action="append", required=name != "repo")
    options = vars(parser.parse_args(sys.argv[2:]))
    if any(values is not None and len(values) != 1 for values in options.values()):
        parser.error("Provide each option only once")
    args = argparse.Namespace(**{k: v[0] if v else None for k, v in options.items()})
    for number in (args.task, args.revision):
        if not re.fullmatch(r"[1-9][0-9]{0,15}", number) or not positive(int(number)):
            parser.error("Expected positive task and revision numbers")
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", args.delivery):
        parser.error("Expected a lowercase UUIDv4 delivery ID")
    if args.repo is not None and not repo_name(args.repo):
        parser.error("Expected owner/repository")
    folder = Path(args.out).absolute()
    check_notice_folder(folder)

    cfg = read_config()
    origin = cfg["origin"]
    target = (origin, args.delivery, int(args.task), int(args.revision))
    notice = read_notice(*target)
    task = notice["task"]
    repo = notice_repo(cfg.get("repositories", {}), task["project"], task["environment"], args.repo)
    event = selected_event(origin, task, notice["projectId"])
    # A claim, edit, withdrawal or retention may race the evidence read.
    if read_notice(*target) != notice or read_config() != cfg:
        raise ValueError("Assignment or mapping changed. Discard this notice.")
    check_notice_folder(folder)
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    save(folder / f"event-{task['id']}.json", json.dumps(event).encode())
    result = dict(origin=origin, repo=repo, deliveryId=args.delivery, task=task)
    save(folder / "notice.json", json.dumps(result, indent=2).encode())
    print("Notice verified. No task claimed.")


def main():
    os.umask(0o077)
    if sys.argv[1:2] == ["notice"]:
        return notice_command()
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False,
                                     epilog="For a Dotmail assignment, use notice --help.")
    parser.add_argument("action", choices=["projects", "read", "resolve", *QUEUE_ACTIONS])
    parser.add_argument("--env")
    parser.add_argument("--repo", help="owner/repository")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--since")
    parser.add_argument("--until")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--all-in-snapshot", action="store_true")
    selection.add_argument("--issue", action="append", type=int)
    queue = parser.add_argument_group("agent queue")
    queue.add_argument("--all-projects", action="store_true",
                       help="read the queue or selected evidence across enabled projects without Git")
    queue.add_argument("--project", help="limit the queue to one mapped project")
    queue.add_argument("--status", choices=QUEUE_STATUSES, help="queue filter (default queued)")
    queue.add_argument("--task", type=int, help="one task ID from the private queue snapshot")
    queue.add_argument("--message-stdin", action="store_true", help="read a public status note from stdin")
    queue.add_argument("--prod-verified", action="store_true", help="attest verified production deployment")
    args = parser.parse_args()
    if args.all_projects and (args.action not in ("queue", "evidence") or
                              any(v is not None for v in (args.repo, args.env, args.project))):
        parser.error("--all-projects is for queue and evidence only, without --repo, --env or --project")
    if args.action not in QUEUE_ACTIONS and (args.project is not None or args.status or
            args.task is not None or args.message_stdin or args.prod_verified):
        parser.error("Queue options require a queue action")
    cfg = read_config()
    origin = cfg["origin"]
    catalog = json.loads(request(origin, "projects"))["items"]
    if args.action == "projects":
        for project in catalog:
            print(project["slug"], project["enabled"])
        return
    repo = args.repo
    if repo is None and not args.all_projects:
        remote = subprocess.check_output(["git", "remote", "get-url", "origin"], text=True).strip()
        match = re.fullmatch(r"(?:https://github.com/|git@github.com:)([\w.-]+/[\w.-]+?)(?:\.git)?", remote)
        if not match:
            parser.error("Specify --repo owner/repository")
        repo = match[1]
    if not args.out:
        parser.error("Provide --out with a private snapshot directory")
    if args.action in QUEUE_ACTIONS:
        return queue_command(args, repo, cfg, catalog)
    scopes = targets(repo, args.env, catalog, cfg.get("repositories", {}))
    if args.action == "read":
        snapshot(origin, repo, scopes, args.since, args.until, args.out)
    else:
        if args.since or args.until or not (args.issue or args.all_in_snapshot):
            parser.error("Use --issue ID or --all-in-snapshot. Dates are fixed by the snapshot.")
        if repo not in cfg.get("repositories", {}):
            parser.error("Register the exact repository mapping before resolving")
        path = args.out / "plan.json"
        for entry in (args.out, path):
            if entry.is_symlink() or entry.stat().st_uid != os.getuid() or entry.stat().st_mode & 0o077:
                parser.error("Use a private snapshot owned by this account")
        resolve(origin, repo, scopes, json.loads(path.read_text()), args.issue)


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, AttributeError, IndexError, UnicodeError, json.JSONDecodeError,
            RecursionError, OverflowError):
        sys.exit("Stopped: Invalid private data or response. Check current state before continuing.")
    except (ValueError, RuntimeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Stopped: {error}")
