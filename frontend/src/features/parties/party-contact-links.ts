import type { Party } from "@/lib/types"

/**
 * Map labels and the saved contact choices of a customer or supplier. The
 * phone, email and copy links themselves are `lib/contact-links`.
 */

function mapProvider(host: string): string | undefined {
  const name = host.toLowerCase().replace(/^www\./, "")
  if (
    name === "goo.gl" ||
    name.endsWith(".goo.gl") ||
    name === "google.com" ||
    name.startsWith("google.") ||
    name.startsWith("maps.google.")
  )
    return "Google Maps"
  if (name === "maps.apple.com" || name === "maps.apple") return "Apple Maps"
  if (name === "waze.com" || name.endsWith(".waze.com")) return "Waze"
  if (name.endsWith("openstreetmap.org")) return "OpenStreetMap"
  return undefined
}

function placeFromPath(url: URL): string | undefined {
  const match = /\/place\/([^/]+)/.exec(url.pathname)
  if (!match?.[1]) return undefined
  try {
    return decodeURIComponent(match[1].replace(/\+/g, " ")).trim() || undefined
  } catch {
    return undefined
  }
}

function placeFromQuery(url: URL): string | undefined {
  for (const name of ["q", "query", "destination", "address"]) {
    const value = url.searchParams.get(name)?.trim()
    // Bare coordinates say nothing a person can read.
    if (value && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(value))
      return value
  }
  return undefined
}

/**
 * A short, readable name for a map link instead of the long address: the
 * place name inside the link when it carries one, otherwise the first line
 * of the saved address, otherwise the map service's name.
 */
export function mapLinkLabel(
  mapUrl: string,
  address?: string | null
): { label: string; provider: string } {
  let url: URL | undefined
  try {
    url = new URL(mapUrl)
  } catch {
    url = undefined
  }
  const provider = (url && mapProvider(url.hostname)) ?? "Map"
  const place = url ? (placeFromPath(url) ?? placeFromQuery(url)) : undefined
  const addressLine = address
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  const host = url?.hostname.replace(/^www\./, "")
  return {
    label:
      place ??
      addressLine ??
      (provider === "Map" ? (host ?? "Map link") : `Open in ${provider}`),
    provider: provider === "Map" ? (host ?? "Map link") : provider,
  }
}

/** One saved mobile or email, named as the customer sheet names its row. */
export type ContactChoice = {
  label: string
  value: string
}

type ContactLists = Pick<
  Party,
  | "phone"
  | "email"
  | "contact_name"
  | "contact_phone"
  | "contact_email"
  | "extra_phones"
  | "extra_emails"
  | "contact_extra_phones"
  | "contact_extra_emails"
>

function choices(
  noun: string,
  main: string | null | undefined,
  extras: readonly string[] | undefined,
  contactName: string | null | undefined,
  contactMain: string | null | undefined,
  contactExtras: readonly string[] | undefined
): ContactChoice[] {
  const contact = contactName?.trim() || "Contact person"
  const listed: ContactChoice[] = [
    ...[main, ...(extras ?? [])].map((value, index) => ({
      label: index === 0 ? noun : `${noun} ${index + 1}`,
      value: value?.trim() ?? "",
    })),
    ...[contactMain, ...(contactExtras ?? [])].map((value, index) => ({
      label: index === 0 ? contact : `${contact} · ${noun} ${index + 1}`,
      value: value?.trim() ?? "",
    })),
  ]
  // The same number saved twice is one choice.
  const seen = new Set<string>()
  return listed.filter((choice) => {
    const key = choice.value.toLocaleLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Every saved mobile: the customer's, then their contact person's. */
export function partyPhoneChoices(party: ContactLists): ContactChoice[] {
  return choices(
    "Mobile",
    party.phone,
    party.extra_phones,
    party.contact_name,
    party.contact_phone,
    party.contact_extra_phones
  )
}

/** Every saved email: the customer's, then their contact person's. */
export function partyEmailChoices(party: ContactLists): ContactChoice[] {
  return choices(
    "Email",
    party.email,
    party.extra_emails,
    party.contact_name,
    party.contact_email,
    party.contact_extra_emails
  )
}
