# Explicit Person / Company party entity contract (S2)

Focused parent authorization: explicit buyer entity classification, independent
of Customer/Supplier/Both roles and order quantity. S2 owns party backend/API,
audit and future-issue snapshot contract; S6 owns every frontend change. No live
data writes, seeding, historical reclassification or financial-engine change.
This is the concrete contract before coordinator-confirmed source/migration setup.

## Additive API

```ts
type PartyEntityType = 'person' | 'company'
type Party = {
  // Existing fields remain.
  id: string
  display_name: string
  entity_type: PartyEntityType | null
  is_customer: boolean
  is_supplier: boolean
  legal_name: string | null
  address: string | null
  contact_name: string | null
}
type PartyWrite = {
  // Existing required fields and financial controls remain.
  display_name: string
  is_customer: boolean
  is_supplier: boolean
  entity_type?: PartyEntityType | null
  legal_name?: string | null
  address?: string | null
  contact_name?: string | null
}
```

Same GET /api/parties, GET /api/parties/{id}, POST/PATCH party response and POS
bootstrap shapes, with one additive entity_type. Stored type is nullable text,
with only person/company accepted when non-null. No default person/company and
no data UPDATE/backfill in the new migration. Null means type was not recorded,
including legacy rows and compatibility creates; it does not mean Person.

For Company, display_name is the required company buyer name; for Person it is
the required person's buyer name. Keep the existing display-name validation and
required field. No duplicate company_name/person_name aliases or name precedence
rules are introduced. Empty/missing buyer name cannot fall back to contact_name
or legal_name. Legal name/address/phone/email/terms keep their current optional
profile contract; declared legal name is not verification of registration.

Human contact is separate contact_name metadata and never the financial party,
party_id or billed name. Company contact is optional. Existing saved descriptive
contact fields remain compatible and are not silently deleted by a type change;
new UI presents company contact separately from the required billed buyer name.
No automatic linked Person party/staff account is created for a company contact.

On POST, missing/null entity_type creates an unknown type for old clients; the
new UI must explicitly select Person or Company. On PATCH, missing/null preserves
the existing type. Only an explicit person/company string classifies or corrects
it; there is no clear-to-unknown operation in this focused API. Reject unknown
strings, wrong case and non-string values. Existing legal/address/contact PATCH
null/blank-clears semantics do not change.

Customer/Supplier/Both flags remain independently explicit for both entity types.
The entity type never infers roles, source, pricing groups, credit/terms, AR/AP,
permissions or classification from sales quantity, company-like name or legal
name. Existing active-party and books-control checks stay authoritative. Type
choice uses existing basic profile permissions; it adds no financial capability.

## Audit and immutable identity

Create and before/after profile update audit include explicit entity_type and the
billed display_name in the same existing mutation transaction. Type corrections
change only the current profile and future issues; no old ledger/AR/AP posting,
number or document is rewritten. Failed audit must roll back the profile change.

DocumentIdentity gains optional entity_type, serde-defaulted and omitted when
unknown. A new issue captures the explicit saved type plus buyer/contact facts
once; root identity.name remains the billed buyer display_name, never contact.
Old JSON gains no type during loading and keeps previous typed hash bytes. No
current-party fallback is used for old documents even after staff classify them.
Issuer type remains unknown unless a separate approved issuer-type source exists;
do not assume every shop/legal issuer is Company.

S3 owns new quote capture/its DTO initializer: add the optional type with default
and omit-if-null so old revision/offer/render hashes stay stable. Acceptance and
fulfillment retain the frozen quoted buyer/type/contact even if the current party
profile changes. S2's existing fulfillment hook copies the exact accepted typed
identity. S5/S6 display recorded Company/Person when present, unknown when absent,
and a company contact as Contact/Attention rather than the billed buyer.

## Required tests and owner followups

- Enum/required buyer-name validation and old omitted/null compatibility.
- Create/get/list/bootstrap/PATCH roundtrip and explicit correction auditing.
- Person and Company with each Customer/Supplier/Both role combination; roles
  unchanged on type-only edits and existing cashier/books guards retained.
- Unknown type not inferred from name, legal text or transaction quantity.
- New Company snapshot bills company name, contact remains separate; Person
  snapshot bills person name; subsequent profile/type changes cannot change old
  frozen identity/hash. Existing canonical digest fixture remains unchanged.
- Legacy migration row remains null, raw SQL unknown type rejected, audit failure
  rollback. Execute only on coordinator-granted owned disposable schemas.

S6 must implement explicit selection and contextual required buyer-name labels,
with unknown legacy state visible and walk-in sale still allowing no party.
S3/S5 require the optional identity initializer/capture/display companions; no
shared mounting/dependency edit is needed for the existing party endpoints.

## Exact coordination prerequisites

Current S2 documents branch is clean at
11f11c454be30e88d65b107297db53cebf1d9baa before this docs-only handoff. The
combined-check was observed clean at 4ca0251fcd3028c0ffc193e395b2906b44cef917;
observation alone is not coordinator approval to adopt that base.

Parent/coordinator must confirm and propagate the exact approved combined source
base into documents (ordinary merge preserving owned changes). S1 must reserve
one fresh S2 tenant migration ordinal/name for nullable entity_type; current
registry assigns S2 only 0049–0052, 0069 and 0070. Proposed migration name is
party_entity_type; no ordinal is self-assigned or old migration changed.

After these two prerequisites, S2 implements the narrow API/audit/snapshot
extension and authored tests, then awaits an exclusive heavy-test grant. No
backend feature code, new SQL, data seed, live/runtime write, provider or remote
operation was performed for this contract checkpoint. No new environment variable
or dependency is proposed. Existing historical passes do not certify this feature.
