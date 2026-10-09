# UX simplification program

Make Khanect Kawave calm and step-by-step: one decision per screen, an obvious next step everywhere, simple settings, and a first run that walks an owner to their first sale. A Claude Code orchestrator runs the work in phases, using Codex, Muse and Grok as parallel worker CLIs, and a separate session reviews the result.

## Documents

| Document | Use it for |
| --- | --- |
| [program-plan.md](program-plan.md) | Owner decisions D1–D4, phases 0–7, lanes, owned files, CLI per lane, gates and acceptance |
| [multi-cli-playbook.md](multi-cli-playbook.md) | Verified CLI versions, models, efforts, flags, routing matrix, sub-agent capabilities, worktree protocol, preflight |
| [ux-principles.md](ux-principles.md) | The ten calm-flow rules, adopted patterns from Midday / Twenty / Meteroid / POS apps, component kit, lint rules |
| [baseline-audit.md](baseline-audit.md) | Facts about today's routes, first run, Settings and workflow friction (9 Oct 2026) |
| [evidence/bakeoff-20261009/](evidence/bakeoff-20261009/) | The same audit done by each CLI: calibration evidence and extra findings |
| [review-checklist.md](review-checklist.md) | Procedure and output format for the final extra-high review |
| [prompts.md](prompts.md) | Orchestrator and review session prompts, worker and cross-review brief templates |

Created during the run: `progress.md`, `backlog.md`, `evidence.md`, `handoff.md`, `review-findings.md`.

## Run records

| Record | State |
| --- | --- |
| [progress.md](progress.md) | Running lane log with commits, checks and gate verdicts |
| [backlog.md](backlog.md) | Every discovery item with lane, risk and acceptance |
| [b1-held-carts-design.md](b1-held-carts-design.md) | Accepted B1 storage design (migration 0082) |
| `evidence.md` | Placeholder: Phase 6 browser journeys not yet run, no file yet |
| `handoff.md` | Placeholder: written in Phase 6 after the journeys, no file yet |
| `review-findings.md` | Placeholder: written by the Phase 7 review session, no file yet |

## Tooling

- `scripts/agents/run-worker.sh <codex|muse|grok> <read|write> <medium|high> <workdir> <prompt-file> <run-name>` runs one worker with verified flags and guard rails. Always call the main checkout's copy, even when `workdir` is a lane worktree, so all run logs land in `tmp/agent-runs/` of the main checkout.
- Run logs: `tmp/agent-runs/<run-name>/` (git-ignored). Briefs: `tmp/agent-briefs/` (git-ignored).

## Who does what

| Session | Model | Role |
| --- | --- | --- |
| Orchestrator | Claude Code, Opus 5.5 high | Phases 0–6 per the plan |
| Workers | Codex `gpt-6.1-sol` Fast, Muse `muse-spark-1.3-contributor`, Grok `grok-4.7`; medium or high effort | Lanes assigned in the plan |
| Reviewer | Claude Code, Opus 5.5 extra-high | Phase 7 per the checklist |
