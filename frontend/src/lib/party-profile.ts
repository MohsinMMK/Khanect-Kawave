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
  map_url: string
  contact_name: string
  contact_role: string
  contact_phone: string
  contact_email: string
}
export const emptyPartyProfile: PartyCommercialProfile = {
  legal_name: "",
  address: "",
  map_url: "",
  contact_name: "",
  contact_role: "",
  contact_phone: "",
  contact_email: "",
}
export function partyProfile(
  party: Pick<
    Party,
    | "legal_name"
    | "address"
    | "map_url"
    | "contact_name"
    | "contact_role"
    | "contact_phone"
    | "contact_email"
  >
): PartyCommercialProfile {
  return {
    legal_name: party.legal_name ?? "",
    address: party.address ?? "",
    map_url: party.map_url ?? "",
    contact_name: party.contact_name ?? "",
    contact_role: party.contact_role ?? "",
    contact_phone: party.contact_phone ?? "",
    contact_email: party.contact_email ?? "",
  }
}
/** Form order: who they are, where they are, then the person we deal with. */
export const partyProfileFields = [
  { name: "legal_name", label: "Legal name", limit: 200 },
  { name: "address", label: "Address", limit: 2000 },
  { name: "map_url", label: "Map link", limit: 2000 },
  { name: "contact_name", label: "Contact name", limit: 200 },
  { name: "contact_role", label: "Contact job title", limit: 200 },
  { name: "contact_phone", label: "Contact mobile", limit: 32 },
  { name: "contact_email", label: "Contact email", limit: 254 },
] as const

/** Same rule as the server: 7 to 15 digits, with + - ( ) . and spaces only. */
export function isValidPhone(value: string) {
  const digits = value.replace(/\D/g, "").length
  return (
    value.length <= 32 &&
    digits >= 7 &&
    digits <= 15 &&
    /^[0-9+() .-]+$/.test(value)
  )
}

/** A pasted link without a scheme is read as https. */
/** The main mobile's problem, if any (same rule as the server). */
export function partyPhoneProblem(value: string) {
  return value.trim() && !isValidPhone(value.trim())
    ? "The mobile number must have 7 to 15 digits."
    : undefined
}

/** The main email's problem, if any. */
export function partyEmailProblem(value: string) {
  const trimmed = value.trim()
  return trimmed && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed)
    ? "Enter an email like name@example.com."
    : undefined
}

export function normalizedMapUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

export function partyProfileErrors(profile: PartyCommercialProfile) {
  const errors: Partial<Record<keyof PartyCommercialProfile, string>> = {}
  for (const field of partyProfileFields) {
    const value = profile[field.name].trim()
    if (field.name === "contact_phone") {
      if (value && !isValidPhone(value))
        errors.contact_phone = "The contact mobile must have 7 to 15 digits."
      continue
    }
    if (field.name === "map_url") {
      const url = normalizedMapUrl(value)
      if (
        url &&
        (!/^https:\/\/\S+$/.test(url) ||
          url.length > 2000 ||
          /\p{Cc}/u.test(url))
      )
        errors.map_url = "Paste a map link that starts with https://."
      continue
    }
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
    const normalize = field.name === "map_url" ? normalizedMapUrl : trimmed
    const value = normalize(next[field.name])
    if (value !== normalize(saved[field.name]))
      patch[field.name] = value || null
  }
  return patch
}

function trimmed(value: string) {
  return value.trim()
}

/** Where a customer or supplier record was first added. */
export function partySourceLabel(source: Party["source_context"]): string {
  if (source === "sale") return "Sale"
  if (source === "purchase") return "Purchase"
  if (source === "trade_in") return "Trade-in"
  if (source === "import") return "Import"
  return "Directory"
}
