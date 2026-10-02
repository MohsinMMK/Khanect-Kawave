# S2 party commercial profile source evidence

S2 extends the existing Party/PartyWrite API with optional legal_name, address and
contact_name. Values roundtrip through existing staff party endpoints, basic
cashier identity permissions and POS bootstrap, and freeze on NEW document issue.
Historical documents and their typed serialization keep absent fields absent;
supplier/customer/both roles and financial controls preserve existing behavior.

Source base: `14d950b86f0618c658d54deddaa484072667aaff`, plus docs-only contract
checkpoint `122f415336356c56ac5285503f2735fed775d62e`. Isolated documents branch;
no shared main/route registration/other lane/frontend file was written. Parent
explicitly assigned domain/party.rs and corresponding parties HTTP ownership.
S1/coordinator assigned 0070 before new SQL, registry commit
`e0c01a3c696d0ca370eb5c8496099bbde5da490b`. No historical migration was changed.

## Implemented invariants

- Nullable descriptive fields, trimmed storage and Unicode character limits:
  legal/contact names 200, address 2000. Names reject controls; address permits
  LF/CR only. Missing PATCH preserves fields, explicit null/blank clears.
- SQL independently bounds lengths. Legacy records receive no inferred profile.
- Same create/update transaction appends profile audit; failed audit rolls back.
- Existing cashier credit-limit redaction and protected control/role writes stay
  in force; basic profile edits do not add books authority.
- New issue capture reads saved party rich fields via safe optional JSON lookup.
  Immutable header/render snapshot and canonical digest include present facts.
  No staff notes/tax IDs enter the public identity. Accepted quote fulfillment
  copies S3's frozen typed identity rather than today's current party fields.
- DocumentIdentity legal/contact fields default absent and omit null values,
  preserving old typed bytes. S3 must update its owned literal and new quote
  capture; S5/S6 own labels/controls/output.

## Authored checks (not executed)

Nested registration: `domain::party::profile_tests` through the owned party
module, with no shared registry edit. Four pure tests cover nullable PATCH states,
Unicode limits/control rejection, JSON type rejection and safe optional public
identity. Two ignored owned HTTP/DB tests are authored:

- `party_profile_http_roundtrip_clear_roles_and_legacy_migration`: create/list/
  get/bootstrap/old-client omission/null+blank clear, supplier/customer/both,
  cashier basic profile update with redacted limits and denied protected writes,
  actual pre-0070 row in a rollback schema, Unicode boundary acceptance and raw
  SQL over-limit checks.
- `party_profile_new_issue_history_archive_and_audit_rollback`: save rich profile,
  actual service sale and immutable public identity, change profile then assert
  old snapshot/digest equality and new issue values, forced audit rollback,
  archive stability and a fictional paid walk-in with no customer/email.

No DB, compile, browser, provider or remote command was run. The shared slot is
currently another lane's; this checkpoint does not claim tests passed. Scheduled
commands after approved combined dependency propagation/owner DTO updates:

```sh
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo clippy --offline --manifest-path backend/Cargo.toml --all-targets -- -D warnings
cargo test --offline --manifest-path backend/Cargo.toml party::profile_tests -- --include-ignored --test-threads=1 --nocapture
cargo test --offline --manifest-path backend/Cargo.toml document_snapshot -- --include-ignored --test-threads=1 --nocapture
./scripts/verify-local.sh
```

Run only through the granted `heavy_slot.py documents` wrapper on the exact
confirmed combined source. The standalone source still depends on approved S3/S4
posting integration; it is not an accepted deployment candidate.

## Actual source checks

Scoped non-compiling formatting and diff checks passed:

```sh
rustfmt --edition 2024 --config skip_children=true --check backend/src/domain/party.rs backend/src/domain/party_profile_tests.rs backend/src/domain/document_snapshot.rs backend/src/http/parties.rs
git diff --check
```

No new environment variables or dependencies. No protected database/services,
production, real email or remote push. Normal/full checks and fresh independent
review remain pending; older S2 passes do not certify this source checkpoint.

## Narrow combined compile correction

Coordinator's final-combined-active-status records a normal-check compile failure
at party_profile_tests.rs:373 on earlier combined `d4f747c`; current combined
candidate is `7054d441d80eef6da240de477b6b61b2708473b6`. The dynamically formatted
SQL string is rejected by SQLx 0.9. S2 replaced it with three explicit static
statements for legal_name, contact_name and address, retaining parameterized ID /
Unicode value and independent 201/201/2001-character SQLSTATE 23514 checks.
Production source and migration bytes are unchanged by this correction.

Scoped rustfmt/diff checks passed after the change. No heavy command was run
while integration slot 10 was active; combined compile and DB execution remain
pending coordinator rerun. The separate quote HTTP ArtifactView diagnostic is
S3-owned and is not modified or certified by S2.

## Coordinator full-run fixture corrections

Combined 4ba5843 ran all four profile pure tests successfully. Its two owned
profile DB cases failed in fixtures: invalid profile-till username and ordering
audit_events by nonexistent created_at. Source now uses profile_till and the
actual occurred_at field, preserving all assertions. The three additional
assigned legacy test fixes are documented in fixture-compatibility-fixes.md.
No corrected DB pass is claimed before the coordinator rerun.
