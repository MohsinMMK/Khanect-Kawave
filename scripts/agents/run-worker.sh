#!/usr/bin/env bash
# Run one headless coding-agent worker (Codex, Muse or Grok) with the flags
# verified for this repository. See docs/ux-simplification/multi-cli-playbook.md.
#
# Usage:
#   scripts/agents/run-worker.sh <codex|muse|grok> <read|write> <medium|high> <workdir> <prompt-file> <run-name>
#
# Output lands in tmp/agent-runs/<run-name>/ (git-ignored):
#   final.md    the worker's final answer
#   run.log     stderr / event stream
#   meta.txt    cli, model, effort, mode, exit code, duration
#
# Workers never stage, commit or push. The orchestrating session owns git.
set -euo pipefail

if (( $# != 6 )); then
  sed -n '2,15p' "$0" >&2
  exit 2
fi

cli="$1" mode="$2" effort="$3" workdir="$4" prompt_file="$5" run_name="$6"
repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
timeout_seconds="${WORKER_TIMEOUT_SECONDS:-2700}"

codex_model="${CODEX_MODEL:-gpt-6.1-sol}"
# Owner opted in to the contributor model on 9 Oct 2026 for its higher usage allowance.
muse_model="${MUSE_MODEL:-muse-spark-1.3-contributor}"
grok_model="${GROK_MODEL:-grok-4.7}"

case "$effort" in
  medium|high) ;;
  *) printf 'effort must be medium or high (got %s)\n' "$effort" >&2; exit 2 ;;
esac
case "$mode" in
  read|write) ;;
  *) printf 'mode must be read or write (got %s)\n' "$mode" >&2; exit 2 ;;
esac
[[ -d "$workdir" ]] || { printf 'workdir not found: %s\n' "$workdir" >&2; exit 2; }
[[ -f "$prompt_file" ]] || { printf 'prompt file not found: %s\n' "$prompt_file" >&2; exit 2; }
workdir="$(cd "$workdir" && pwd)"
prompt_file="$(cd "$(dirname "$prompt_file")" && pwd)/$(basename "$prompt_file")"

out_dir="$repo_root/tmp/agent-runs/$run_name"
mkdir -p "$out_dir"
cp "$prompt_file" "$out_dir/prompt.md"

# Guard rails shared by every worker, prepended to the task prompt.
rules_file="$out_dir/rules.md"
cat > "$rules_file" <<EOF
WORKER RULES (non-negotiable):
- Mode: $mode. $( [[ "$mode" == read ]] && echo "Do not create, modify or delete any repository file." || echo "Edit only files needed for the task, inside $workdir." )
- Never run git add/commit/push/reset/checkout/stash/rebase/merge. The orchestrator owns git.
- Never touch backend/.env, never connect to PostgreSQL port 5433, never run migrations or the API/bootstrap, never use ports 5173/8080.
- Never install or upgrade packages and never run shadcn add; ask for it in your final answer instead.
- Read AGENTS.md and DESIGN.md before UI changes. Follow docs/ux-simplification/ux-principles.md.
- Finish with a final answer containing: Summary (2 sentences), Files changed, Checks run with results, Open questions / requests for the orchestrator.

TASK:
EOF
full_prompt="$out_dir/full-prompt.md"
cat "$rules_file" "$prompt_file" > "$full_prompt"

# perl alarm keeps the timeout portable on macOS (no coreutils timeout).
with_timeout() { perl -e 'alarm shift; exec @ARGV or die "exec failed: $!"' "$timeout_seconds" "$@"; }

start="$(date +%s)"
set +e
case "$cli" in
  codex)
    sandbox="read-only"; [[ "$mode" == write ]] && sandbox="workspace-write"
    with_timeout codex exec \
      -m "$codex_model" \
      -c "model_reasoning_effort=\"$effort\"" \
      -c 'service_tier="priority"' \
      -s "$sandbox" \
      -C "$workdir" \
      -o "$out_dir/final.md" \
      - < "$full_prompt" > "$out_dir/run.log" 2>&1
    status=$?
    model="$codex_model (Fast/priority)"
    ;;
  muse)
    write_flags=(--disable-approval)
    [[ "$mode" == read ]] && write_flags+=(--disable-write)
    (cd "$workdir" && with_timeout muse exec \
      --model "$muse_model" \
      --reasoning-effort "$effort" \
      --trust-workspace \
      --workspace "$workdir" \
      "${write_flags[@]}" \
      --prompt-file "$full_prompt") > "$out_dir/final.md" 2> "$out_dir/run.log"
    status=$?
    model="$muse_model"
    ;;
  grok)
    # acceptEdits silently skips work in headless mode; always-approve + deny rules is the verified path.
    deny_rules=(
      --deny 'Bash(git add*)' --deny 'Bash(git commit*)' --deny 'Bash(git push*)'
      --deny 'Bash(git reset*)' --deny 'Bash(git checkout*)' --deny 'Bash(git stash*)'
      --deny 'Bash(git rebase*)' --deny 'Bash(git merge*)' --deny 'Bash(rm -rf*)'
      --deny 'Bash(*5433*)' --deny 'Bash(pnpm add*)' --deny 'Bash(pnpm install*)'
      --deny 'Bash(*shadcn*add*)' --deny 'Edit(**/.env)' --deny 'Write(**/.env)'
    )
    [[ "$mode" == read ]] && deny_rules+=(--deny 'Edit' --deny 'Write')
    with_timeout grok \
      -m "$grok_model" \
      --effort "$effort" \
      --cwd "$workdir" \
      --always-approve \
      "${deny_rules[@]}" \
      --output-format json \
      --prompt-file "$full_prompt" > "$out_dir/result.json" 2> "$out_dir/run.log"
    status=$?
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("text",""))' \
      "$out_dir/result.json" > "$out_dir/final.md" 2>> "$out_dir/run.log" || true
    model="$grok_model"
    ;;
  *)
    printf 'cli must be codex, muse or grok (got %s)\n' "$cli" >&2; exit 2 ;;
esac
set -e

duration=$(( $(date +%s) - start ))
{
  printf 'cli=%s\nmodel=%s\neffort=%s\nmode=%s\nworkdir=%s\nexit=%s\nseconds=%s\n' \
    "$cli" "$model" "$effort" "$mode" "$workdir" "$status" "$duration"
} > "$out_dir/meta.txt"

if [[ "$mode" == write ]]; then
  git -C "$workdir" status --short > "$out_dir/changed-files.txt" 2>/dev/null || true
fi

printf '%s %s finished: exit=%s in %ss -> %s\n' "$cli" "$run_name" "$status" "$duration" "$out_dir/final.md"
exit "$status"
