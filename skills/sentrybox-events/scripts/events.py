"""Private operator API client. Requires Python 3.9+ and curl."""
import argparse
import collections
from contextlib import contextmanager
import gzip
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from urllib.parse import urlencode

CONFIG = Path.home() / ".config/sentrybox-events/config.json"
# Match the server's canonical unpadded base64url encoding of 32 bytes.
TOKEN_PATTERN = rb"[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]\n?"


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


def request(origin, route, validator=None):
    if origin != read_config()["origin"]:
        raise ValueError("Request origin differs from the configured SentryBox origin")
    cmd = ["curl", "-q", "--silent", "--max-time", "90", "--globoff",
           "--proto", "=https", "--header", "@-", "--write-out", "\\n%{http_code}"]
    if validator is not None:
        if not re.fullmatch(r'"[a-zA-Z0-9_-]+"', validator):
            raise ValueError("Invalid issue validator")
        cmd += ["-H", "Origin: " + origin, "-H", "Content-Type: application/json",
                "-H", "If-Match: " + validator, "--data", "{}"]
    header = f"Authorization: Bearer {read_token()}\n".encode("ascii")
    try:
        result = subprocess.run(cmd + ["--", origin + "/api/" + route], input=header,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
    except (OSError, subprocess.CalledProcessError):
        raise RuntimeError("SentryBox request failed. Check connectivity and current issue state.") from None
    data, separator, code = result.stdout.rpartition(b"\n")
    if not separator or not re.fullmatch(rb"[1-5][0-9]{2}", code):
        raise RuntimeError("Invalid SentryBox HTTP response")
    if code.startswith(b"3"):
        raise RuntimeError("SentryBox redirect refused")
    if code != b"200":
        raise RuntimeError(f"HTTP {code.decode('ascii')}. Check current issue state before retrying.")
    return data


def targets(repo, env, catalog, mappings):
    available = {p["slug"] for p in catalog if p["enabled"]}
    mapped = mappings.get(repo, {})
    if isinstance(mapped, list):
        pairs = [(slug, env) for slug in mapped]
    elif mapped:
        if env and env not in mapped:
            raise ValueError("Unknown environment for repository")
        pairs = [tuple(v) for k, v in mapped.items() if not env or env == k]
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


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["projects", "read", "resolve"])
    parser.add_argument("--env")
    parser.add_argument("--repo", help="owner/repository")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--since")
    parser.add_argument("--until")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--all-in-snapshot", action="store_true")
    selection.add_argument("--issue", action="append", type=int)
    args = parser.parse_args()
    cfg = read_config()
    origin = cfg["origin"]
    catalog = json.loads(request(origin, "projects"))["items"]
    if args.action == "projects":
        for project in catalog:
            print(project["slug"], project["enabled"])
        return
    repo = args.repo
    if not repo:
        remote = subprocess.check_output(["git", "remote", "get-url", "origin"], text=True).strip()
        match = re.fullmatch(r"(?:https://github.com/|git@github.com:)([\w.-]+/[\w.-]+?)(?:\.git)?", remote)
        if not match:
            parser.error("Specify --repo owner/repository")
        repo = match[1]
    if not args.out:
        parser.error("Provide --out with a private snapshot directory")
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
    except (ValueError, KeyError, RuntimeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Stopped: {error}")
