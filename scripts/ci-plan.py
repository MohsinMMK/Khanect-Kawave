#!/usr/bin/env python3
"""Conservative CI selection. Missing/ambiguous history selects full checks."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "scripts/ci-integration-shards.json"
MEDIA_ISOLATION_TEST = "live_tests_tenancy::live::two_business_isolation_guessed_ids_media_import_report_readiness_parallel"
# Prose that no check reads. DESIGN.md is not here: the frontend lane lints it.
DOCS = {"README.md", "AGENTS.md"}
FRONTEND_LEAF_FEATURES = {
    "catalog", "devices", "home", "inventory", "parties", "purchases",
    "reports", "sales", "sell", "trade-in", "warranty",
}
CRITICAL_FRONTEND_ROUTES = {
    "frontend/src/routes/_app/money.tsx", "frontend/src/routes/_app/accounting.tsx",
}
MEDIA_FILES = {
    "backend/src/domain/catalog_media.rs", "backend/src/http/catalog_media.rs",
    "backend/src/live_tests_catalog_media.rs",
}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def is_docs(path):
    return path in DOCS or (path.startswith("docs/") and path.endswith(".md"))


def parse_diff(data):
    """Consume NUL-delimited name-status output; never split paths on whitespace."""
    tokens = data.decode("utf-8", errors="strict").split("\0")
    if tokens[-1] != "":
        raise ValueError("incomplete git diff")
    tokens.pop()
    entries = []
    index = 0
    while index < len(tokens):
        status = tokens[index]
        index += 1
        count = 2 if status.startswith(("R", "C")) else 1
        if not re.fullmatch(r"[ACDMRTUXB][0-9]*", status) or index + count > len(tokens):
            raise ValueError("invalid git diff status")
        paths = tokens[index:index + count]
        index += count
        if any(not path or path.startswith("/") or ".." in Path(path).parts for path in paths):
            raise ValueError("invalid git diff path")
        entries.append({"status": status, "paths": paths})
    return entries


def selected_tests(scope):
    manifest = json.loads(MANIFEST.read_text())
    tests = [test["name"] for shard in manifest["shards"] for test in shard["tests"]]
    if len(tests) != len(set(tests)) or not tests:
        raise ValueError("invalid integration manifest")
    if scope == "full":
        return sorted(tests)
    if scope == "media":
        selected = sorted(test for test in tests if test.startswith("live_tests_catalog_media::") or test == MEDIA_ISOLATION_TEST)
        if MEDIA_ISOLATION_TEST not in selected or not any(test.startswith("live_tests_catalog_media::") for test in selected):
            raise ValueError("media integration mapping or tenant guard missing")
        return selected
    return []


def classify(entries, trusted=False, fallback=None):
    full = trusted or fallback is not None
    frontend = backend = False
    reasons = [fallback] if fallback else []
    if trusted:
        reasons.append("trusted full merge/release gate")
    for entry in entries:
        if all(is_docs(path) for path in entry["paths"]):
            continue
        if entry["status"] != "M":
            full = True
            reasons.append("new/renamed/deleted/ambiguous path status: " + entry["status"])
        for path in entry["paths"]:
            if path in MEDIA_FILES:
                backend = True
            elif path.startswith(("frontend/src/features/documents/", "frontend/src/features/money/",
                                  "frontend/src/features/accounting/", "frontend/src/routes/_app/documents/",
                                  "frontend/src/routes/_app/settings/",
                                  "frontend/src/features/auth/", "frontend/src/features/settings/",
                                  "frontend/src/features/identity/", "frontend/src/features/business/",
                                  "frontend/src/features/onboarding/")) or path in CRITICAL_FRONTEND_ROUTES:
                full = True
                reasons.append("auth/team/settings/renderer/financial frontend: " + path)
            elif path.startswith("frontend/src/features/") and path.split("/")[3] in FRONTEND_LEAF_FEATURES:
                frontend = True
            elif path.startswith("frontend/src/routes/_app/"):
                frontend = True
            elif is_docs(path):
                pass
            else:
                full = True
                reasons.append("critical/shared/config/unknown: " + path)
    frontend = frontend or full
    backend = backend or full
    scope = "full" if full else "media" if backend else "none"
    selected = selected_tests(scope)
    selected_set = set(selected)
    shards = json.loads(MANIFEST.read_text())["shards"]
    matrix = {"include": [{"shard": shard["index"]} for shard in shards
                           if any(t["name"] in selected_set for t in shard["tests"])]}
    # Job-level `if` precedes matrix expansion; keep its value structurally valid when skipped.
    if not matrix["include"]:
        matrix["include"] = [{"shard": 0}]
    return {
        "version": 1, "full": full, "docs_only": False, "frontend": frontend, "backend": backend,
        "python": True, "security": True, "integration": bool(selected), "release": False,
        "integration_scope": scope, "integration_tests": selected,
        "matrix": matrix, "reasons": sorted(set(reasons)), "changes": entries,
    }


def last_validated_main(head, environ=os.environ):
    """Newest main commit whose push run succeeded and that is an ancestor of head.

    A successful main run means full validation, or a docs-only run whose own base was
    validated, so its code is release-checked. None (full gate) when anything is unclear.
    """
    workflow = re.fullmatch(r"[^/]+/[^/]+/\.github/workflows/([A-Za-z0-9_.-]+\.ya?ml)@.+",
                            environ.get("GITHUB_WORKFLOW_REF", ""))
    token, repository = environ.get("GITHUB_TOKEN"), environ.get("GITHUB_REPOSITORY", "")
    if not workflow or not token or not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        return None
    request = urllib.request.Request(
        f"{environ.get('GITHUB_API_URL', 'https://api.github.com')}/repos/{repository}/actions/workflows/"
        f"{workflow.group(1)}/runs?branch=main&event=push&status=success&per_page=50",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            runs = json.load(response)["workflow_runs"]
    except (OSError, ValueError, KeyError, TypeError, urllib.error.URLError):
        return None
    for run in runs:
        if not isinstance(run, dict):
            continue
        sha = run.get("head_sha")
        if run.get("conclusion") != "success" or not isinstance(sha, str) or sha == head \
                or not re.fullmatch(r"[0-9a-f]{40}", sha):
            continue
        try:
            git("merge-base", "--is-ancestor", sha, head)
        except subprocess.CalledProcessError:
            continue
        return sha
    return None


def docs_only_push(head, validated_main):
    """Plan without lanes when everything since the last validated main commit is prose."""
    base = validated_main(head) if validated_main else None
    if base is None:
        return None
    entries = parse_diff(git("diff", "--name-status", "-z", "--find-renames", base, head, "--"))
    if not entries or not all(is_docs(path) for item in entries for path in item["paths"]):
        return None
    plan = classify(entries)
    plan["docs_only"] = True
    plan["reasons"] = [f"docs-only since validated main {base}"]
    return plan


def plan_for_event(event, payload, validated_main=None):
    trusted = event in {"push", "workflow_dispatch", "merge_group"}
    if event == "pull_request":
        base = payload["pull_request"]["base"]["sha"]
        head = payload["pull_request"]["head"]["sha"]
    elif event == "push":
        base, head = payload["before"], payload["after"]
    elif event in {"workflow_dispatch", "merge_group"}:
        return classify([], trusted=True)
    else:
        return classify([], fallback="unsupported event")
    # Never interpolate revisions into a shell or accept revision options.
    if not all(re.fullmatch(r"[0-9a-f]{40}", value) for value in (base, head)):
        raise ValueError("event revisions must be complete SHA-1 object names")
    if set(base) == {"0"} or set(head) == {"0"}:
        return classify([], trusted=trusted, fallback="new/deleted ref has no comparison base")
    try:
        if event == "pull_request":
            bases = git("merge-base", "--all", base, head).decode().splitlines()
            if len(bases) != 1 or not re.fullmatch(r"[0-9a-f]{40}", bases[0]):
                return classify([], fallback="comparison has ambiguous or invalid merge bases")
            base = bases[0]
        elif event == "push" and payload.get("ref") == "refs/heads/main":
            # Compared with the last validated main run, not `before`: a cancelled code run must
            # not be skipped by the docs-only push that cancelled it.
            plan = docs_only_push(head, validated_main)
            if plan is not None:
                return plan
        entries = parse_diff(git("diff", "--name-status", "-z", "--find-renames", base, head, "--"))
    except (subprocess.CalledProcessError, UnicodeError, ValueError):
        return classify([], trusted=trusted, fallback="comparison history unavailable or ambiguous")
    return classify(entries, trusted=trusted)


def local_plan(base):
    # Resolve first; use an object ID for the diff. Diff includes staged/unstaged tracked work.
    if base.startswith("-"):
        raise ValueError("invalid local base")
    try:
        base_sha = git("rev-parse", "--verify", base + "^{commit}").decode().strip()
        entries = parse_diff(git("diff", "--name-status", "-z", "--find-renames", base_sha, "--"))
        untracked = git("ls-files", "--others", "--exclude-standard", "-z").decode().split("\0")
        entries += [{"status": "A", "paths": [path]} for path in untracked if path]
    except (subprocess.CalledProcessError, UnicodeError, ValueError):
        return classify([], fallback="local comparison history unavailable or ambiguous")
    return classify(entries)


def release_allowed(event, ref):
    return event in {"push", "workflow_dispatch"} and isinstance(ref, str) and (
        ref == "refs/heads/main" or ref.startswith("refs/tags/v")
    )


def job_plan(plan):
    """The plan handed to later jobs, without the change list and reasons printed in this job's log.

    Jobs receive it through one environment variable, which Linux caps at 128 KiB; a large push's
    change list alone can pass that and stop the job from starting.
    """
    return json.dumps({key: value for key, value in plan.items() if key not in {"changes", "reasons"}},
                      separators=(",", ":"), sort_keys=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="local focused comparison, including uncommitted/untracked source")
    parser.add_argument("--full", action="store_true", help="the complete plan, as the local full gate runs it")
    parser.add_argument("--event", default=os.environ.get("GITHUB_EVENT_NAME"))
    parser.add_argument("--event-path", default=os.environ.get("GITHUB_EVENT_PATH"))
    parser.add_argument("--ref", default=os.environ.get("GITHUB_REF"))
    parser.add_argument("--github-output", default=os.environ.get("GITHUB_OUTPUT"))
    args = parser.parse_args()
    if args.full:
        plan = classify([], trusted=True)
    elif args.base:
        plan = local_plan(args.base)
    elif args.event and args.event_path:
        plan = plan_for_event(args.event, json.loads(Path(args.event_path).read_text()), last_validated_main)
        plan["release"] = release_allowed(args.event, args.ref) and plan["full"]
    else:
        parser.error("provide --base or a workflow event and payload")
    encoded = json.dumps(plan, separators=(",", ":"), sort_keys=True)
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as output:
            output.write("plan=" + job_plan(plan) + "\n")
            for key in ("frontend", "backend", "integration", "release"):
                output.write(f"{key}={str(plan[key]).lower()}\n")
            output.write("matrix=" + json.dumps(plan["matrix"], separators=(",", ":")) + "\n")
    print(encoded)


if __name__ == "__main__":
    main()
