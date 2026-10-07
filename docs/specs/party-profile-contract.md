# Additive party profile contract (S2)

Parent assigned S2 the party domain and corresponding existing HTTP handlers on
2 October 2026 after S6 checkpoint 575c023. This extends the same parties API;
it does not create a customer-only financial engine or change supplier/customer
roles, archival actions, books controls, cashiers' existing authority or walk-in
requirements. No tax identifiers or legal verification status are added.

## Frozen additive interface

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

S1/coordinator reserved **0070 exclusively to S2** in registry commit
`e0c01a3c696d0ca370eb5c8496099bbde5da490b`; reservation evidence is
`/Users/mohsinkhan/Documents/Codex/2026-10-01/task/kawave-baseline-evidence/party-profile-migration-reservation.json`.
S2 verified the registry before authoring
[0070_party_commercial_profile.sql](../../backend/migrations/0070_party_commercial_profile.sql).
It adds only the three nullable columns and independent character-length checks;
old profile values remain null. Earlier migrations and stored snapshots are unchanged.

Persistence and new-issue capture are now implemented in S2 source. Existing
HTTP handlers consume the additive PartyWrite/Party domain DTOs automatically;
no new route or shared registration is required. The profile fields are added
in list/get/POS bootstrap and create/update/restore/archive responses. Profile
changes are included in transactional create and before/after update audit.
Source checks passed; fresh compilation/DB/browser/release acceptance is pending.
The current documents branch has not imported the approved combined dependencies.

## Owner followups before combined compilation

S3: its DocumentIdentity literal must set `legal_name:party.legal_name.clone()`
and `contact_name:party.contact_name.clone()`. Add optional QuotePublicParty
contact_name using `#[serde(default,skip_serializing_if="Option::is_none")]` so
old revision hashes do not gain a null key. Capture legal_name/address/contact_name
from the party at NEW quote issue using the saved profile, keep absent old values
unknown, and bind all present facts in its existing offer hash. Accepted invoices
already copy that exact typed identity through S2's posting hook. S2 did not edit
S3 source. This DTO literal is a known combined compile prerequisite.

S5: render present legal_name/contact_name as labelled recorded identity facts,
with no current-profile lookup. The existing address field now contains the
recorded saved address. S6: add optional fields to Party/PartyWrite and the
profile form/print identity; preserve omitted fields on older forms, use null
for explicit clearing and apply the published Unicode limits. Supplier/customer
roles, walk-in optionality and historical labels remain as before.

Parent/coordinator: propagate the approved combined base, these S2 sources and
owner DTO/display followups, then grant the documents slot for the authored
regressions and normal verification. No permission reapproval is requested.
