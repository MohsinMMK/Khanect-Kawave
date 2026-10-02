# S2 explicit Person/Company implementation checkpoint

The parent released approved base `4ca0251fcd3028c0ffc193e395b2906b44cef917`
and reserved tenant migration `0071` exclusively to S2. The base was merged into
the existing documents branch without reset; preceding owned history is retained.

The implementation adds typed party entity classification to create/get/list/PATCH,
POS full-party bootstrap and same-transaction audit. Nullable SQL contains only
person/company; API unknown represents NULL and explicit unknown clears saved
classification. Omission/null PATCH preserves. Required display_name identifies
the billed buyer, with legal_name and contact_name separate. Roles/books controls
are unchanged. New invoice capture freezes known type; legacy JSON/hashes and
unknown future identity omit it. No historical profile/document SQL is executed.

Authored tests (not yet executed on this feature):

- party::profile_tests::entity_type_is_explicit_with_legacy_compatibility_and_independent_roles
- party::profile_tests::party_entity_type_http_roles_compatibility_and_explicit_unknown
- Extended existing profile HTTP migration/cashier compatibility test, public identity test
  and issue/history/archive/audit rollback test.
- Existing canonical_v1_checksum_fixture_is_stable remains the historical hash gate.

Scoped source validation passed:

```sh
rustfmt --edition 2024 --check backend/src/domain/party.rs backend/src/domain/document_snapshot.rs backend/src/domain/party_profile_tests.rs
git diff --check
git apply --check docs/integration-patches/party-entity-quote.patch
```

The S3 companion is a proposed patch, not an edit of S3-owned source. Its typed
QuotePublicParty extension, new-issue capture and DocumentIdentity initializer
must be applied/reviewed by S3 or the coordinator before compiler checks. Without
the companion, the new DocumentIdentity field makes the existing quote initializer
incomplete. No source-owner bypass or blanket compiler success claim is made.

Request exclusive heavy grant on the clean integrated commit after companion:
normal `./scripts/verify-local.sh`, Rust profile pure tests and canonical fixture,
then the three ignored profile DB tests on owned disposable schemas (one test
thread). Quote hash/accepted-offer tests require S3 companion acceptance too.
No compiler, database, runtime restart or full suite was run under another lane's
slot. No new dependencies/environment variables, external actions or live seeding.

S4 requested eligibility is already present in approved base: sale_credit_note
matches ledger original_on_account_source_eligible and both 0049/0069 snapshot
SQL predicates. Signed posted receivable evidence is retained; no new ledger.
