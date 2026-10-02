# Transaction date backend contract v1

Implementation base: `9bedf9c9b8c3ba0589e6b0bd7398126bd7f7ed93`, merged safely at `72d7528`. Migration `0072_transaction_dates.sql` is S4-owned. Foundation is under implementation and unverified; historical HTTP admission is not enabled yet.

## Input and supported slice

Future historical HTTP envelope adds optional `transaction_date: YYYY-MM-DD` and `backdate_reason` around the existing payload. Both fields are omitted from canonical serialization when absent; old typed request structs and old hashes remain unchanged. Past dates require a trusted active owner/accountant and the existing action capability, non-whitespace reason text of at most 500 Unicode scalar values, matching open period, no future Qatar date, and no date preceding economic history. Default date is server Qatar today after the cursor lock wait. Replay/mismatch resolves before admission without changing omitted input to today. Current authenticated tenant/capability checks still precede domain replay.

Supported historical roots will be direct opening, direct supplier purchase, direct sale (bank_transfer/on_account), and exactly customer_receipt/supplier_payment/customer_deposit/supplier_advance (bank_transfer only). Shared MoneyRequest must not enable refunds or expenses. Customer purchase/trade-in/corrections/cash/card/order fulfillment are historical-ineligible. Enabled lot/expiry configuration, configured promotions including ended rules, and warranty-creating paths including shop defaults reject until explicitly implemented/tested. No hidden date substitution or current-config-as-past assertion.

All currently explicit dates reject in the foundation-only HTTP stage; supported endpoints are enabled together with their eligibility checks in milestone 2. S4 needs the narrow additional claim `backend/src/http/business.rs` for eligible handler envelope extraction: direct sale/purchase/opening/money handlers live there, not in pos.rs. Coordinator's supplied owned HTTP list includes mod.rs/pos.rs but omits business.rs. No edit to business.rs is made until this narrow claim is assigned. Existing route/auth/CSRF behavior remains intact.

## Domain interface available to other owners

`domain::transaction_date::DateInput { transaction_date: Option<chrono::NaiveDate>, backdate_reason: Option<String> }` uses skip-serialization for absent fields.

`dated_payload(existing_payload: serde_json::Value, &DateInput) -> Result<Value, AppError>` adds only supplied fields to the existing canonical request. Direct accountant journal retains its old explicit canonicalization when the date is absent.

`admit(&mut Transaction<Postgres>, actor_id, &DateInput, historical_supported: bool) -> Result<DateContext, AppError>` resolves active local actor FOR SHARE, then locks the schema-local cursor before any mutable economic reads. `admit_today(tx, actor)` is for undated roots after replay. Trusted actor/tenant/action authority is checked at the existing route and local projection is revalidated here. Nested operations call `require(tx)`; they never obtain a new date or sequence.

`DateContext { transaction_date: NaiveDate, transaction_sequence: i64, transaction_date_source: String, backdate_reason: Option<String>, actor_id: String }`. Sources are `explicit` or `server_today` for new economic records. One sequence describes a root economic commit; nested documents, journals, stock legs and allocations inherit it. Same-day roots have increasing sequences.

`current(tx) -> Option<DateContext>` is for context-aware common validation; `require(tx)` rejects missing context rather than admitting late. `readiness(pool, actor_id)` returns timezone Asia/Qatar, today, earliest allowed economic date and the four money operation names. Permission visibility must come from the authenticated role, never a client role field.

## Database and immutable snapshot boundary for S2/S5/S6

New nullable columns on documents: `transaction_date DATE`, `transaction_sequence BIGINT`, `transaction_date_source TEXT`, `backdate_reason TEXT`. Journals, stock_cost_events, allocations and nonzero cash-session openings have date/sequence/source. All OLD records remain null and unmodified. NEW economic facts are filled by insertion triggers from the admitted cursor context; a missing root admission fails even for zero-effect journals or stock-only transfer legs. Actual posted_at/occurred_at/created_at/audit timestamps retain real clock values.

S2 should add optional frozen `transaction_date` and `transaction_date_source` fields from documents to new eligible RenderDocument issuance, skipped when absent so legacy canonical bytes/hashes/artifacts remain unchanged. S2 owns precise DTO placement/version/fixtures. `issued_at` stays actual time. A same-root economic sequence is useful to report sorting; no fictitious time-of-day is generated. S5 consumes the immutable optional projection and labels Transaction date separately from issued/recorded time. Do not enrich sealed legacy documents by rebuilding current SQL facts.

Live document/report effective date fallback is `COALESCE(transaction_date,(posted_at AT TIME ZONE 'Asia/Qatar')::date)` with `legacy_recorded` read provenance and no claimed historical date. New due_on uses effective date plus frozen original terms; old due snapshots stay untouched. Current residual AR/AP/stock views stay current. Date filters on current AR must say Invoice transaction date, not month-end balance.

## Lock order, cursor and economic classification

Authenticated authority -> request idempotency/advisory replay -> active local actor FOR SHARE -> schema-local cursor FOR UPDATE -> existing location/policy/work/party/stock/period ordering. Period close remains period-only without later cursor acquisition, so cannot invert the order. Transfer dispatch/receive/return replay precedes location/header locking.

Cursor singleton is created during migration. Initialization reads economic journal/stock/allocation/settlement/nonzero till-opening facts and an explicit economic document-type allowlist (including reversed/zero). Posted warranty claims and ordinary quote/delivery/catalog/profile/settings metadata do not count. One root admission binds the current PostgreSQL transaction ID to a candidate date/sequence; only economic insertion advances last_date/last_sequence. Rollback removes admission and effects atomically; an admission-only metadata transaction does not advance economic history. Concurrent initial roots serialize on the existing singleton row.

Empty means no economic history, not zero net balances. Nondecreasing chronological entry from an empty business allows existing current-pool moving-average/specific-identification costing to remain valid. This does not authorize recosting or insertion before the watermark. All economic writers, including today-only commands, must guard BEFORE cost/stock/balance reads. An unrelated today posting prevents subsequently adding June events. Catalog/party/profile updates never advance chronology.

Allocations are dated by their command document and must follow both consumed source and target. Nested deposit/advance GL journals use the parent date/context. Credit issuance is not a refund; card settlement reversal stays blocked until source unwind exists.

## Verification and milestones

Milestone 1: migration/context, early root guards, common backstops, strict foundation HTTP rejection, hash/permission/cursor/rollback/metadata/root tests. Milestone 2: supported dated root envelope and configuration/tender rejection, bank payments/source dependencies and exact costing tests. Milestone 3: Qatar due/report/list dates and S2/S5 immutable date integration. S6 then owns UI and browser tests. Heavy checks need the coordinator's granted slot; normal verification and independent combined source review remain mandatory before manual historical UI entry.

No new environment variables, provider interaction, protected databases, real mail, deployment or sample-record entry is required for this feature.

## Frozen frontend wire contract (S6)

Supported milestone-2 POST routes and existing payloads: `/api/sales`, `/api/purchases`, `/api/opening-balances`, `/api/receipts`, `/api/payments`, `/api/deposits`, `/api/advances`. Add `transaction_date?: string` in strict YYYY-MM-DD form and `backdate_reason?: string`; omit unused keys rather than sending null. Omission remains omission across retained retries. Existing idempotency/version keys and ordinary payload fields stay unchanged. Until milestone 2 enablement, supplied date/reason keys reject instead of being ignored.

`GET /api/transaction-date` is authenticated/current-business scoped and returns `{timezone:"Asia/Qatar",today:"YYYY-MM-DD",earliest_transaction_date:"YYYY-MM-DD"|null,can_post_historical:boolean,historical_posting_enabled:boolean,reason_max_length:500,reason_length_unit:"unicode_scalar_values",historical_money_operations:["customer_receipt","supplier_payment","customer_deposit","supplier_advance"]}`. Feature enablement is false in foundation-only source; S6 must respect it. Role eligibility is additional to each existing action permission. Existing `open_periods` bootstrap entries provide selected `id`, `starts_on`, `ends_on`; only open periods are listed. Selected date bounds are inclusive intersection of period dates, business earliest date and server today. Refresh readiness after a posting/context switch; never compute Qatar today using the browser clock.

Reason count uses JavaScript `[...reason].length` / Rust `.chars().count()`, including whitespace; reason must contain non-whitespace text. Preserve verbatim reason in payload/hash/audit. This confirms S6's Unicode-scalar preparatory counter rather than a byte limit.

Domain rejection envelope remains `{error:{code,message,details?}}`: HTTP400 `transaction_date_future`, `transaction_date_unsupported`, `transaction_date_reason_invalid`, `transaction_date_outside_period`; HTTP409 `transaction_date_before_activity`, existing `period_closed`, `idempotency_mismatch`; HTTP403 `forbidden`; HTTP401 `unauthenticated`. Foundation middleware currently uses generic400 `validation_failed` with a not-enabled message, to be replaced by supported handler wiring in milestone2. Retain edited date/reason on every rejection. Refresh/review chronology or period conflicts; never silently set today/retry with a changed key.

Final live document/report DTOs expose effective `transaction_date` (Qatar fallback for legacy), `transaction_date_source` (`explicit`/`server_today`/`legacy_recorded`), nullable `transaction_sequence`, and existing actual `posted_at`. These read DTO additions are milestone3 work, not present yet. Optional immutable RenderDocument fields are captured only on new eligible issuance by S2; omitted for old sealed contracts. Exact optional placement/version follows S2's owned handoff. Rendering labels the transaction date separately from actual `issued_at`/recorded time. Never claim a June transaction was issued/recorded in June.
