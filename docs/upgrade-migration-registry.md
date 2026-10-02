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

Only the assigned lane writes its reserved SQL. Unused ordinals remain gaps. S1 owns shared route/module/dependency registration. Control migrations are replayed only in kawave_control; every registered business replays business migrations in its pinned schema, including legacy public compatibility. No protected database migration is authorized by this registry.

S1 control migration `0006_business_access.sql` now implements canonical invitation bindings and safe membership command receipts. S1 tenant 0065 is now `0065_business_configuration.sql`; tenant 0066–0068 and control 0007–0009 remain unconsumed; do not reuse another lane’s block.
