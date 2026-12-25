"""Cross-check a target inventory against discovered files. Python 3.9+, no dependencies."""

import argparse
import json
import sys
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def string(value, field):
    require(isinstance(value, str) and value.strip(), f"Missing or blank {field}")
    return value


def relative(value):
    path = Path(string(value, "path"))
    require(not path.is_absolute() and ".." not in path.parts, f"Unsafe path {path}")
    return path


def check(root, inventory, complete=False):
    """Raise ValueError on an invalid map or gaps. Never execute project code."""
    root = root.resolve(strict=True)
    require(root.is_dir(), "Expected the project root")

    def local(value):
        path = root / relative(value)
        require(path.resolve().is_relative_to(root), f"Path leaves project {value}")
        require(path.is_file() and path.stat().st_size, f"Missing or empty file {value}")
        return path.relative_to(root).as_posix()

    require(isinstance(inventory, dict), "Expected an inventory object")
    clients = inventory.get("clients")
    views = inventory.get("views")
    require(isinstance(clients, dict) and clients, "Declare at least one client")
    require(isinstance(views, list) and views, "Declare at least one view")
    discovered = set()
    for client, spec in clients.items():
        string(client, "client name")
        require(isinstance(spec, dict), f"Expected client object for {client}")
        sources = spec.get("sources")
        templates = spec.get("templates")
        require(isinstance(sources, list) and sources, f"No sources for {client}")
        require(isinstance(templates, dict), f"Expected a template map for {client}")
        for template, owner in templates.items():
            string(template, "template name")
            local(owner)
        for pattern in sources:
            relative(pattern)
            paths = [p for p in root.glob(pattern) if p.is_file()]
            require(paths, f"No files matched {client} {pattern}")
            for path in paths:
                discovered.add((client, local(path.relative_to(root).as_posix())))

    # Each destination has a separate row, even when two routes share one source.
    registered = set()
    ids = set()
    incomplete = []
    for index, row in enumerate(views):
        require(isinstance(row, dict), f"Invalid view at index {index}")
        for key in ("client", "id", "entry", "source", "recovery", "stage"):
            string(row.get(key), f"views[{index}].{key}")
        client, name = row["client"], row["id"]
        label = f"{client}/{name}"
        require(client in clients, f"Unknown client {client}")
        require((client, name) not in ids, f"Duplicate view {label}")
        ids.add((client, name))
        source = (client, local(row["source"]))
        require(source in discovered, f"Outside discovery patterns {label} {source[1]}")
        registered.add(source)
        stage = row["stage"]
        require(stage in ("mapped", "migrated", "verified"), f"Invalid stage {label}")
        if stage != "verified":
            incomplete.append(label)
        if stage == "mapped" and "template" not in row:
            string(row.get("gap"), f"{label} reason for absent template")
        else:
            template = string(row.get("template"), f"{label} template")
            require(template in clients[client]["templates"], f"Unknown template {label}")
        if stage == "mapped" and "test" not in row:
            require("journey" not in row, f"{label} journey without a test")
            string(row.get("gap"), f"{label} reason for absent test")
            continue
        test = local(row.get("test"))
        journey = string(row.get("journey"), f"{label} journey")
        require(journey in (root / test).read_text(encoding="utf-8"),
                f"Missing journey {journey!r} in {test}")
        require(stage == "mapped" or "gap" not in row, f"Unresolved gap {label}")
    missing = ", ".join(f"{c}/{p}" for c, p in sorted(discovered - registered))
    require(not missing, f"Unmapped source files {missing}")
    require(not complete or not incomplete, "Unverified views " + ", ".join(incomplete))
    return len(discovered), len(ids), len(incomplete)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--complete", action="store_true")
    args = parser.parse_args()
    try:
        data = json.loads(args.inventory.read_text(encoding="utf-8"))
        sources, views, remaining = check(args.root, data, args.complete)
    except (OSError, RuntimeError, ValueError) as error:
        print(f"Inventory error: {error}", file=sys.stderr)
        return 1
    print(f"{sources} client source entries, {views} views, {remaining} unverified.")
    print("Structural check only. Run the linked tests and inspect rendered evidence.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
