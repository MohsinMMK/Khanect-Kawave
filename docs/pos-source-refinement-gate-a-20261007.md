# Source refinement Gate A — 7 October 2026

**Verdict: accepted locally. Phases 1–5 are complete; phases 6–15 remain.**

The final reviewed Money corrections, formatter-only changes and authorized `source-map-js` 1.2.2 lockfile update are integrated on `feat/pos-refinement-20261004`, above HEAD `3f251ae5a77f7727bd4a182a96cb69b97eddaa8b`. A bounded sales-test correction resets the promotion stub between cases and waits for actual review readiness; it changes no sales behavior or assertions. Existing unrelated work and the original Git index were preserved. No commit, deployment or production write occurred.

## Accepted behavior

| Scope | Evidence |
| --- | --- |
| C01/C03: Money task lifetime | Customer, period, tender, allocation and step survive desktop/phone presentation changes at entry, payment and review. Pending dispatch, unknown outcome and authoritative completion retain the same task. |
| C05/C07: explicit record identity | Devices, Parties and Purchases show an unavailable selection after same-filter results omit the chosen record, rather than opening another record. The expanded unavailable bill retains Show bill list/Close controls and restores keyboard focus. |
| C11: uncertain Money posting | A real disposable receipt was committed, its response deliberately lost, and the exact original command/key retried. Back/Close/Escape stayed locked. Authoritative readback found one original receipt, with debit and credit both 1,104 cents. |
| C12: prerequisite recovery | A controlled customer-list GET failure retains customer/period selections; explicit Retry customers restores readiness. A recognized validation rejection allows correction. Keep editing retains values; Discard clears the task and restores trigger focus. |

These are four distinct improvements. C01/C03 and C05/C07 each count once. Security, formatting, documentation, test stabilization and bounded no-change findings are not additional product improvements. C02/C04/C06/C08 remain bounded dispositions, and C09 rendered review is complete for the changed surfaces rather than a separate feature.

## Automated verification

| Command and location | Result |
| --- | --- |
| `./scripts/verify-local.sh`, repository root | Exit 0: 279 Rust unit tests + 1 CLI test, 815 frontend tests / 107 files, 32 Python checks, format, lint, design/token lint, types and frontend build. |
| `./scripts/verify-local.sh full`, isolated Gate A lane | The retained 7 October retry passed Rust checks/audit and all 254 owned database/PDF tests; then exited 2 because its TypeScript installation lacked `lib.d.ts`. This command itself did not pass. |
| `pnpm install --frozen-lockfile --offline --force`, isolated lane frontend | Exit 0; repaired the installation without changing versions or source. |
| `pnpm test src/features/sell/sell-workspace.test.tsx`, isolated lane frontend | Initially reproduced two order/timing-dependent failures; bounded corrections confirmed all 35 tests pass. The later complete frontend suite also passed all 815 tests. |
| `bash scripts/ci-checks.sh python`, isolated lane root | Exit 0, 32 checks; an earlier invocation from the frontend directory had failed Python package resolution. The root normal gate subsequently passed this lane too. |
| `pnpm audit --json`, repository frontend | Exit 0, zero vulnerabilities. Rust audit passed in the retained full run with the unchanged Rust lockfile. |

This is **composed full local validation**, using the repository's independent-lane policy. Every backend file was rehashed against the completed 254-test run; none changed. All final product files match the tested isolated lane. The normal root gate skips live database tests by design; their matching full-run evidence was reused rather than rerun. This was not focused verification, so there is no comparison base or omitted affected lane. Earlier failed runs remain recorded.

## Browser acceptance and limits

Real Chrome used disposable PostgreSQL 18.6 and fictional purchases, devices, credit sale and receipts. Reviewed sizes include 1440×1000, 390×844 and 320×568, light/LTR and dark/RTL. Entry/payment/review resizing, pending and rejected posting, nested discard confirmation, Back, keyboard Enter, no-match/clear, full leading-zero identifiers and scrollable short-phone review passed. Expense review/Back retained its account, amount and tender as another StepFlow consumer. A real two-tab switch between two managed test businesses cleared the first tab's open payment draft and opened an empty task in the second business. Late callback retirement also has automated coverage.

After the lost-response retry, `KW-CR-00000004` has one posted document and a balanced QAR 11.04 journal; the original credit sale's open amount is QAR 517.90, matching the four allocated fixture receipts. Other diagnostic fixture receipts were separate intentional commands. Incorrect browser locators and a deliberately unrecognized rejection code were corrected in the acceptance harness; their failed transcripts were preserved rather than counted as passes.

The finished-UI detector reported no findings. Settled screenshots confirmed full identifiers and no horizontal page overflow on phone layouts. Existing development-console notices about link-backed buttons and duplicate keys were recorded for Phase 13/14 investigation; this gate does not certify every unaffected screen. Physical camera/scanner/printer acceptance, live mail/provider configuration, owner/accountant policy approvals and production acceptance remain separate gates.

No product environment variables were added. The acceptance runtime uses existing configuration names with isolated ports **55210 / 18110 / 15210**. Protected ports **5433 / 5173 / 8080**, the incumbent refinement runtime **55200 / 18100 / 15200**, and `backend/.env` were not used as fixtures or changed by this run.

## Evidence and next step

Raw logs, preimages, source seals and integration receipts remain under `/var/folders/x7/9mg5rs6x1bqg971bch0m8fhm0000gn/T/kawave-source-refinement-s7s6z0i3`. Browser JSON receipts, scripts and settled screenshots remain under `/var/folders/x7/9mg5rs6x1bqg971bch0m8fhm0000gn/T/kawave-codex-gate-a-20261007-2buo6bq7`; private authentication files there must not be copied into the repository or reports. Temporary evidence is not a permanent archive.

Phase 6 is unblocked: investigate the sale-specific uncertain-response path (C15) before extending sale/cart behavior. Then complete phases 7–10 and Gate B, followed by phases 11–15 and Gate C. No Phase 6 implementation or later gate is claimed here. Licensing still permits independent behavioral adaptation only; unresolved Midday literal reuse remains blocked.
