#!/usr/bin/env python3
"""Validate selected job outcomes; skipped jobs are accepted only when unselected."""

import json
import os
import sys


# Every job the gate waits for besides the plan, with the plan flag that selects it. A matrix job has
# one result: success only when every one of its parts succeeded.
JOB_FLAGS = {"backend": "backend", "frontend": "frontend", "frontend-tests": "frontend", "python": "python",
             "security": "security", "integration": "integration"}


def validate(plan, needs, event=None):
    if set(needs) != {"plan", *JOB_FLAGS} or needs["plan"]["result"] != "success":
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
    for job, flag in JOB_FLAGS.items():
        wanted = "success" if plan[flag] else "skipped"
        if needs[job]["result"] != wanted:
            raise ValueError(f"{job}: expected {wanted}, got {needs[job]['result']}")


def summary_text(plan, needs, verdict):
    """Markdown table of each job's result next to whether the plan selected it. Built from
    whatever arrived, so a malformed input still gets a summary and never an error."""
    needs = needs if isinstance(needs, dict) else {}
    plan = plan if isinstance(plan, dict) else {}
    lines = ["### Verify gate", "", verdict, "", "| Job | Selected | Result |", "| --- | --- | --- |"]
    for job in ("plan", *JOB_FLAGS):
        entry = needs.get(job)
        result = entry.get("result") if isinstance(entry, dict) else None
        flag = plan.get(JOB_FLAGS.get(job))
        selected = "always" if job == "plan" else "yes" if flag is True else "no" if flag is False else "unknown"
        lines.append(f"| {job} | {selected} | {result if isinstance(result, str) else 'missing'} |")
    return "\n".join(lines) + "\n"


def append_step_summary(text, environ=os.environ):
    """Add markdown to the GitHub job summary. Best effort: a missing or unwritable summary file
    never changes the gate's exit code."""
    path = environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    try:
        with open(path, "a", encoding="utf-8") as summary:
            summary.write(text)
    except OSError as error:
        print(f"Could not write the job summary: {error}", file=sys.stderr)


def main():
    plan = needs = None
    try:
        plan, needs = json.loads(os.environ["CI_PLAN_JSON"]), json.loads(os.environ["CI_NEEDS_JSON"])
        validate(plan, needs, os.environ.get("CI_EVENT_NAME"))
    except (KeyError, ValueError, TypeError) as error:
        print(f"CI gate rejected: {error}", file=sys.stderr)
        append_step_summary(summary_text(plan, needs, f"Rejected: {error}"))
        return 1
    print("All selected checks passed; skipped checks were explicitly unselected.")
    append_step_summary(summary_text(plan, needs, "All selected checks passed; skipped checks were explicitly unselected."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
