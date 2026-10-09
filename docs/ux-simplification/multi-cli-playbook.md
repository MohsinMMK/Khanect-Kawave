# Multi-CLI worker playbook

How the orchestrating Claude Code session drives Codex, Muse and Grok as parallel workers for the UX simplification program. Everything here was verified on this machine on 9 October 2026. Re-run the [preflight](#preflight) before trusting it on a later date.

## Roles

| Role | Who | Owns |
| --- | --- | --- |
| Orchestrator | Claude Code session (Opus 5.5, high effort) | Plan, task briefs, worktrees, git, `shadcn add`, package installs, merging, verification, docs |
| Workers | Codex, Muse, Grok through `scripts/agents/run-worker.sh` | One scoped brief each: research, audit or implementation inside one worktree |
| Claude sub-agents | Agent tool (Explore / general-purpose) | Quick repo lookups and judging worker output when a CLI is not needed |
| Final reviewer | Fresh Claude Code session (Opus 5.5, extra-high effort) | [Review checklist](review-checklist.md), browser testing, findings |

Workers never stage, commit, push, install packages or run `shadcn add`. They list what they need under "Open questions / requests for the orchestrator", and the orchestrator does it.

## Installed versions and models

| CLI | Version (9 Oct 2026) | Model used | Efforts allowed in this program | Context |
| --- | --- | --- | --- | --- |
| Codex (`@openai/codex`) | 0.162.0 | `gpt-6.1-sol` ("Sol 6.1") with service tier `priority` (= **Fast**, 2x speed, more usage) | `medium`, `high` | per model cache |
| Muse Code (Meta) | 1.4.4 (R5419.1) | `muse-spark-1.3-contributor` (owner opt-in, see below) | `medium`, `high` | ~1M tokens in, 128k out |
| Grok Build (xAI) | 1.0.50 stable | `grok-4.7` (resolves to `grok-4.7-build`) | `medium`, `high` | 256k |

Other models exist but are out of scope: Codex `gpt-6-astra` (frontier), `gpt-6-luna` (cheap); Grok `grok-4.7-build-fast` (2x price), `grok-4.6`; Muse `muse-spark-1.3` (same model without content sharing, lower usage allowance).

**Muse contributor model: owner decision, 9 October 2026.** The owner explicitly chose `muse-spark-1.3-contributor` as the Muse default because it has a higher usage allowance. Its catalog note says content, including inter-session messages, may be used by Meta for product improvement; the owner accepted this for this repository. This is settled: do not re-ask, do not switch back, and do not treat it as a blocker. To run a single job without content sharing, set `MUSE_MODEL=muse-spark-1.3`. Still never put secrets (`backend/.env`, tokens, passwords) into a Muse brief.

Effort rule: **medium** for implementation from a precise brief and mechanical edits; **high** for audits, research synthesis, multi-file UX redesign and anything touching shared components. Never `xhigh`, `max` or `ultra` for workers: they run long, over-explore and stall in headless mode. The wrapper refuses anything except `medium` and `high`.

## Routing: which CLI for which task

Based on a calibration bake-off on 9 October 2026: all three got the same read-only brief (audit first-run and Settings, high effort). Reports are in [evidence/bakeoff-20261009/](evidence/bakeoff-20261009/).

| CLI | Time | Observed strengths | Observed weaknesses |
| --- | --- | --- | --- |
| Muse `muse-spark-1.3` | **79 s** | Fastest; tidy file:line evidence; practical fixes built from installed primitives; 1M context holds the whole frontend plus docs | Some suggestions generic; stayed in the frontend |
| Codex `gpt-6.1-sol` Fast | 163 s | Most careful about facts and state behaviour; found real bugs (Settings section switch loses drafts, outer `QueryGate` blocks device-local Appearance, resend gives no acknowledgement) | Conservative on redesign ideas |
| Grok `grok-4.7` | 286 s, ~$0.50 | Deepest: traced into the backend and migrations, found the confirmed bug that signup's business name never becomes `shop_settings.shop_name` (stays `Khanect shop`), and that onboarding is not enforced after first login | Slowest at high; a narration sentence leaks into the final text |

Default routing:

| Task type | First choice | Effort | Why |
| --- | --- | --- | --- |
| Cross-stack investigation (frontend ↔ API ↔ migrations), root-cause audits | **Grok** | high | Goes deepest across layers |
| External research (web, other repos' behaviour) | **Grok** | high | Built-in web search, thorough |
| Wide sweeps across many files: copy, empty states, consistency, docs and DESIGN.md updates | **Muse** | medium | Fast, 1M context sees everything at once |
| Settings / onboarding UI implementation from a clear brief | **Muse** | medium–high | Fast and close to the primitives |
| State-heavy or transaction-adjacent frontend: Sell, Money, period hook, StepFlow foundation, held carts UI | **Codex** | high | Most precise about state and edge cases |
| Mechanical implementation from an exact brief | **Codex** | medium | Fast tier, low drift |
| Backend changes (Rust/SQLx: held carts, readiness fixes, shop name sync) | **Codex** | high | Precision; orchestrator reviews against docs/policies.md |
| Second-opinion code review of a lane diff | **Codex** (`codex exec review`) or **Grok** read-only | high | Different model from the implementer |
| Judging worker output, merging, DESIGN.md decisions | **Orchestrator** | — | Owns consistency |

Rules:
- Never let the same CLI implement and be the only reviewer of a lane.
- If a worker fails or produces an unusable diff twice, reroute the lane to another CLI rather than retrying a third time.
- Keep at most **4 worker processes** running at once (rate limits and review bandwidth). Each can use its own sub-agents.

## The wrapper

```bash
scripts/agents/run-worker.sh <codex|muse|grok> <read|write> <medium|high> <workdir> <prompt-file> <run-name>
```

- Prepends shared worker rules (no git, no `.env`, no port 5433/5173/8080, no installs, required final-answer shape) to the prompt file.
- Writes `tmp/agent-runs/<run-name>/{prompt.md,full-prompt.md,final.md,run.log,meta.txt,changed-files.txt}`; `tmp/` is git-ignored.
- Times out after `WORKER_TIMEOUT_SECONDS` (default 2700 s).
- Model overrides: `CODEX_MODEL`, `MUSE_MODEL`, `GROK_MODEL`.
- Run several in parallel with `&` and `wait`, or with the Bash tool's `run_in_background`, each in its own worktree.
- Always call the **main checkout's** copy (`/Users/mohsinkhan/Documents/khanect-kawave/scripts/agents/run-worker.sh`) and pass the lane worktree as `workdir`, so every run log lands in the main checkout's `tmp/agent-runs/`.

### What the wrapper runs (verified flags)

Codex:

```bash
codex exec -m gpt-6.1-sol -c 'model_reasoning_effort="high"' -c 'service_tier="priority"' \
  -s workspace-write -C <workdir> -o <out>/final.md - < prompt.md
```

- `-s read-only` for audits, `-s workspace-write` for edits. The sandbox has no network.
- In a git worktree Codex can edit files but **cannot run `git add`** (the index lock lives in the main `.git`, outside the sandbox). Fine, because workers do not touch git.
- `codex exec review` exists for code review against the repo.

Muse:

```bash
cd <workdir> && muse exec --model muse-spark-1.3-contributor --reasoning-effort high \
  --trust-workspace --workspace <workdir> --disable-approval [--disable-write] \
  --prompt-file prompt.md > final.md
```

- Without `--trust-workspace` Muse **skips AGENTS.md and disables sub-agent delegation**. Always pass it.
- `--disable-approval` keeps the sandbox on (network proxy-only) but stops approval prompts that would hang headless runs. Do not use `--yolo`.
- `--disable-write` blocks non-shell writes for read-only audits.

Grok:

```bash
grok -m grok-4.7 --effort high --cwd <workdir> --always-approve --deny 'Bash(git commit*)' ... \
  --output-format json --prompt-file prompt.md > result.json
```

- **`--permission-mode acceptEdits` silently does nothing in headless mode**: exit 0, no file written. Use `--always-approve` with `--deny` rules. Deny rules were verified to still block `git commit` under `--always-approve`.
- `--output-format json` returns `text`, `usage`, `total_cost_usd`; the wrapper extracts `text` to `final.md`.
- Grok has web search built in; `--disable-web-search` turns it off.

## Built-in sub-agents per CLI

Each CLI can fan out on its own. Ask for it in the brief only when the task splits cleanly; otherwise one focused worker is faster.

| CLI | Mechanism | Limits | Per-child model / effort | Isolation |
| --- | --- | --- | --- | --- |
| Codex | `spawn_agent` plus `send_message`, `wait_agent`, `list_agents`, `interrupt_agent` (feature `multi_agent` is stable and on) | 4 concurrent agents including the parent | `reasoning_effort` per child when `fork_turns: "none"`; full-history forks inherit | Shared workspace |
| Muse | `muse.subagent_spawn` / `wait` / `read_result` / `send_message` / `cancel` / `status`, and `muse.workflow` (`agent()`, `parallel()`, `pipeline()`) | Pool of 8 slots at `high` (64 at `max`+); a workflow holds at most 16 active children | `model` / `effort` options per call; omit to inherit | `worktree_isolation: true` per child (needs a trusted workspace) |
| Grok | `spawn_subagent` with types `general-purpose`, `explore`, `plan`; personas in `.grok/personas/*.toml` | Enabled by default; `--no-subagents` or `--disallowed-tools Agent` turns them off | Persona `model` / `reasoning_effort` | Persona `default_isolation = "worktree"` |

Suggested phrasing in a brief: "You may spawn up to 3 read-only sub-agents to inspect X, Y and Z in parallel; do the edits yourself."

## Worktree and merge protocol

1. The orchestrator creates one worktree per lane from the current integration branch:
   `git worktree add .claude/worktrees/ux-<lane> -b ux/<lane> <base>` (`.claude/worktrees/` is excluded in `.git/info/exclude`).
2. If the lane needs `frontend/node_modules`, the orchestrator runs `pnpm install --frozen-lockfile` in that worktree's `frontend/` (workers have no network).
3. Lanes must own **disjoint files**. Shared files (`frontend/src/components/ui/**`, `DESIGN.md`, `frontend/src/index.css`, `step-flow.tsx`, router root) belong to one lane per phase, normally the orchestrator's foundation lane.
4. After the worker finishes, the orchestrator reads `final.md` and `git -C <worktree> diff`, runs lint/typecheck/tests in the worktree, then commits there with a Conventional Commit and merges into the integration branch.
5. Remove finished worktrees with `git worktree remove`.

## Preflight

Run at the start of each session and record the output in the run log:

```bash
codex --version && npm view @openai/codex version
grok --version && grok update --check
MUSE_UPDATE_INTERVAL_SECONDS=0 muse --version
grok models
```

If Codex is behind: `npm install -g @openai/codex@latest` for both `/opt/homebrew/bin/npm` and `~/.vite-plus/bin/npm` (two installs exist; `~/.vite-plus/bin` is first on PATH). If Grok is behind: `grok update`. Muse updates itself through its launcher.

Smoke test (read-only, ~10–20 s each):

```bash
printf 'Reply with one line: the router library in frontend/package.json.\n' > tmp/smoke.md
for c in codex muse grok; do scripts/agents/run-worker.sh $c read medium . tmp/smoke.md smoke-$c & done; wait
```

If one CLI fails authentication (`grok login`, `muse login`, `codex login`), stop and ask the owner; never enter credentials yourself. Continue with the other two by re-routing that CLI's lanes.

## Writing a worker brief

Every brief is a Markdown file in `tmp/agent-briefs/<run-name>.md` containing:

1. **Goal**: one sentence that names the user outcome.
2. **Context to read first**: exact files (AGENTS.md, DESIGN.md sections, `docs/ux-simplification/ux-principles.md`, the target routes and components).
3. **Scope**: the files the worker may edit. Everything else is read-only.
4. **Acceptance**: observable behaviour plus the checks to run (`pnpm run lint`, `pnpm run typecheck`, the relevant `vp test` files, `pnpm run design:lint` when DESIGN.md changes).
5. **Do not**: out-of-scope items, especially backend/accounting logic, migrations and shared primitives unless this lane owns them.
6. **Sub-agents**: allowed or not, and for what.
