#!/usr/bin/env python3
"""Validate selected job outcomes; skipped jobs are accepted only when unselected."""

import json
import os
import sys


def validate(plan, needs, event=None):
    expected = {"plan", "backend", "frontend", "python", "security", "integration"}
    if set(needs) != expected or needs["plan"]["result"] != "success":
        raise ValueError("classifier failed or required job set differs")
    if plan.get("version") != 1:
        raise ValueError("unknown plan version")
    for key in ("full", "backend", "frontend", "python", "security", "integration", "release"):
        if type(plan.get(key)) is not bool:
            raise ValueError("plan flags must be booleans")
    docs_only = plan.get("docs_only", False)
    if type(docs_only) is not bool:
        raise ValueError("plan flags must be booleans")
    if docs_only and event != "push":
        raise ValueError("only main pushes can be docs-only")
    if docs_only and any(plan[key] for key in ("full", "backend", "frontend", "integration", "release")):
        raise ValueError("docs-only plan selected code checks or a release")
    if not plan["python"] or not plan["security"]:
        raise ValueError("mandatory validation/security jobs deselected")
    if plan["full"] and not all(plan[key] for key in ("backend", "frontend", "integration")):
        raise ValueError("incomplete full gate")
    if event in {"push", "workflow_dispatch", "merge_group"} and not plan["full"] \
            and not (event == "push" and docs_only):
        raise ValueError("trusted merge/release event requires full validation")
    if plan["release"] and (event not in {"push", "workflow_dispatch"} or not plan["full"]):
        raise ValueError("release requires an allowed event and full validation")
    if plan["integration"] and not plan["backend"]:
        raise ValueError("integration has no validated backend")
    for job in expected - {"plan"}:
        required = plan[job]
        wanted = "success" if required else "skipped"
        if needs[job]["result"] != wanted:
            raise ValueError(f"{job}: expected {wanted}, got {needs[job]['result']}")


def main():
    try:
        validate(json.loads(os.environ["CI_PLAN_JSON"]), json.loads(os.environ["CI_NEEDS_JSON"]),
                 os.environ.get("CI_EVENT_NAME"))
    except (KeyError, ValueError, TypeError) as error:
        print(f"CI gate rejected: {error}", file=sys.stderr)
        return 1
    print("All selected checks passed; skipped checks were explicitly unselected.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
