# Upgrade migration registry

Parent approved 2 October 2026. Baseline business migrations remain through 0046; historical checksums are immutable.

| Lane | Business migration ordinals | Control migration ordinals |
| --- | --- | --- |
| Retained identity foundation | 0047–0048 | 0001–0005 |
| S2 document identity/numbering/audit | 0049–0052 | — |
| S3 quote approval | 0053–0056 | — |
| S4 payments/corrections | 0057–0060 | — |
| S5 artifacts/delivery | 0061–0064 | — |
| S1 identity/member follow-up | 0065–0068 | 0006–0009 |
| S2 accepted-offer invoice snapshot follow-up | 0069 | — |
| S2 party-profile persistence completion | 0070 | — |

Only the assigned lane writes its reserved SQL. Unused ordinals remain gaps. S1 owns shared route/module/dependency registration. Control migrations are replayed only in kawave_control; every registered business replays business migrations in its pinned schema, including legacy public compatibility. No protected database migration is authorized by this registry.

S1 control migration `0006_business_access.sql` now implements canonical invitation bindings and safe membership command receipts. S1 tenant 0065 is now `0065_business_configuration.sql`; tenant 0066–0068 and control 0007–0009 remain unconsumed; do not reuse another lane’s block.

S1 assigns **0069_accepted_quote_invoice_snapshots.sql** exclusively to S2 on 2 October 2026 for the reviewed source in `documents/docs/accepted-quote-invoice-migration.sql` (source checkpoint 202db98; observed SHA256`2b3d8e89e5ffaed08597f32295061886d44a93d85868c0eed9c6b83b5df57572`). 0069 is beyond every published/reserved business block, so none of0049–0068 is reused. S2 owns final SQL/code/tests and may revise draft bytes before first publication. S4’s0058 accepted-terms due-provenance migration remains separate and unchanged. Preserve historical executed migration bytes/checksums, apply only on scheduled disposable schema sets, and report combined-head migration/snapshot tests.0066–0068 remain reserved to S1 even while unused.

Parent explicitly authorizes the coordinator to reserve **0070** exclusively to S2 for the narrow party-profile persistence gap (optional address, legal name and named contact), on 2 October 2026. The coordinator verified this ordinal is absent from the authoritative registry and every current lane/candidate executable migration directory before assignment. S2 owns new SQL, domain party and corresponding parties HTTP handler only for this completion; S1 shared mounts remain unchanged. No historical migration is edited, no existing snapshot is backfilled or reserialized, and this reservation is not migration or production acceptance. Source, schema/legacy compatibility and immutable future-issue behavior require the combined disposable tests before integration acceptance.
