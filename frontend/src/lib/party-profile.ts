import type { Party, PartyEntityType } from "./types"

export function partyNameLabel(entityType: PartyEntityType) {
  return entityType === "company"
    ? "Company name"
    : entityType === "person"
      ? "Person name"
      : "Name"
}

/** Older responses remain unclassified; never guess from names, roles or volume. */
export function partyEntityType(
  party: Pick<Party, "entity_type">
): PartyEntityType {
  return party.entity_type === "person" || party.entity_type === "company"
    ? party.entity_type
    : "unknown"
}

export type PartyCommercialProfile = {
  legal_name: string
  address: string
  contact_name: string
  contact_email: string
  contact_role: string
}
export const emptyPartyProfile: PartyCommercialProfile = {
  legal_name: "",
  address: "",
  contact_name: "",
  contact_email: "",
  contact_role: "",
}
export function partyProfile(
  party: Pick<
    Party,
    "legal_name" | "address" | "contact_name" | "contact_email" | "contact_role"
  >
): PartyCommercialProfile {
  return {
    legal_name: party.legal_name ?? "",
    address: party.address ?? "",
    contact_name: party.contact_name ?? "",
    contact_email: party.contact_email ?? "",
    contact_role: party.contact_role ?? "",
  }
}
export const partyProfileFields = [
  { name: "legal_name", label: "Legal name", limit: 200 },
  { name: "address", label: "Address", limit: 2000 },
  { name: "contact_name", label: "Contact name", limit: 200 },
  { name: "contact_email", label: "Contact email", limit: 254 },
  { name: "contact_role", label: "Contact job title", limit: 200 },
] as const
export function partyProfileErrors(profile: PartyCommercialProfile) {
  const errors: Partial<Record<keyof PartyCommercialProfile, string>> = {}
  for (const field of partyProfileFields) {
    const value = profile[field.name].trim()
    if (field.name === "contact_email") {
      if (
        value &&
        (new TextEncoder().encode(value).length > 254 ||
          !value.includes("@") ||
          !value.split("@", 2)[0] ||
          !value.slice(value.indexOf("@") + 1).includes(".") ||
          /\p{White_Space}/u.test(value))
      )
        errors.contact_email =
          "Enter a contact email with a local name and dotted domain, with no spaces, and not too long."
      continue
    }
    if (Array.from(value).length > field.limit)
      errors[field.name] =
        `${field.label} must be at most ${field.limit} characters.`
    else if (
      Array.from(value).some(
        (character) =>
          /\p{Cc}/u.test(character) &&
          !(field.name === "address" && ["\n", "\r"].includes(character))
      )
    )
      errors[field.name] =
        `${field.label} contains an unsupported control character.`
  }
  return errors
}
/** Unchanged values are omitted; explicit edits to blank clear only that saved fact. */
export function partyProfilePatch(
  next: PartyCommercialProfile,
  saved = emptyPartyProfile
) {
  const patch: Partial<Record<keyof PartyCommercialProfile, string | null>> = {}
  for (const field of partyProfileFields) {
    const value = next[field.name].trim()
    if (value !== saved[field.name].trim()) patch[field.name] = value || null
  }
  return patch
}

/** Where a customer or supplier record was first added. */
export function partySourceLabel(source: Party["source_context"]): string {
  if (source === "sale") return "Sale"
  if (source === "purchase") return "Purchase"
  if (source === "trade_in") return "Trade-in"
  if (source === "import") return "Import"
  return "Directory"
}
