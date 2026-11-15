import type { DocumentIdentity } from "@/lib/render-document"
import { formatPhone } from "@/lib/phone-number"
import type { Party } from "@/lib/types"

/**
 * The customer facts an invoice freezes and prints beside the name (parties
 * spec): legal name, contact person, address, phone and email. Contact email,
 * contact role and private notes are never printed, so they are not here.
 */
export type CustomerContact = Pick<
  DocumentIdentity,
  "entity_type" | "legal_name" | "contact_name" | "address" | "phone" | "email"
>

type CustomerContactFactKey =
  | "legal_name"
  | "contact"
  | "address"
  | "phone"
  | "email"

export type CustomerContactFact = {
  key: CustomerContactFactKey
  label: string
  value: string
  /** Phone numbers and email addresses read left to right in Arabic too. */
  ltr: boolean
}

/** The printable contact facts of a customer profile, before posting. */
export function partyContact(party: Party): CustomerContact {
  return {
    entity_type: party.entity_type,
    legal_name: party.legal_name ?? null,
    contact_name: party.contact_name ?? null,
    address: party.address ?? null,
    phone: party.phone ?? null,
    email: party.email ?? null,
  }
}

/** Filled contact facts in print order; blanks are left out. */
export function customerContactFacts(
  contact: CustomerContact | null | undefined
): CustomerContactFact[] {
  if (!contact) return []
  const facts: Array<CustomerContactFact | null> = [
    fact("legal_name", "Legal name", contact.legal_name, false),
    fact(
      "contact",
      contact.entity_type === "company" ? "Contact person" : "Contact",
      contact.contact_name,
      false
    ),
    fact("address", "Address", contact.address, false),
    fact(
      "phone",
      "Phone",
      contact.phone ? formatPhone(contact.phone) : null,
      true
    ),
    fact("email", "Email", contact.email, true),
  ]
  return facts.filter((item): item is CustomerContactFact => item !== null)
}

function fact(
  key: CustomerContactFactKey,
  label: string,
  value: string | null | undefined,
  ltr: boolean
): CustomerContactFact | null {
  const trimmed = value?.trim()
  return trimmed ? { key, label, value: trimmed, ltr } : null
}
