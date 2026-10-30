# Parties

Governs: party profile fields, Person/Company classification, contact facts, profile pictures, staff notes with follow-ups, the Customers and Suppliers registers and what new documents capture from a party.
Implemented in: `backend/src/domain/party.rs`, `backend/src/domain/party_notes.rs`, `backend/src/domain/party_avatar.rs`, `backend/src/domain/customer_register.rs`, `backend/src/http/parties.rs`, `backend/src/domain/document_snapshot.rs` (capture), `backend/src/domain/quote_approval.rs` (`QuotePublicParty`), `frontend/src/features/parties/`, `frontend/src/lib/party-profile.ts`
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
- `Party.updated_at` changes with every profile edit, archive and restore. A `PATCH` that sends it back as `expected_updated_at` (the exact string received, never re-formatted through a date type, and refreshed from each `PATCH` response) is refused with `409 version_conflict` when someone saved in between; a `PATCH` without it saves as before.
- The Customers and Suppliers pages read paged registers, `GET /api/parties/customers` and `GET /api/parties/suppliers`, each `{rows, has_more, total}`. Search matches every word against the name, legal name, address, primary and contact phones and emails (extra lists included), contact person and job title; a phone-like word matches any mobile's digits. Customer rows add open receivables and `last_activity_on`, the latest date of the customer's own posted documents that have no posted reversal. Both pages open a record in a side sheet; see [API](../api.md#parties) for parameters.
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
| `contact_phone` | 0085 | Trimmed; same digit and character rules as `phone` | `null` | Preserved | Cleared to `null` | Never |
| `map_url` | 0085 | Trimmed; `https://` followed by at least one character; max 2,000 chars; no whitespace or control characters | `null` | Preserved | Cleared to `null` | Never |
| `extra_phones`, `contact_extra_phones` | 0088 | Lists of up to 10; each follows the `phone` rules, no blanks; repeats (by digits) and the main `phone` / `contact_phone` are dropped | Empty list | Preserved | `null` preserves; `[]` clears | Never |
| `extra_emails`, `contact_extra_emails` | 0088 | Lists of up to 10; each follows the email check, no blanks; repeats (ignoring case) and the main `email` / `contact_email` are dropped | Empty list | Preserved | `null` preserves; `[]` clears | Never |

- Database `CHECK` constraints independently enforce the 0070/0074/0085/0088 limits (character length, or bytes for `contact_email`) and reject stored blanks. 0071 only admits `person` or `company`; `NULL` means unknown. An empty list is stored as `NULL` and returned as `[]`.
- Migrations 0070, 0071, 0074, 0085 and 0088 add nullable columns only. No default, backfill or document rewrite. Legacy rows read as `null` / `unknown` until staff edit them.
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

- Every add, on the Customers and Suppliers pages and in-flow from sales, quotes, purchases and trade-ins, uses the one form `usePartyAdd` (`features/parties/party-add-form.tsx`); the in-flow sheet is `party-create-sheet.tsx`. Every form sends `entity_type` on create: the page forms ask Person or Company first, and the in-flow sheet defaults to **Person** for a customer or trade-in customer and **Company** for a supplier. Records added from a list page send `source_context: "directory"`, in-flow adds their origin.
- This is a UI convenience. The API contract is unchanged: an omitted or null type on `POST` still stores unknown.
- The profile's Type field starts from the saved type. Unknown reads "Not classified" here and in the Customers and Suppliers registers' Type column, and editing it starts on "Choose" so any choice, Person included, saves. `entity_type` is sent only when staff change it. The UI offers only Person/Company, so it never clears a type back to unknown.
- Company reveals the optional legal name, address and contact fields. Person hides them unless a value is already present.
- Create sends only entered profile fields. Edit sends only changed profile fields, with `null` for a field cleared to blank.

## Contact rules

- Primary `phone`/`email` and contact facts (`contact_name`, `contact_email`, `contact_role`, `contact_phone`) are separate. UI labels: Contact person, Contact email, Contact job title, Contact mobile.
- Email check (both `email` and `contact_email`): at most 254 bytes, non-empty local part and domain separated by `@`, domain contains a dot, no whitespace. This is lightweight validation, not a deliverability check.
- `contact_email` never replaces the primary email, never selects a delivery recipient and never triggers a send.
- `contact_role` is a free-text job title. A value such as "owner" never maps to a staff role, capability or customer/supplier flag.
- Notes are never parsed for contacts, and contacts are never backfilled from notes.
- `map_url` is a link staff paste from a map app. The server never fetches it; the UI only opens it in a new tab or copies it. The customer sheet shows a short label: the place name inside the link (`/place/<name>` or a `q`/`query`/`destination`/`address` value that is not bare coordinates), else the first address line, else "Open in <service>".
- `party_avatars` (0087) keeps at most one profile picture per party, apart from the `parties` row: PNG, WebP or JPEG up to 128 KiB whose content matches its type, with its SHA-256 and who last set it. The browser shrinks the picture before upload. `GET`, `POST` and `DELETE /api/parties/{id}/avatar` read, set or remove it (setting and removing need `PartyWrite` and are audited as `party.avatar_set|avatar_remove`). `Party.avatar_version` (null without a picture) changes with it, so lists know when to refetch. Pictures are never captured on documents.
- The sheet's WhatsApp link keeps a number's own country code (`+` or `00`) and reads a bare 8-digit number as Qatar (+974). Email offers the device mail app, Gmail in a new tab, or copy.

## Staff notes

- `party_notes` (0085) holds dated staff notes for any party, each with an optional `follow_up_on` business date (2000-01-01 to 2100-12-31). Body: trimmed, 1–2,000 characters; control characters other than newline and tab are rejected.
- Notes are descriptive only. Nothing financial, no permission and no document reads them, and they are never captured on documents.
- A note's author and creation time never change. The author or the owner may edit its text and follow-up date (0086); the row keeps `edited_at` and `edited_by_user_id`, and changing the follow-up date reopens a done note. An edit that changes nothing writes nothing. A note with a follow-up date can be marked done or open again; a note without one cannot. Removing sets `removed_at`, and a removed note never changes; rows are never deleted or truncated (database triggers enforce this).
- Routes: `GET /api/parties/{id}/notes` (owner, accountant, cashier) returns the newest 200 unremoved notes. `POST .../notes`, `POST .../notes/{note_id}/done` (`{"done": bool}`), `POST .../notes/{note_id}/edit` (`{body, follow_up_on?}`) and `POST .../notes/{note_id}/remove` also need `PartyWrite`. Only the author or the owner may edit or remove a note (403 otherwise).
- Create takes an `idempotency_key` (one per attempt, reused on a retry; 0089 stores it with a hash of the note, unique per author and never changed). A retry with the same key and note returns the saved note; the same key with another note is `409 idempotency_mismatch`.
- An archived party's notes and picture are read-only: every note write and setting or removing the picture is `409 party_archived` until it is restored.
- Each create, done, reopen, edit and remove writes an audit event (`party_note.create|done|reopen|edit|remove`, entity `party`) in the same transaction.
- The party's single `notes` field stays the "General note" edited with the profile. The customer sheet's Notes tab shows it above the dated notes. Open follow-ups come first, soonest due first, marked Overdue, Due today or Due <date> against the shop's business date. Overdue and due-today follow-ups also show on top of the sheet.

## Permissions and audit

- Books controls (customer group, customer/supplier payment terms, customer credit limit) are owner/accountant only. A cashier sending any of them gets 403, and cashier reads redact credit facts.
- A cashier may edit descriptive fields and type, but cannot remove a role that still has protected terms, group or credit limit (403).
- Roles drive control cleanup: removing the customer role clears customer group/terms/limit; removing supplier clears supplier terms.
- Create and update write an audit event in the same transaction as the change. The payload includes `display_name`, `entity_type` (`unknown` when null) and every profile/contact field. Updates record before and after. If the audit insert fails, the change rolls back.

## Document snapshot capture

- At issue, `capture_issue_identity` reads the saved party once and freezes `DocumentIdentity` into `document_issue_snapshots.customer`:
  `name` = `display_name`, plus `address`, `phone`, `email`, `legal_name`, `contact_name` (blanks become null) and `entity_type` only when person/company.
- `contact_email`, `contact_role`, `contact_phone`, `map_url`, the extra phone and email lists, the profile picture, `notes` and staff notes are never captured.
- `entity_type`, `legal_name` and `contact_name` are serde-defaulted and omitted when absent, so older snapshots keep byte-identical JSON and digests.
- New quote revisions capture the same facts into `QuotePublicParty`. Accepted-quote fulfillment copies the frozen quoted identity onto the invoice and does not reread the party.
- Historical documents never use the current profile. Renaming, editing, reclassifying or archiving a party leaves issued snapshots and hashes unchanged. Legacy snapshots show identity as unavailable.
- Rendering: a frozen Company identity labels the buyer "Billed company" and the contact "Contact person". Detailed output shows recorded legal/contact/address/phone/email facts. Simple receipts omit them. See [documents](documents.md#simple-and-detailed-visibility).
