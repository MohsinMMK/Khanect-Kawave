# Parties

Governs: party profile fields, Person/Company classification, contact facts and what new documents capture from a party.
Implemented in: `backend/src/domain/party.rs`, `backend/src/http/parties.rs`, `backend/src/domain/document_snapshot.rs` (capture), `backend/src/domain/quote_approval.rs` (`QuotePublicParty`), `frontend/src/features/parties/`, `frontend/src/lib/party-profile.ts`
Related: [documents](documents.md), [quotes](quotes.md), [API](../api.md), [policies](../policies.md)

## Scope

- One `parties` record serves customers, suppliers or both. Roles (`is_customer`, `is_supplier`) are explicit flags; at least one is required.
- The fields below are descriptive identity. They never change roles, pricing groups, terms, credit, AR/AP, permissions or tax treatment.
- No tax identifier or legal-verification status exists. `legal_name` is declared text, not proof of registration.
- A walk-in sale needs no party. No party field (email, address, legal name) is ever required to sell.

## Endpoints and shapes

- `GET /api/parties`, `GET /api/parties/{id}`, `POST /api/parties`, `PATCH /api/parties/{id}` and the POS bootstrap party list all return the same `Party` shape, including every field below.
- `POST` and `PATCH` take the same `PartyWrite` body. `display_name`, `is_customer` and `is_supplier` are required on both; there is no partial PATCH DTO.
- Archive/restore (`POST /api/parties/{id}/archive|restore`) are owner-only. Other party reads/writes allow owner, accountant and cashier.
- Validation failures use the standard `validation_failed` envelope. Wrong JSON types are rejected.

## Field table

"Omitted", "null" and "blank" describe `PATCH` behavior unless stated. Blank means empty or whitespace-only after trimming.

| Field | Migration | Limits and normalization | POST omitted/null | PATCH omitted | PATCH null or blank | Captured on new documents? |
| --- | --- | --- | --- | --- | --- | --- |
| `display_name` | base | Required; trimmed; 1–200 bytes (API checks byte length) | Required | Required | Rejected | Yes, as identity `name` |
| `phone` | 0045 | Trimmed; empty allowed; otherwise 7–15 digits, max 32 chars, digits and `+-() .` only | Stored as `''` | Preserved | `null` preserves; `''` clears | Yes (`''` becomes null) |
| `email` | 0045 | Trimmed; empty allowed; otherwise lightweight email check (see contact rules) | Stored as `''` | Preserved | `null` preserves; `''` clears | Yes (`''` becomes null) |
| `notes` | base | Max 2,000 bytes; stored verbatim (whitespace and newlines kept) | Stored as `''` | Preserved | `null` preserves; `''` clears | Never |
| `legal_name` | 0070 | Trimmed; max 200 chars; control characters rejected | `null` | Preserved | Cleared to `null` | Yes, when present |
| `address` | 0070 | Trimmed; max 2,000 chars; LF/CR allowed, other controls rejected | `null` | Preserved | Cleared to `null` | Yes, when present |
| `contact_name` | 0070 | Trimmed; max 200 chars; control characters rejected | `null` | Preserved | Cleared to `null` | Yes, when present |
| `entity_type` | 0071 | `person`, `company` or `unknown` (exact lowercase strings) | Stored as unknown (`NULL`) | Preserved | `null` preserves; `"unknown"` clears to `NULL` | Yes, when person/company |
| `contact_email` | 0074 | Trimmed; same email check as `email`; max 254 bytes | `null` | Preserved | Cleared to `null` | Never |
| `contact_role` | 0074 | Trimmed; max 200 chars; control characters rejected | `null` | Preserved | Cleared to `null` | Never |

- Database `CHECK` constraints independently enforce the 0070/0074 limits (character length, or bytes for `contact_email`) and reject stored blanks. 0071 only admits `person` or `company`; `NULL` means unknown.
- Migrations 0070, 0071 and 0074 add nullable columns only. No default, backfill or document rewrite. Legacy rows read as `null` / `unknown` until staff edit them.
- Party import (`POST /api/parties/imports/commit`) sets only name, roles and notes. Imported parties are unknown type with no profile fields.

## Entity type rules

- Classification is explicit and independent of roles. A Person or Company may be customer, supplier or both.
- Nothing infers a type: not the name, legal name, contact, role, source or purchase quantity.
- `unknown` is not "person". The API returns `unknown` for legacy rows, imports and any create that omits the type.
- `display_name` is always the billed buyer name: the person's name for Person, the company name for Company. It never falls back to `contact_name` or `legal_name`.
- A company contact is `contact_name` metadata only. It is never the financial party, `party_id` or billed name, and no linked Person party or staff account is created.
- Changing the type does not clear existing legal/address/contact facts.
- Type changes affect the current profile and future issues only. No posted document, number or ledger row changes.

### UI default (intentional)

- One add form (`party-create-sheet.tsx`) serves the Customers and Suppliers pages and the in-flow add from sales, quotes, purchases and trade-ins. It always sends `entity_type` on create, defaulting to **Person** for a customer or trade-in customer and **Company** for a supplier; staff change it when needed. Records added from a list page send `source_context: "directory"`, in-flow adds their origin.
- This is a UI convenience. The API contract is unchanged: an omitted or null type on `POST` still stores unknown.
- The edit form starts from the saved type. Unknown shows neither radio selected with a "Not classified" hint. `entity_type` is sent only when staff change it. The UI offers only Person/Company, so it never clears a type back to unknown.
- Company reveals the optional legal name, address and contact fields. Person hides them unless a value is already present.
- Create sends only entered profile fields. Edit sends only changed profile fields, with `null` for a field cleared to blank.

## Contact rules

- Primary `phone`/`email` and contact facts (`contact_name`, `contact_email`, `contact_role`) are separate. UI labels: Contact person, Contact email, Contact job title.
- Email check (both `email` and `contact_email`): at most 254 bytes, non-empty local part and domain separated by `@`, domain contains a dot, no whitespace. This is lightweight validation, not a deliverability check.
- `contact_email` never replaces the primary email, never selects a delivery recipient and never triggers a send.
- `contact_role` is a free-text job title. A value such as "owner" never maps to a staff role, capability or customer/supplier flag.
- Notes are never parsed for contacts, and contacts are never backfilled from notes.

## Permissions and audit

- Books controls (customer group, customer/supplier payment terms, customer credit limit) are owner/accountant only. A cashier sending any of them gets 403, and cashier reads redact credit facts.
- A cashier may edit descriptive fields and type, but cannot remove a role that still has protected terms, group or credit limit (403).
- Roles drive control cleanup: removing the customer role clears customer group/terms/limit; removing supplier clears supplier terms.
- Create and update write an audit event in the same transaction as the change. The payload includes `display_name`, `entity_type` (`unknown` when null) and every profile/contact field. Updates record before and after. If the audit insert fails, the change rolls back.

## Document snapshot capture

- At issue, `capture_issue_identity` reads the saved party once and freezes `DocumentIdentity` into `document_issue_snapshots.customer`:
  `name` = `display_name`, plus `address`, `phone`, `email`, `legal_name`, `contact_name` (blanks become null) and `entity_type` only when person/company.
- `contact_email`, `contact_role` and `notes` are never captured.
- `entity_type`, `legal_name` and `contact_name` are serde-defaulted and omitted when absent, so older snapshots keep byte-identical JSON and digests.
- New quote revisions capture the same facts into `QuotePublicParty`. Accepted-quote fulfillment copies the frozen quoted identity onto the invoice and does not reread the party.
- Historical documents never use the current profile. Renaming, editing, reclassifying or archiving a party leaves issued snapshots and hashes unchanged. Legacy snapshots show identity as unavailable.
- Rendering: a frozen Company identity labels the buyer "Billed company" and the contact "Contact person". Detailed output shows recorded legal/contact/address/phone/email facts. Simple receipts omit them. See [documents](documents.md#simple-and-detailed-visibility).
