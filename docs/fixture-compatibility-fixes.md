# S2 five assigned fixture corrections

Coordinator's exact combined 4ba58439335bea9fb8dc4d4eaa7113982ce73a83 full run
passed 257 Rust units and 230 of 237 ignored cases. S2 was assigned five fixture
failures; coordinator owns expiry/migration36 and their separate 2f2dc5c fix.
The four S2 profile pure tests passed on that old combined source. None of these
facts certifies the corrected source below.

- Profile cashier username now uses valid profile_till; API validation unchanged.
- Profile audit query orders the actual audit_events.occurred_at column; the
  before/after and failed-audit rollback assertions remain.
- Conversion/rounding fixture uses the existing post_sale_tx, canonical typed
  request hash and idempotency lock. Legacy pricing/allocation facts are built
  inside that transaction before commit. Normal deferred sealing remains enabled;
  persisted render snapshot presence is asserted. Half-cent preview/post parity
  and original-line equality checks remain unchanged for all three modes.
- Review discount fixture uses the same cashier posting capabilities and exact
  request/amounts, sets missing legacy entitlements before the first commit, then
  exercises actual HTTP refunds. Modern 0.67/0.67/0.66, legacy 0.67/0.66/0.67 and
  cumulative 2.00 assertions remain unchanged.
- Identity fixture retains the original modern invoice instead of rewriting it.
  A separate device is acquired through real purchase posting and sold through
  post_sale_tx; NULL line identity is constructed before its first commit. The
  normal engine posts stock/journal/tender exactly once. Legacy GET/return asserts
  unavailable identity and cost redaction; original modern snapshot equality and
  its original 1500.00 device-return path also remain, with captured identity
  rather than renamed/corrected current profile values.

No production source, migration, guard, trigger enablement or test-ignore policy
was changed. All four edited test files were byte-identical between the S2 source
base a1314e1 and tested combined 4ba5843 before this patch. No overlap with
coordinator's expiry/migration36 files. Main/combined-check were not edited.

## Exact affected test list

- `domain::party::profile_tests::party_profile_http_roundtrip_clear_roles_and_legacy_migration`
- `domain::party::profile_tests::party_profile_new_issue_history_archive_and_audit_rollback`
- `live_tests_conversion_posting::purchase_and_opening_snapshot_pack_conversions_exactly`
- `live_tests_review::review_fixes_money_stock_docs_and_sessions`
- `live_tests_validation::receipt_line_identity_survives_catalog_rename_and_old_fallback`

## Actual checks and next run

Scoped rustfmt --check and git diff --check passed. No heavy command or DB was
run while the coordinator owns slot 10. The coordinator must apply this clean
commit then execute the five exact ignored cases above with --exact and
--ignored --test-threads=1 on the new combined HEAD, followed by its required
aggregate rerun. No warning suppression, trigger disabling, test skipping or
protection relaxation is part of this patch.

Diagnostics: final-combined-active-status.json and
/tmp/kawave-combined-final-4ba5843-full/verify-full.log. Source hashes and affected
names are in fixture-compatibility-source-manifest.json.
