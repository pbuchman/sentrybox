"""Send one synthetic error from a protected create-project receipt."""
from http.client import HTTPSConnection
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit
from uuid import uuid4


def send(receipt):
    ingest = receipt["ingest"]
    target = urlsplit(ingest["url"])
    dsn = urlsplit(ingest["dsn"])
    if (target.scheme != "https" or dsn.scheme != "https" or
            target.netloc != dsn.netloc.partition("@")[2] or
            target.path != f"/api/{receipt['project']['id']}/envelope/"):
        raise ValueError("Invalid receiver")
    event_id = uuid4().hex
    event = {"event_id": event_id, "level": "error", "platform": "python",
             "environment": ingest["environment"], "message": "Synthetic integration check"}
    body = b"".join(json.dumps(item).encode() + b"\n" for item in
                    ({"event_id": event_id}, {"type": "event"}, event))
    connection = HTTPSConnection(target.hostname, target.port, timeout=5)
    try:
        connection.request("POST", target.path, body, {
            "Content-Type": "application/x-sentry-envelope",
            "X-Sentry-Auth": f"Sentry sentry_version=7, sentry_key={dsn.username}",
        })
        result = connection.getresponse()
        if result.status != 200 or json.load(result)["id"] != event_id:
            raise ValueError("Unexpected response")
        return event_id
    finally:
        connection.close()


if __name__ == "__main__":
    try:
        print(send(json.loads(Path(sys.argv[1]).read_bytes())))
    except Exception:
        sys.exit("Could not confirm synthetic event delivery")
