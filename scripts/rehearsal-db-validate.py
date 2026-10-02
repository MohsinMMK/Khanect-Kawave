#!/usr/bin/env python3
"""Validate a rehearsal PostgreSQL URL without opening a connection."""

from __future__ import annotations

import argparse
import re
import sys
from urllib.parse import urlsplit


SOURCE_NAME = re.compile(r"^khanect_rehearsal_source_[a-z0-9_]+$")
RESTORE_NAME = re.compile(r"^khanect_rehearsal_restore_[a-z0-9_]+$")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
MIN_ISOLATED_PORT = 55000
MAX_ISOLATED_PORT = 55999


def fail(message: str) -> None:
    raise ValueError(message)


def validate_url(
    database_url: str, database_name: str, port_text: str, *, allow_admin: bool = False
) -> None:
    allowed_name = SOURCE_NAME.fullmatch(database_name) or RESTORE_NAME.fullmatch(database_name)
    if allow_admin:
        allowed_name = database_name == "postgres"
    if not allowed_name:
        fail("database name is not rehearsal-allowlisted")
    try:
        port = int(port_text)
    except ValueError as error:
        raise ValueError("rehearsal database port must be numeric") from error
    if not MIN_ISOLATED_PORT <= port <= MAX_ISOLATED_PORT:
        fail("rehearsal database port must be in the isolated 55000-55999 range")

    parsed = urlsplit(database_url)
    if parsed.scheme not in {"postgres", "postgresql"}:
        fail("DATABASE_URL must use postgres or postgresql")
    if parsed.query or parsed.fragment:
        fail("DATABASE_URL query parameters and fragments are not allowed")
    if parsed.hostname not in LOOPBACK_HOSTS:
        fail("DATABASE_URL host must be an explicit loopback address")
    try:
        parsed_port = parsed.port
    except ValueError as error:
        raise ValueError("DATABASE_URL contains an invalid port") from error
    if parsed_port != port:
        fail("DATABASE_URL port does not match the explicit rehearsal port")
    if parsed.path != f"/{database_name}":
        fail("DATABASE_URL database does not match the explicit rehearsal name")
    if parsed.username is None:
        fail("DATABASE_URL must include an explicit database user")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("database_url")
    parser.add_argument("database_name")
    parser.add_argument("database_port")
    parser.add_argument("--source-name")
    parser.add_argument("--allow-admin", action="store_true")
    arguments = parser.parse_args()
    try:
        validate_url(
            arguments.database_url,
            arguments.database_name,
            arguments.database_port,
            allow_admin=arguments.allow_admin,
        )
        if arguments.source_name is not None:
            if not SOURCE_NAME.fullmatch(arguments.source_name):
                fail("source database name is not rehearsal-allowlisted")
            if arguments.source_name == arguments.database_name:
                fail("source and destination must be distinct")
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
