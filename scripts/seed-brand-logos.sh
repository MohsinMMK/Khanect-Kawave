#!/usr/bin/env bash
set -euo pipefail
# Preview by default. --apply posts through authenticated API; --force replaces existing logos.
python3 - "$@" <<'PY'
import argparse
import base64
import json
import os
import pathlib
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import http.cookiejar

source = pathlib.Path(os.environ.get('MOBITRON_LOGOS', '/Users/mohsinkhan/Documents/Khanect/Personal/Mobitron/public/brand-logos'))
parser = argparse.ArgumentParser(description='Preview Mobitron brand logos; --apply sends to isolated Khanect API')
parser.add_argument('--apply', action='store_true')
parser.add_argument('--force', action='store_true')
parser.add_argument('--api-url', default='http://127.0.0.1:18100')
parser.add_argument('--origin', default='http://127.0.0.1:15200')
parser.add_argument('--username')
parser.add_argument('--password-file')
args = parser.parse_args()
if args.force and not args.apply:
    parser.error('--force requires --apply')
try:
    source_fd = os.open(source, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
except OSError as error:
    parser.error(f'logo directory must be a real directory (no symlinks): {source} ({error})')
priority = {'.svg': 0, '.webp': 1, '.png': 2}
mime = {'.webp': 'image/webp', '.png': 'image/png'}
overrides = {'oneplus': 'OnePlus', 'iqoo': 'iQOO', 'realme': 'realme', 'nothing': 'Nothing', 'dynabook': 'Dynabook', 'hp': 'HP', 'lg': 'LG', 'msi': 'MSI', 'jbl': 'JBL', 'mi': 'MI'}
selected = {}
for entry in sorted(os.listdir(source_fd)):
    file = pathlib.Path(entry)
    try:
        if not stat.S_ISREG(os.stat(entry, dir_fd=source_fd, follow_symlinks=False).st_mode):
            continue
    except OSError:
        continue
    if file.suffix.lower() not in priority or file.name.lower().endswith('.tmp'):
        continue
    key = re.sub(r'^logos-', '', file.stem, flags=re.IGNORECASE).lower()
    if not key:
        continue
    if key not in selected or (priority[file.suffix.lower()], file.name) < (priority[selected[key].suffix.lower()], selected[key].name):
        selected[key] = file
for key, file in sorted(selected.items()):
    print(f'{overrides.get(key, key.replace("-", " ").title())} -> {file.name}' + (' (rasterize to PNG)' if file.suffix.lower() == '.svg' else ''))
if not args.apply:
    print('Preview only. Pass --apply --username NAME --password-file FILE to write.')
    sys.exit(0)
if not args.username or not args.password_file:
    parser.error('--apply requires --username and --password-file')
sips = shutil.which('sips')
magick = shutil.which('magick')
if any(file.suffix.lower() == '.svg' for file in selected.values()) and not (sips or magick):
    parser.error('SVG seeds require `sips` or ImageMagick `magick` for PNG rasterization; install a rasterizer before --apply')
parsed = urllib.parse.urlsplit(args.api_url)
if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', 'localhost') or parsed.port != 18100:
    parser.error('--api-url must point to isolated loopback API port 18100; never seed protected services')
api = args.api_url.rstrip('/')
cookies = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))
def request(method, path, payload=None):
    headers = {'Origin': args.origin}
    csrf = next((cookie.value for cookie in cookies if cookie.name == 'khanect_csrf'), None)
    if csrf and method not in ('GET', 'HEAD'):
        headers['x-csrf-token'] = csrf
    data = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(payload).encode()
    try:
        with opener.open(urllib.request.Request(api + path, data=data, headers=headers, method=method), timeout=25) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f'{method} {path}: HTTP {error.code} {error.read().decode(errors="replace")[:300]}') from error
request('POST', '/api/auth/login', {'username': args.username, 'password': pathlib.Path(args.password_file).read_text().rstrip('\r\n')})
existing = {item['name'].lower(): item for item in request('GET', '/api/brands')}
for key, file in sorted(selected.items()):
    name = overrides.get(key, key.replace('-', ' ').title())
    prior = existing.get(name.lower())
    if prior and prior['has_logo'] and not args.force:
        print(f'SKIP {name}: existing logo (use --force to replace)')
        continue
    try:
        descriptor = os.open(file.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=source_fd)
        with os.fdopen(descriptor, 'rb') as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                print(f'SKIP {name}: not a regular file')
                continue
            raw = stream.read(512 * 1024 + 1)
    except OSError as error:
        print(f'SKIP {name}: cannot read without following links ({error})')
        continue
    if len(raw) > 512 * 1024:
        print(f'SKIP {name}: exceeds logo cap')
        continue
    if file.suffix.lower() == '.svg':
        try:
            if sips:
                # sips needs a path; use private copies, never reopen source by pathname.
                with tempfile.TemporaryDirectory() as directory:
                    svg = pathlib.Path(directory) / 'source.svg'
                    png = pathlib.Path(directory) / 'output.png'
                    svg.write_bytes(raw)
                    subprocess.run([sips, '-s', 'format', 'png', '-Z', '320', str(svg), '--out', str(png)],
                                   capture_output=True, timeout=25, check=True)
                    if png.stat().st_size > 512 * 1024:
                        raise RuntimeError(f'SVG rasterization exceeds logo cap for {file.name}')
                    raw = png.read_bytes()
            else:
                rendered = subprocess.run(
                    [magick, '-limit', 'memory', '128MiB', '-limit', 'map', '128MiB',
                     '-limit', 'disk', '0', '-limit', 'time', '20', '-background', 'none',
                     '-density', '192', 'svg:-', '-resize', '320x320>', 'png32:-'],
                    input=raw, capture_output=True, timeout=25, check=True,
                )
                raw = rendered.stdout
        except (OSError, subprocess.SubprocessError) as error:
            raise RuntimeError(f'SVG rasterization failed for {file.name}: {error}') from error
        if not raw.startswith(b'\x89PNG\r\n\x1a\n') or len(raw) > 512 * 1024:
            raise RuntimeError(f'SVG rasterization produced invalid or oversized PNG for {file.name}')
        logo_mime = 'image/png'
    else:
        logo_mime = mime[file.suffix.lower()]
    payload = {'logo_base64': base64.b64encode(raw).decode('ascii'), 'logo_mime': logo_mime}
    if prior:
        request('PATCH', '/api/brands/' + urllib.parse.quote(prior['id']), payload)
        print(f'UPDATED {name}')
    else:
        request('POST', '/api/brands', {'name': name, **payload})
        print(f'CREATED {name}')
PY
