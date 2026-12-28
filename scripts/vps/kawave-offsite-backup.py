#!/usr/bin/env python3
"""Off-server copies of the encrypted Khanect Kawave backups.

The backup job on the VPS leaves encrypted snapshots on the same disk. This
program copies each finished one to a Cloudflare R2 bucket over its S3 API.
Standard library only, so a copy can be fetched and checked on any computer
with Python 3 and OpenSSL, without the server.

  run          (default, from the timer) copies every finished snapshot that
               is not in the bucket yet, newest first, and writes the status
               file the Console reads
  check        proves the setup: the access key works, cannot change the
               bucket's rules, and cannot delete a stored object
  after        (from the service, when it ends) marks the status failed when a
               run was stopped before it could say so itself
  list         shows the snapshots in the bucket
  fetch NAME DIR
               downloads one snapshot into a new folder and verifies it

Only the encrypted files, their SHA256SUMS and its seal are sent. The seal
(SHA256SUMS.hmac) is made with the backup key over the snapshot's name and
checksums: it goes last, so a snapshot without it is unfinished, and a copy
that was changed or renamed in the bucket fails `fetch`. The backup key itself
is never sent.

Nothing here deletes a copy. The bucket's lock rule keeps every object for its
retention time, even from this server's own access key, and its lifecycle rule
removes old ones (docs/operations.md, "Off-server copies").
"""

import argparse
import datetime
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import time
import urllib.parse
import xml.etree.ElementTree as ElementTree

CONFIG = Path("/etc/khanect/kawave-offsite.env")
KEY_FILE = Path("/etc/khanect/kawave-backup.key")
BACKUPS = Path("/srv/khanect/backups/khanect-kawave")
STATUS = Path("/var/lib/khanect-kawave-offsite/status.json")

PREFIX = "kawave/"
SUMS = "SHA256SUMS"
SEAL = "SHA256SUMS.hmac"
SNAPSHOT = re.compile(r"\d{8}T\d{6}Z")
FILE_NAME = re.compile(r"[a-z0-9][a-z0-9.-]*\.enc")
SUM_LINE = re.compile(r"([0-9a-f]{64}) [ *](\S+)")
# What `openssl enc -salt` writes first. Anything else is not encrypted.
ENCRYPTED = b"Salted__"

ATTEMPTS = 4
TIMEOUT = 120
CHUNK = 1024 * 1024
EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


class Problem(Exception):
    """A failure in words an operator can act on; never holds a secret."""


class Refused(Problem):
    def __init__(self, action, status, code):
        super().__init__(f"{action}: the storage answered {status} {code or 'without a code'}")
        self.status = status
        self.code = code


def say(text):
    print(text, flush=True)


def complain(text):
    # systemd reads the <3> as "error"; a person at a terminal needs no code.
    prefix = "" if sys.stderr.isatty() else "<3>"
    print(f"{prefix}{text}", file=sys.stderr, flush=True)


# --- Settings and keys ------------------------------------------------------


def private_text(path):
    """A secret file's text, refused when anyone else could read it."""
    try:
        with open(path, encoding="utf-8") as file:
            if stat.S_IMODE(os.fstat(file.fileno()).st_mode) & 0o077:
                raise Problem(f"{path} can be read by others; run: chmod 600 {path}")
            return file.read()
    except OSError as error:
        raise Problem(f"cannot read {path}: {error.strerror}") from None


def read_settings(path):
    values = {}
    for line in private_text(path).splitlines():
        name, equals, value = line.partition("=")
        if equals and not line.lstrip().startswith("#"):
            values[name.strip()] = value.strip()
    names = (
        "OFFSITE_ENDPOINT",
        "OFFSITE_BUCKET",
        "OFFSITE_ACCESS_KEY_ID",
        "OFFSITE_SECRET_ACCESS_KEY",
    )
    missing = [name for name in names if not values.get(name)]
    if missing:
        raise Problem(f"{path} has no {', '.join(missing)}")
    return Bucket(*(values[name] for name in names))


def read_key(path):
    # `openssl -pass file:` uses the first line, so a copy of the key with or
    # without a final newline is the same key here too.
    key = private_text(path).split("\n", 1)[0].encode()
    if len(key) < 32:
        raise Problem(f"{path} does not hold the backup key")
    return key


def seal_of(key, name, sums):
    text = b"khanect-kawave offsite v1\n" + name.encode() + b"\n" + sums
    return hmac.new(key, text, hashlib.sha256).hexdigest().encode() + b"\n"


# --- The bucket -------------------------------------------------------------


def signature(secret, day, region, to_sign):
    key = ("AWS4" + secret).encode()
    for part in (day, region, "s3", "aws4_request"):
        key = hmac.new(key, part.encode(), hashlib.sha256).digest()
    return hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()


def authorization(key_id, secret, region, method, path, query, headers):
    """AWS Signature Version 4, every given header signed."""
    signed = {name.lower(): " ".join(value.split()) for name, value in headers.items()}
    names = ";".join(sorted(signed))
    canonical = "\n".join(
        [
            method,
            path,
            query,
            *(f"{name}:{signed[name]}" for name in sorted(signed)),
            "",
            names,
            signed["x-amz-content-sha256"],
        ]
    )
    at = signed["x-amz-date"]
    scope = f"{at[:8]}/{region}/s3/aws4_request"
    digest = hashlib.sha256(canonical.encode()).hexdigest()
    sign = signature(secret, at[:8], region, f"AWS4-HMAC-SHA256\n{at}\n{scope}\n{digest}")
    return (
        f"AWS4-HMAC-SHA256 Credential={key_id}/{scope},"
        f"SignedHeaders={names},Signature={sign}"
    )


def error_code(body):
    try:
        root = ElementTree.fromstring(body)
    except ElementTree.ParseError:
        return ""
    found = next((node.text for node in root.iter() if node.tag.endswith("Code")), "")
    return re.sub(r"[^A-Za-z0-9]", "", found or "")[:60]


class Bucket:
    region = "auto"

    def __init__(self, endpoint, name, key_id, secret):
        address = urllib.parse.urlsplit(endpoint)
        loopback = address.hostname in ("127.0.0.1", "localhost")
        if address.scheme != "https" and not (address.scheme == "http" and loopback):
            raise Problem("OFFSITE_ENDPOINT must start with https://")
        if not address.hostname or address.path.strip("/") or address.query:
            raise Problem("OFFSITE_ENDPOINT must be the address alone, without the bucket")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", name):
            raise Problem("OFFSITE_BUCKET is not a bucket name")
        self.host = address.netloc
        self.secure = address.scheme == "https"
        self.name = name
        self.key_id = key_id
        self.secret = secret

    def once(self, action, method, key, query, body, size, headers, sink):
        path = "/" + urllib.parse.quote(f"{self.name}/{key}" if key else self.name)
        query = "&".join(
            f"{urllib.parse.quote(name, safe='')}={urllib.parse.quote(value, safe='')}"
            for name, value in sorted(query.items())
        )
        now = datetime.datetime.now(datetime.timezone.utc)
        headers = {
            "Host": self.host,
            "x-amz-content-sha256": EMPTY_SHA256,
            "x-amz-date": now.strftime("%Y%m%dT%H%M%SZ"),
            **headers,
        }
        headers["Authorization"] = authorization(
            self.key_id, self.secret, self.region, method, path, query, headers
        )
        if body is not None:
            headers["Content-Length"] = str(size)
        kind = http.client.HTTPSConnection if self.secure else http.client.HTTPConnection
        connection = kind(self.host, timeout=TIMEOUT)
        try:
            connection.request(method, f"{path}?{query}" if query else path, body, headers)
            response = connection.getresponse()
            if not 200 <= response.status < 300:
                raise Refused(action, response.status, error_code(response.read(65536)))
            if sink is None:
                return response.read()
            while chunk := response.read(CHUNK):
                sink.write(chunk)
            # A connection that closes early ends the loop like the end does.
            if response.length:
                raise ConnectionError("the download was cut short")
            return b""
        finally:
            connection.close()

    def ask(self, action, method, key="", query=None, body=None, size=0, headers=None, sink=None):
        """One request, tried again when the line or the storage has trouble."""
        for attempt in range(1, ATTEMPTS + 1):
            try:
                if body is not None:
                    body.seek(0)
                if sink is not None:
                    sink.seek(0)
                    sink.truncate()
                return self.once(
                    action, method, key, query or {}, body, size, headers or {}, sink
                )
            except Refused as error:
                if error.status < 500 and error.status != 429:
                    raise
                trouble = error
            except (OSError, http.client.HTTPException) as error:
                trouble = Problem(f"{action}: {type(error).__name__}: {error}")
            if attempt == ATTEMPTS:
                raise trouble
            time.sleep(2**attempt)

    def objects(self, prefix):
        """{key: (size, etag)} of everything under a prefix."""
        found = {}
        query = {"list-type": "2", "prefix": prefix}
        while True:
            root = ElementTree.fromstring(self.ask("list the copies", "GET", query=query))
            space = root.tag[: root.tag.index("}") + 1] if root.tag.startswith("{") else ""
            for item in root.iter(f"{space}Contents"):
                etag = (item.findtext(f"{space}ETag") or "").strip('"')
                found[item.findtext(f"{space}Key")] = (
                    int(item.findtext(f"{space}Size")),
                    etag,
                )
            more = root.findtext(f"{space}NextContinuationToken")
            if root.findtext(f"{space}IsTruncated") != "true" or not more:
                return found
            query["continuation-token"] = more

    def put(self, key, file, already):
        """Store a file under a key that is never written twice."""
        md5, sha256, size = hashlib.md5(usedforsecurity=False), hashlib.sha256(), 0
        file.seek(0)
        while chunk := file.read(CHUNK):
            md5.update(chunk)
            sha256.update(chunk)
            size += len(chunk)

        def is_this(stored):
            # The ETag of an object stored in one request is its MD5.
            return stored == (size, md5.hexdigest())

        if key not in already:
            headers = {
                "x-amz-content-sha256": sha256.hexdigest(),
                "If-None-Match": "*",
            }
            try:
                self.ask(f"store {key}", "PUT", key, body=file, size=size, headers=headers)
                return size
            except Refused as error:
                # Stored by an earlier try whose answer was lost, perhaps.
                if error.status not in (409, 412):
                    raise
                already = self.objects(key)
        if not is_this(already.get(key)):
            raise Problem(f"{key} is in the bucket with other contents")
        return size


# --- Snapshots --------------------------------------------------------------


def parse_sums(sums):
    """{file name: SHA-256}, only plain names of encrypted files."""
    files = {}
    for line in sums.decode("ascii", "replace").splitlines():
        match = SUM_LINE.fullmatch(line)
        if not match or not FILE_NAME.fullmatch(match[2]) or match[2] in files:
            raise Problem(f"{SUMS} has a line that is not expected")
        files[match[2]] = match[1]
    if "database.dump.enc" not in files:
        raise Problem(f"{SUMS} does not name the database")
    return files


def checked(file, expected, label):
    """Fails unless the open file is encrypted and has this SHA-256."""
    digest = hashlib.sha256()
    file.seek(0)
    head = file.read(len(ENCRYPTED))
    digest.update(head)
    while chunk := file.read(CHUNK):
        digest.update(chunk)
    if head != ENCRYPTED:
        raise Problem(f"{label} is not encrypted")
    if digest.hexdigest() != expected:
        raise Problem(f"{label} does not match {SUMS}")


def finished_snapshots(folder):
    """The finished snapshots on this disk, newest first, and what went wrong."""
    try:
        entries = list(folder.iterdir())
    except OSError as error:
        raise Problem(f"cannot read {folder}: {error.strerror}") from None
    names, problems = [], []
    for entry in entries:
        if not SNAPSHOT.fullmatch(entry.name):
            continue
        try:
            # lstat and not is_file(), which newer Pythons let hide a disk error.
            if stat.S_ISDIR(entry.lstat().st_mode) and stat.S_ISREG(
                (entry / ".complete").lstat().st_mode
            ):
                names.append(entry.name)
        except FileNotFoundError:
            continue
        except OSError as error:
            problems.append(f"{entry.name} cannot be read: {error.strerror}")
    return sorted(names, reverse=True), problems


def copies(bucket):
    """{snapshot: {file name: (size, etag)}} of everything in the bucket."""
    found = {}
    for key, stored in bucket.objects(PREFIX).items():
        name, _, file = key[len(PREFIX) :].partition("/")
        if SNAPSHOT.fullmatch(name) and file:
            found.setdefault(name, {})[file] = stored
    return found


def sealed(files):
    return SEAL in files and SUMS in files and "database.dump.enc" in files


def send(bucket, key, folder, name, stored):
    """Copy one snapshot; the seal goes last."""
    already = {f"{PREFIX}{name}/{file}": kept for file, kept in stored.items()}
    sums = (folder / name / SUMS).read_bytes()
    for file_name, expected in parse_sums(sums).items():
        with open(folder / name / file_name, "rb") as file:
            checked(file, expected, f"{name}/{file_name}")
            bucket.put(f"{PREFIX}{name}/{file_name}", file, already)
    for file_name, content in ((SUMS, sums), (SEAL, seal_of(key, name, sums))):
        with tempfile.TemporaryFile() as file:
            file.write(content)
            bucket.put(f"{PREFIX}{name}/{file_name}", file, already)


def taken_at(name):
    at = datetime.datetime.strptime(name, "%Y%m%dT%H%M%SZ")
    return at.strftime("%Y-%m-%dT%H:%M:%SZ")


def write_status(path, finished_at, ok, size=None):
    """The Console's backup status; readable by the API, replaced whole."""
    status = {"finished_at": finished_at, "ok": ok}
    if size is not None:
        status["size_bytes"] = size
    waiting = path.with_name(path.name + ".new")
    with open(waiting, "w", encoding="utf-8") as file:
        json.dump(status, file)
        file.write("\n")
        os.fchmod(file.fileno(), 0o644)
    os.replace(waiting, path)


def last_copy(path):
    """The time and size of the newest copy, as the last status said."""
    try:
        with open(path, encoding="utf-8") as file:
            status = json.load(file)
        return str(status["finished_at"]), int(status["size_bytes"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def write_failed(path):
    """Failed, still with the time of the newest copy when one is known."""
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    at, size = last_copy(path) or (now, None)
    write_status(path, at, False, size)


def copy_all(settings, key_file, folder):
    """Copy what is missing.

    Returns the newest snapshot in the bucket with its size, or None, and what
    went wrong with single snapshots.
    """
    bucket, key = read_settings(settings), read_key(key_file)
    names, problems = finished_snapshots(folder)
    if not names:
        raise Problem("; ".join([*problems, f"there is no finished backup in {folder}"]))
    stored = copies(bucket)
    for name in names:
        if sealed(stored.get(name, {})):
            continue
        try:
            send(bucket, key, folder, name, stored.get(name, {}))
        except FileNotFoundError:
            # The backup job keeps its newest 14 and may drop one meanwhile.
            if (folder / name).exists():
                problems.append(f"{name} has a file missing")
            else:
                say(f"{name} was removed here before it was copied")
            continue
        except Problem as problem:
            # One bad snapshot must not keep the others here.
            problems.append(str(problem))
            continue
        except OSError as error:
            problems.append(f"{name} cannot be read: {error.strerror}")
            continue
        say(f"copied {name}")
    stored = copies(bucket)
    whole = [name for name, files in stored.items() if sealed(files)]
    if not whole:
        return None, [*problems, "the bucket holds no finished copy"]
    newest = max(whole)
    return (newest, sum(size for size, _ in stored[newest].values())), problems


def run(options):
    try:
        newest, problems = copy_all(options.config, options.key, options.backups)
    except Exception:
        write_failed(options.status)
        raise
    if newest is None:
        write_failed(options.status)
    else:
        # The time of the newest snapshot that is off the server, not of this
        # run: when backups stop, the Console sees it grow old.
        name, size = newest
        write_status(options.status, taken_at(name), not problems, size)
        say(f"newest copy: {name}, {size} bytes")
    if problems:
        raise Problem("; ".join(problems))


def after(options):
    # systemd tells how the service ended; a run it had to stop (too long, too
    # much memory) could not write its own status.
    if os.environ.get("SERVICE_RESULT", "success") != "success":
        write_failed(options.status)


def check(options):
    bucket = read_settings(options.config)
    read_key(options.key)
    bucket.objects(PREFIX)
    say("ok: the access key can list the bucket")

    try:
        bucket.ask("read the bucket's rules", "GET", query={"lifecycle": ""})
        may_configure = True
    except Refused as error:
        if error.status not in (401, 403, 404):
            raise
        may_configure = error.status == 404
    if may_configure:
        raise Problem(
            "this access key can change the bucket's rules, so it could remove the "
            "lock; make one with Object Read & Write for this bucket only"
        )
    say("ok: the access key cannot change the bucket's rules")

    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    key = f"{PREFIX}lock-check/{now}"
    with tempfile.TemporaryFile() as file:
        file.write(b"Kawave checks that a stored object cannot be deleted.\n")
        bucket.put(key, file, {})
    try:
        bucket.ask("delete the test object", "DELETE", key)
    except Refused as error:
        if error.code != "ObjectLockedByBucketPolicy":
            raise
        say("ok: a stored object cannot be deleted")
        return
    raise Problem(
        "a stored object could be deleted; add the bucket lock rule "
        f"for the prefix {PREFIX} first"
    )


def show(options):
    stored = copies(read_settings(options.config))
    for name in sorted(stored, reverse=True):
        size = sum(size for size, _ in stored[name].values())
        say(f"{name}  {size:>12}  {'finished' if sealed(stored[name]) else 'unfinished'}")
    if not stored:
        say("no copies yet")


def fetch(options):
    if not SNAPSHOT.fullmatch(options.name):
        raise Problem("the name looks like 20270101T040000Z; see `list`")
    bucket, key = read_settings(options.config), read_key(options.key)
    prefix = f"{PREFIX}{options.name}/"
    try:
        os.mkdir(options.folder, 0o700)
    except OSError as error:
        raise Problem(f"cannot make {options.folder}: {error.strerror}") from None

    def download(name):
        path = options.folder / name
        with open(os.open(path, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600), "w+b") as file:
            bucket.ask(f"fetch {name}", "GET", prefix + name, sink=file)
        return path

    sums = download(SUMS).read_bytes()
    if not hmac.compare_digest(download(SEAL).read_bytes(), seal_of(key, options.name, sums)):
        raise Problem("the seal does not match: a changed copy, or another backup key")
    for name, expected in parse_sums(sums).items():
        with open(download(name), "rb") as file:
            checked(file, expected, name)
        say(f"ok: {name}")
    say(f"{options.name} is complete and unchanged in {options.folder}")


def arguments(argv):
    parser = argparse.ArgumentParser(description="Off-server copies of the Kawave backups.")
    parser.add_argument("--config", type=Path, default=CONFIG)
    parser.add_argument("--key", type=Path, default=KEY_FILE)
    parser.add_argument("--backups", type=Path, default=BACKUPS)
    parser.add_argument("--status", type=Path, default=STATUS)
    parser.set_defaults(work=run)
    commands = parser.add_subparsers()
    commands.add_parser("run").set_defaults(work=run)
    commands.add_parser("after").set_defaults(work=after)
    commands.add_parser("check").set_defaults(work=check)
    commands.add_parser("list").set_defaults(work=show)
    fetching = commands.add_parser("fetch")
    fetching.add_argument("name")
    fetching.add_argument("folder", type=Path)
    fetching.set_defaults(work=fetch)
    return parser.parse_args(argv)


def main(argv=None):
    options = arguments(argv)
    try:
        options.work(options)
    except Problem as problem:
        complain(f"off-server backup: {problem}")
        return 1
    except OSError as error:
        complain(f"off-server backup: {error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
