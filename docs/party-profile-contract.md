# Additive party profile contract (S2)

Parent assigned S2 the party domain and corresponding existing HTTP handlers on
2 October 2026 after S6 checkpoint 575c023. This extends the same parties API;
it does not create a customer-only financial engine or change supplier/customer
roles, archival actions, books controls, cashiers' existing authority or walk-in
requirements. No tax identifiers or legal verification status are added.

## Frozen interface proposal for owner integration

`POST /api/parties` and `PATCH /api/parties/{id}` accept three additional optional
nullable strings: `legal_name`, `address`, `contact_name`. `GET /api/parties`,
`GET /api/parties/{id}` and POS bootstrap's existing Party shape return all three
as `string | null`. Existing display_name, notes, phone/email, roles, creation
source, credit limits and terms keep their current contract.

| Field | Normalization and limit |
| --- | --- |
| legal_name | Trim surrounding whitespace; at most 200 Unicode characters |
| address | Trim surrounding whitespace; at most 2,000 Unicode characters; LF/CR permitted for multiline addresses |
| contact_name | Trim surrounding whitespace; at most 200 Unicode characters |

All are optional for all parties. Missing on creation means null. Missing on
PATCH preserves the saved field; explicit null or whitespace-only clears it to
null. Reject other control characters (including NUL) and wrong JSON types;
ordinary validation uses the existing validation_failed envelope. Database
nullable columns and character-length checks independently enforce the limits.
No existing party or historical document is backfilled with invented facts.

Books controls remain owner/accountant-only. New descriptive fields are basic
identity like current display name/phone/email; cashiers may maintain them within
the already authorized party workflow. A cashier cannot implicitly remove roles
with existing protected terms/groups/credit limits. Profile changes and their
before/after audit evidence commit together using existing party transactions.

## New immutable document identity

New issue capture reads the saved party address/legal_name/contact_name once.
`DocumentIdentity` retains name/address/phone/email and adds optional `legal_name`
and `contact_name`, serde defaulted and omitted when null. Old stored JSON has no
new values; typed serialization and prior snapshot digests therefore stay stable.
Captured name continues to mean display name; legal_name is separately declared
profile text, not proof of a legally registered identity. Internal party notes
never enter a public snapshot.

S3 owns its quote issue profile capture and DocumentIdentity literal. It must read
these exact fields in new frozen QuotePublicParty revisions and copy accepted
values through its shared DTO; new quote fields need serde defaults/omission for
old revision hash compatibility. S2's fulfillment hook copies the full accepted
DocumentIdentity and does not reread current party profiles. S5/S6 own rendering
and controls; they must display recorded legal/address/contact facts rather than
current profile fields on historical documents.

## Authored acceptance plan and prerequisites

Real HTTP/owned-DB regression will cover create/list/get/PATCH roundtrip;
old-client omission, null/blank clearing, Unicode boundaries/control validation;
customer/supplier/both and cashier identity vs books guards; failed audit rollback;
new sale issue then rename/change/archive with unchanged snapshot and checksum;
walk-in optional details; raw SQL length guards and migration legacy-null state.
Dedicated tests attach through the S2-owned party module, not shared registration.
No heavy test runs are authorized without the coordinator's slot.

Current documents source base is clean `14d950b86f0618c658d54deddaa484072667aaff`.
Coordinator's combined-check was observed read-only at
`5d760b6e184677d4defadf46d0bc2ec4a65a1f58`; that observation does not authorize
S2 to merge or edit combined-check. Parent/coordinator must confirm/propagate the
approved combined dependency base before compilation acceptance.

**Required missing prerequisite:** S1's registry currently reserves S2 only
0049–0052 and 0069. Reserve one fresh S2 tenant migration ordinal/name for these
three nullable party profile columns (proposed name: party_commercial_profile).
S2 has not written new SQL or reused a reserved number before this assignment.
This file is a contract/design handoff, not a claim of implemented persistence,
executed tests, frontend completion or release readiness.
