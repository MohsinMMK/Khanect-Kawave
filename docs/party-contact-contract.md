# Optional human contact email and job title (S2/S6)

Approved contacts base: 6e5f9e23bbb37698b88f5e6fb31ac5bf04ce95e2. The coordinator
reserved migration 0074 exclusively to S2 in contact-workflow-authorization-0074.json.
This isolated contacts branch contains no historical-date feature source.

## Existing party API additions

```ts
// Same create/get/list/PATCH/full POS party response:
type ContactFacts = {
  contact_email: string | null
  contact_role: string | null
}
// Add to existing PartyWrite payload:
type ContactWrite = {
  contact_email?: string | null
  contact_role?: string | null
}
```

Both sit beside existing contact_name. POST omission/null/blank stores NULL.
PATCH omission preserves saved value; null or whitespace-only explicitly clears
it; supplied strings are trimmed. Existing required display_name and commercial
role flags remain required; this does not introduce a new partial PATCH DTO.
Party GET/list/create/PATCH and full POS bootstrap return nullable fields through
existing handlers. Old records stay NULL until staff explicitly edit them.

contact_email uses exactly the existing primary email validator: at most 254
UTF-8 bytes, nonempty local and domain separated by @, domain includes a dot,
no whitespace. Blank values clear. This is the current lightweight application
validation, not a claim of full email-standard compliance/deliverability.
contact_role is a plain human job title, at most 200 Unicode scalar characters,
with control characters rejected. A title such as owner or accountant is allowed
text; it never maps to AuthUser.role, capabilities or Customer/Supplier flags.
Both optional fields are descriptive for all party types/roles, with existing
basic staff permission and cashier credit guards unchanged.

Primary email/phone and delivery recipient defaults retain their existing APIs
and precedence. Contact email never replaces primary email, never automatically
selects a delivery recipient, and never triggers delivery. S6 labels the fields
Contact email and Contact job title separately from Primary email and commercial
roles; optional UI fields should not require email for walk-in buyers.

## Narrow notes compatibility

PATCH omitted or JSON null notes now preserves the saved notes. Supplied notes
are stored verbatim, retaining whitespace, newlines and Unicode; explicit empty
string clears. POST still defaults notes to empty string. Existing notes length
limit is unchanged. No contact parsing, extraction, rewrite or automatic backfill
from notes is performed; existing full UI payloads keep their exact notes.

## Storage / audit / immutable boundary

0074_party_contact_details.sql adds two nullable columns and bounded constraints,
with no default, UPDATE, seed or historical document operation. Create audit and
existing locked update before/after audit include contact_email/contact_role in
the same transaction. Required audit failure rolls back contact and notes edits.

No DocumentIdentity/RenderDocument, document builder, issued JSON/hash, numbering,
delivery default or historical migration is edited. These fields are profile
facts only in this focused scope; current contact changes cannot enrich historical
artifacts. No frontend/shared mount/dependency file is owned or edited by S2.

## Authored verification / coordinator handoff

Pure test contact_fields_are_optional_nullable_bounded_and_not_auth_roles covers
omission/null/blank normalization, Unicode title limits, controls/wrong JSON types,
primary/contact email parity and verbatim notes. Ignored owned DB test
party_contact_details_roundtrip_preservation_clear_audit_and_no_backfill covers
POST/get/list/bootstrap/PATCH roundtrip, full UI payload preservation, explicit
clear, unknown old clients, legacy migration NULL values, create/update audit,
audit failure rollback and cashier job-title edits without credit permission.
Existing canonical fixture test remains the historical hash regression gate.

Source formatting and git diff checks pass. No compiler/normal suite/DB/browser
check is run under the historical aggregate resource grant. Coordinator runowner
schedules after this clean commit:

```sh
./scripts/verify-local.sh
cd backend
cargo test contact_fields_are_optional_nullable_bounded_and_not_auth_roles
cargo test canonical_v1_checksum_fixture_is_stable
cargo test party_contact_details_roundtrip_preservation_clear_audit_and_no_backfill -- --ignored --test-threads=1
```

Independent combined review and verified runtime rollout are separate gates. No
new environment variables/dependencies, real email, runtime write, seeding or
protected database action. If 0074 precedes historical rollout, the eventual
historical candidate must also include it; a cap-73 binary is not a downgrade path.
