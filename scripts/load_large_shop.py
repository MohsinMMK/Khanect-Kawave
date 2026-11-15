"""Fill the disposable journey runtime's empty database with the large shop.

Uses the same files as the server speed checks (backend/fixtures/large-shop):
the model documents are posted through the API, then copied inside the
runtime's own database container. Only for the runtime scripts/e2e-local.sh
starts; see docs/development.md, "Speed checks".
"""

import argparse
import http.cookiejar
import json
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE_URL = "http://127.0.0.1:15200"
FIXTURES = Path(__file__).resolve().parent.parent / "backend/fixtures/large-shop"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--password-file", required=True, type=Path)
    parser.add_argument("--username", required=True)
    parser.add_argument(
        "--container", required=True, help="ID of the runtime's database container"
    )
    parser.add_argument(
        "--database", required=True, help="The empty database the API now uses"
    )
    parser.add_argument(
        "--scale", type=float, default=1.0, help="1.0 is the full size"
    )
    args = parser.parse_args()
    cookies = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))

    def post(path: str, body: object) -> dict:
        headers = {"Content-Type": "application/json", "Origin": BASE_URL}
        csrf = next(
            (cookie.value for cookie in cookies if cookie.name == "khanect_csrf"), None
        )
        if csrf:
            headers["x-csrf-token"] = csrf
        try:
            with opener.open(
                urllib.request.Request(
                    BASE_URL + path,
                    data=json.dumps(body).encode(),
                    headers=headers,
                    method="POST",
                ),
                timeout=60,
            ) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            detail = json.load(error).get("error", {}).get("message", "Request failed")
            raise RuntimeError(f"POST {path}: {detail}") from error

    def psql(sql: str) -> str:
        return subprocess.run(
            ["docker", "exec", "-i", args.container, "psql", "-U", "khanect",
             "-d", args.database, "-v", "ON_ERROR_STOP=1", "-qAt"],
            input=sql, capture_output=True, text=True, check=True,
        ).stdout.strip()

    post(
        "/api/auth/login",
        {"username": args.username, "password": args.password_file.read_text().strip()},
    )
    psql((FIXTURES / "base.sql").read_text())
    date = psql(
        "SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date - 1095"
    )

    posted: dict[str, dict] = {}

    def filled(value: object) -> object:
        """Fills the `$date`, `$document:key` and `$device:key` places."""
        if isinstance(value, str):
            if value == "$date":
                return date
            if value.startswith("$document:"):
                return posted[value.removeprefix("$document:")]["id"]
            if value.startswith("$device:"):
                return posted[value.removeprefix("$device:")]["lines"][0]["device_id"]
            return value
        if isinstance(value, list):
            return [filled(item) for item in value]
        if isinstance(value, dict):
            return {key: filled(item) for key, item in value.items()}
        return value

    for model in json.loads((FIXTURES / "models.json").read_text()):
        posted[model["key"]] = post(model["path"], filled(model["body"]))
    ids = json.dumps({key: document["id"] for key, document in posted.items()})

    started = time.monotonic()
    # The routines are temporary, so defining and calling share one session.
    psql(
        (FIXTURES / "grow.sql").read_text()
        + f"\nCALL pg_temp.large_shop_grow('{ids}', {args.scale});\n"
    )
    sales = psql("SELECT count(*) FROM documents WHERE doc_type = 'sale'")
    print(f"Large shop: {sales} sales, copied in {time.monotonic() - started:.0f} s")


if __name__ == "__main__":
    main()
