import contextlib
import hashlib
import http.server
import importlib.util
import io
import json
from pathlib import Path
import socketserver
import stat
import tempfile
import threading
import unittest
from unittest.mock import patch
import urllib.parse


SPEC = importlib.util.spec_from_file_location(
    "kawave_offsite", Path(__file__).resolve().parents[1] / "vps" / "kawave-offsite-backup.py"
)
assert SPEC is not None and SPEC.loader is not None
OFFSITE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(OFFSITE)

KEY_ID, SECRET = "test-key-id", "test-secret-key"
OLD, NEW = "20270101T040000Z", "20270102T040000Z"


class Storage(socketserver.ThreadingTCPServer):
    """The part of R2 this program meets, with a bucket lock on `kawave/`."""

    daemon_threads = True

    def __init__(self):
        # Not an HTTPServer: that one looks up the computer's name first, slowly.
        super().__init__(("127.0.0.1", 0), Answer)
        self.port = self.server_address[1]
        self.objects: dict[str, bytes] = {}
        self.writes: list[str] = []
        self.locked = True
        self.key_may_configure = False
        # Answers sent instead of the real one, first come first served.
        self.trouble: list[int] = []
        self.lose_next_answer = False
        self.page = 1000


class Answer(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: Storage

    def log_message(self, format, *args):
        pass

    def reply(self, status, body=b"", headers=None):
        self.send_response(status)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def refuse(self, status, code):
        self.reply(status, f"<Error><Code>{code}</Code></Error>".encode())

    def begin(self):
        """Reads the request whole and checks its signature and its hash."""
        size = int(self.headers.get("Content-Length") or 0)
        self.body = self.rfile.read(size)
        path, _, query = self.path.partition("?")
        self.key = urllib.parse.unquote(path).removeprefix("/shop-copies").lstrip("/")
        self.query = dict(urllib.parse.parse_qsl(query, keep_blank_values=True))
        given = self.headers["Authorization"]
        names = given.split("SignedHeaders=")[1].split(",")[0].split(";")
        expected = OFFSITE.authorization(
            KEY_ID,
            SECRET,
            "auto",
            self.command,
            path,
            query,
            {name: self.headers[name] for name in names},
        )
        if given != expected or {"host", "x-amz-date"} - set(names):
            self.refuse(403, "SignatureDoesNotMatch")
            return False
        if hashlib.sha256(self.body).hexdigest() != self.headers["x-amz-content-sha256"]:
            self.refuse(400, "XAmzContentSHA256Mismatch")
            return False
        if self.server.trouble:
            self.refuse(self.server.trouble.pop(0), "InternalError")
            return False
        return True

    def do_GET(self):
        if not self.begin():
            return
        objects = self.server.objects
        if "lifecycle" in self.query:
            if self.server.key_may_configure:
                return self.refuse(404, "NoSuchLifecycleConfiguration")
            return self.refuse(403, "AccessDenied")
        if self.key:
            if self.key not in objects:
                return self.refuse(404, "NoSuchKey")
            return self.reply(200, objects[self.key])
        keys = sorted(key for key in objects if key.startswith(self.query["prefix"]))
        start = int(self.query.get("continuation-token", "0"))
        shown = keys[start : start + self.server.page]
        more = start + self.server.page < len(keys)
        items = "".join(
            f"<Contents><Key>{key}</Key><Size>{len(objects[key])}</Size>"
            f"<ETag>&quot;{hashlib.md5(objects[key]).hexdigest()}&quot;</ETag></Contents>"
            for key in shown
        )
        token = f"<NextContinuationToken>{start + self.server.page}</NextContinuationToken>"
        self.reply(
            200,
            (
                '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
                f"<IsTruncated>{str(more).lower()}</IsTruncated>{token if more else ''}{items}"
                "</ListBucketResult>"
            ).encode(),
        )

    def do_PUT(self):
        if not self.begin():
            return
        if self.key in self.server.objects:
            # The lock is looked at before If-None-Match.
            if self.server.locked:
                return self.refuse(409, "ObjectLockedByBucketPolicy")
            if self.headers["If-None-Match"] == "*":
                return self.refuse(412, "PreconditionFailed")
        self.server.objects[self.key] = self.body
        self.server.writes.append(self.key)
        if self.server.lose_next_answer:
            self.server.lose_next_answer = False
            self.close_connection = True
            return
        self.reply(200)

    def do_DELETE(self):
        if not self.begin():
            return
        if self.server.locked:
            return self.refuse(409, "ObjectLockedByBucketPolicy")
        self.server.objects.pop(self.key, None)
        self.reply(204)


class SignatureTests(unittest.TestCase):
    def test_signs_the_example_amazon_publishes(self):
        # "Example: GET Object" in Amazon S3's Signature Version 4 guide.
        given = OFFSITE.authorization(
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "us-east-1",
            "GET",
            "/test.txt",
            "",
            {
                "Host": "examplebucket.s3.amazonaws.com",
                "Range": "bytes=0-9",
                "x-amz-content-sha256": OFFSITE.EMPTY_SHA256,
                "x-amz-date": "20130524T000000Z",
            },
        )
        self.assertTrue(
            given.endswith(
                "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
            ),
            given,
        )


class OffsiteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.backups = self.root / "backups"
        self.backups.mkdir()
        self.status = self.root / "status.json"
        self.key = self.root / "backup.key"
        self.key.write_text("k" * 64 + "\n")
        self.key.chmod(0o600)

        self.storage = Storage()
        thread = threading.Thread(target=self.storage.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.storage.server_close)
        self.addCleanup(self.storage.shutdown)
        self.config = self.root / "offsite.env"
        self.configure(f"http://127.0.0.1:{self.storage.port}")

        waits = patch.object(OFFSITE.time, "sleep")
        self.sleep = waits.start()
        self.addCleanup(waits.stop)

    def configure(self, endpoint, secret=SECRET):
        self.config.write_text(
            "# Off-server copies\n"
            f"OFFSITE_ENDPOINT={endpoint}\nOFFSITE_BUCKET=shop-copies\n"
            f"OFFSITE_ACCESS_KEY_ID={KEY_ID}\nOFFSITE_SECRET_ACCESS_KEY={secret}\n"
        )
        self.config.chmod(0o600)

    def snapshot(self, name, database=b"rows", finished=True):
        folder = self.backups / name
        folder.mkdir()
        lines = []
        for file_name, content in (
            ("database.dump.enc", database),
            ("config-release.tar.gz.enc", b"files " * 1000),
        ):
            content = b"Salted__" + content + name.encode()
            (folder / file_name).write_bytes(content)
            lines.append(f"{hashlib.sha256(content).hexdigest()}  {file_name}\n")
        (folder / "SHA256SUMS").write_text("".join(lines))
        (folder / "manifest.txt").write_text("RELEASE=somewhere\n")
        if finished:
            (folder / ".complete").touch()
        return folder

    def call(self, *arguments):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = OFFSITE.main(
                [
                    *("--config", str(self.config), "--key", str(self.key)),
                    *("--backups", str(self.backups), "--status", str(self.status)),
                    *arguments,
                ]
            )
        for text in (out.getvalue(), err.getvalue()):
            self.assertNotIn(SECRET, text)
            self.assertNotIn("k" * 64, text)
        return code, out.getvalue() + err.getvalue()

    def said(self):
        return json.loads(self.status.read_text())

    def test_copies_finished_snapshots_once_newest_first_with_the_seal_last(self):
        self.snapshot(OLD)
        self.snapshot(NEW)
        self.snapshot("20270103T040000Z", finished=False)
        (self.backups / ".pending-20270104T040000Z").mkdir()
        code, text = self.call()
        self.assertEqual(code, 0, text)
        files = ["database.dump.enc", "config-release.tar.gz.enc", "SHA256SUMS", "SHA256SUMS.hmac"]
        self.assertEqual(
            self.storage.writes,
            [f"kawave/{name}/{file}" for name in (NEW, OLD) for file in files],
        )
        sizes = sum(
            len(content) for key, content in self.storage.objects.items() if NEW in key
        )
        self.assertEqual(
            self.said(),
            {"finished_at": "2027-01-02T04:00:00Z", "ok": True, "size_bytes": sizes},
        )
        # The API reads it as another user.
        self.assertEqual(stat.S_IMODE(self.status.stat().st_mode), 0o644)
        self.assertEqual(self.call("run")[0], 0)
        self.assertEqual(len(self.storage.writes), 8, "nothing is sent twice")

    def test_every_object_is_seen_on_a_bucket_of_many_pages(self):
        self.snapshot(OLD)
        self.snapshot(NEW)
        self.assertEqual(self.call()[0], 0)
        self.storage.page = 3
        self.assertEqual(self.call()[0], 0)
        self.assertEqual(len(self.storage.writes), 8)
        code, text = self.call("list")
        self.assertEqual(code, 0)
        self.assertEqual([line.split()[0] for line in text.splitlines()], [NEW, OLD])
        self.assertNotIn("unfinished", text)

    def test_goes_on_where_an_interrupted_copy_stopped(self):
        folder = self.snapshot(NEW)
        name = f"kawave/{NEW}/database.dump.enc"
        self.storage.objects[name] = (folder / "database.dump.enc").read_bytes()
        self.assertIn("unfinished", self.call("list")[1])
        self.assertEqual(self.call()[0], 0)
        self.assertNotIn(name, self.storage.writes)
        self.assertEqual(len(self.storage.writes), 3)

    def test_an_answer_that_got_lost_is_not_a_failure(self):
        self.snapshot(NEW)
        for locked in (True, False):
            self.storage.objects.clear()
            self.storage.locked = locked
            self.storage.lose_next_answer = True
            code, text = self.call()
            self.assertEqual(code, 0, text)

    def test_waits_out_short_trouble_and_reports_long_trouble(self):
        self.snapshot(NEW)
        self.storage.trouble = [500, 503, 429]
        self.assertEqual(self.call()[0], 0)
        self.assertEqual(self.sleep.call_count, 3)
        self.storage.trouble = [500] * 4
        code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn("InternalError", text)
        # Failed, and still the time of the newest copy that is safe.
        self.assertEqual(
            {**self.said(), "size_bytes": None},
            {"finished_at": "2027-01-02T04:00:00Z", "ok": False, "size_bytes": None},
        )

    def test_a_snapshot_folder_that_cannot_be_opened_does_not_hold_back_the_others(self):
        self.snapshot(OLD)
        self.snapshot(NEW)
        real = Path.lstat

        def failing(path):
            if path.name == ".complete" and path.parent.name == OLD:
                raise OSError(5, "Input/output error")
            return real(path)

        with patch.object(Path, "lstat", failing):
            code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn(f"{OLD} cannot be read: Input/output error", text)
        self.assertEqual(self.said()["finished_at"], "2027-01-02T04:00:00Z")
        self.assertFalse(self.said()["ok"])

    def test_a_run_that_was_stopped_is_marked_failed(self):
        self.snapshot(NEW)
        self.assertEqual(self.call()[0], 0)
        good = self.said()
        for result, ok in (("success", True), ("timeout", False), ("oom-kill", False)):
            with patch.dict(OFFSITE.os.environ, {"SERVICE_RESULT": result}):
                self.assertEqual(self.call("after")[0], 0)
            self.assertEqual(self.said(), {**good, "ok": ok})

    def test_a_snapshot_the_disk_cannot_read_does_not_hold_back_the_others(self):
        self.snapshot(OLD)
        self.snapshot(NEW)
        real = OFFSITE.checked

        def failing(file, expected, label):
            if label.startswith(NEW):
                raise OSError(5, "Input/output error")
            return real(file, expected, label)

        with patch.object(OFFSITE, "checked", failing):
            code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn(f"{NEW} cannot be read: Input/output error", text)
        self.assertEqual(self.said()["finished_at"], "2027-01-01T04:00:00Z")
        self.assertFalse(self.said()["ok"])

    def test_never_leaves_other_contents_unnoticed(self):
        self.snapshot(NEW)
        self.storage.objects[f"kawave/{NEW}/database.dump.enc"] = b"something else"
        code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn("other contents", text)
        self.assertNotIn(f"kawave/{NEW}/SHA256SUMS.hmac", self.storage.objects)

    def test_a_damaged_or_open_backup_is_not_sent_but_the_others_are(self):
        damaged = self.snapshot(NEW)
        (damaged / "database.dump.enc").write_bytes(b"Salted__cut")
        self.snapshot(OLD)
        code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn("does not match", text)
        self.assertEqual({key.split("/")[1] for key in self.storage.objects}, {OLD})
        self.assertFalse(self.said()["ok"])

        content = b"PGDMP not encrypted"
        (damaged / "database.dump.enc").write_bytes(content)
        (damaged / "SHA256SUMS").write_text(
            f"{hashlib.sha256(content).hexdigest()}  database.dump.enc\n"
        )
        self.assertIn("is not encrypted", self.call()[1])
        for line in ("../../kawave.env", "/etc/khanect/kawave.env", "manifest.txt"):
            (damaged / "SHA256SUMS").write_text(f"{'a' * 64}  {line}\n")
            self.assertIn("not expected", self.call()[1])
        self.assertEqual({key.split("/")[1] for key in self.storage.objects}, {OLD})

    def test_a_snapshot_dropped_by_the_backup_job_meanwhile_is_no_failure(self):
        self.snapshot(OLD)
        self.snapshot(NEW)
        real = OFFSITE.send

        def dropped(bucket, key, folder, name, stored):
            if name == OLD:
                for file in (folder / name).iterdir():
                    file.unlink()
                (folder / name).rmdir()
            return real(bucket, key, folder, name, stored)

        with patch.object(OFFSITE, "send", dropped):
            code, text = self.call()
        self.assertEqual(code, 0, text)
        self.assertIn("removed here before", text)

    def test_the_status_tells_when_there_is_nothing_or_no_access(self):
        code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn("no finished backup", text)
        self.assertFalse(self.said()["ok"])
        self.snapshot(NEW)
        self.status.unlink()
        self.configure(f"http://127.0.0.1:{self.storage.port}", secret="wrong")
        code, text = self.call()
        self.assertEqual(code, 1)
        self.assertIn("SignatureDoesNotMatch", text)
        self.assertFalse(self.said()["ok"])

    def test_check_wants_a_lock_and_a_key_that_cannot_lift_it(self):
        code, text = self.call("check")
        self.assertEqual(code, 0, text)
        self.assertIn("cannot be deleted", text)
        self.assertEqual(self.call("list")[1], "no copies yet\n")

        self.storage.key_may_configure = True
        code, text = self.call("check")
        self.assertEqual(code, 1)
        self.assertIn("Object Read & Write", text)

        self.storage.key_may_configure = False
        self.storage.locked = False
        code, text = self.call("check")
        self.assertEqual(code, 1)
        self.assertIn("bucket lock rule", text)

    def test_fetch_gives_back_the_same_files_and_notices_any_change(self):
        source = self.snapshot(NEW)
        self.snapshot(OLD)
        self.assertEqual(self.call()[0], 0)
        target = self.root / "back"
        code, text = self.call("fetch", NEW, str(target))
        self.assertEqual(code, 0, text)
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o700)
        for name in ("database.dump.enc", "config-release.tar.gz.enc", "SHA256SUMS"):
            self.assertEqual((target / name).read_bytes(), (source / name).read_bytes())
            self.assertEqual(stat.S_IMODE((target / name).stat().st_mode), 0o600)
        self.assertEqual(self.call("fetch", NEW, str(target))[0], 1, "never into a used folder")

        # An older snapshot passed off as this one, whole and with its seal.
        kept = dict(self.storage.objects)
        for key in kept:
            if NEW in key:
                self.storage.objects[key] = kept[key.replace(NEW, OLD)]
        code, text = self.call("fetch", NEW, str(self.root / "swapped"))
        self.assertEqual(code, 1)
        self.assertIn("seal does not match", text)

        self.storage.objects = {**kept, f"kawave/{NEW}/database.dump.enc": b"Salted__other"}
        code, text = self.call("fetch", NEW, str(self.root / "changed"))
        self.assertEqual(code, 1)
        self.assertIn("does not match SHA256SUMS", text)

        # The key kept elsewhere may have lost its last newline.
        self.storage.objects = kept
        self.key.write_text("k" * 64)
        self.assertEqual(self.call("fetch", NEW, str(self.root / "again"))[0], 0)

    def test_secrets_others_can_read_and_plain_http_are_refused(self):
        self.snapshot(NEW)
        self.config.chmod(0o644)
        self.assertIn("can be read by others", self.call()[1])
        self.configure("http://storage.example.com")
        self.assertIn("https://", self.call()[1])
        self.configure("https://storage.example.com/shop-copies")
        self.assertIn("without the bucket", self.call()[1])
        self.assertFalse(self.storage.writes)


if __name__ == "__main__":
    unittest.main()
