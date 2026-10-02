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
}
export const emptyPartyProfile: PartyCommercialProfile = {
  legal_name: "",
  address: "",
  contact_name: "",
}
export function partyProfile(
  party: Pick<Party, "legal_name" | "address" | "contact_name">
): PartyCommercialProfile {
  return {
    legal_name: party.legal_name ?? "",
    address: party.address ?? "",
    contact_name: party.contact_name ?? "",
  }
}
export const partyProfileFields = [
  { name: "legal_name", label: "Legal name", limit: 200 },
  { name: "address", label: "Address", limit: 2000 },
  { name: "contact_name", label: "Contact name", limit: 200 },
] as const
export function partyProfileErrors(profile: PartyCommercialProfile) {
  const errors: Partial<Record<keyof PartyCommercialProfile, string>> = {}
  for (const field of partyProfileFields) {
    const value = profile[field.name].trim()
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
