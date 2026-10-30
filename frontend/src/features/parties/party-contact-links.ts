import { shopLocation } from "@/lib/shop-location"
import type { Party } from "@/lib/types"

/**
 * Links built from a customer's contact facts. Nothing here is fetched: the
 * app only opens or copies these addresses.
 */

/** Digits for `tel:` keep a leading + so international numbers still dial. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`
}

/**
 * Calling codes of the countries the phone picker lists, by ISO 3166-1 code.
 * Until `lib/countries.json` carries calling codes, a shop elsewhere has none
 * here and its bare numbers are taken as written.
 */
const CALLING_CODES: Readonly<Record<string, string>> = {
  QA: "974",
  SA: "966",
  AE: "971",
  KW: "965",
  BH: "973",
  OM: "968",
  IN: "91",
  PK: "92",
  BD: "880",
  NP: "977",
  LK: "94",
  PH: "63",
  ID: "62",
  EG: "20",
  JO: "962",
  LB: "961",
  SY: "963",
  PS: "970",
  IQ: "964",
  IR: "98",
  YE: "967",
  SD: "249",
  MA: "212",
  TN: "216",
  DZ: "213",
  TR: "90",
  KE: "254",
  ET: "251",
  UG: "256",
  NG: "234",
  GH: "233",
  CN: "86",
  MY: "60",
  TH: "66",
  GB: "44",
  FR: "33",
  DE: "49",
  IT: "39",
  ES: "34",
  US: "1",
  CA: "1",
  AU: "61",
}

/**
 * A WhatsApp chat link. WhatsApp needs the country code: numbers written
 * with + or 00 keep theirs, and a bare local number (7 to 10 digits, one
 * leading 0 dropped) takes the shop country's code (`homeDial`). A longer
 * bare number is taken to carry its code already.
 */
export function whatsAppHref(
  phone: string,
  homeDial: string | undefined = CALLING_CODES[shopLocation().country_code]
): string | undefined {
  const trimmed = phone.trim()
  let digits = trimmed.replace(/\D/g, "")
  if (!trimmed.startsWith("+") && digits.startsWith("00"))
    digits = digits.slice(2)
  else if (!trimmed.startsWith("+") && homeDial) {
    const local = digits.replace(/^0/, "")
    if (local.length >= 7 && local.length <= 10) digits = `${homeDial}${local}`
  }
  return digits.length >= 7 && digits.length <= 15
    ? `https://wa.me/${digits}`
    : undefined
}

/** The mail app link; `#`, `?`, `&` and `%` in the address are escaped, so it stays whole. */
export function mailtoHref(email: string): string {
  return `mailto:${email.trim().replace(/[#?&%]/g, encodeURIComponent)}`
}

/** Opens a new Gmail message to this address in the browser. */
export function gmailComposeHref(email: string): string {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email.trim())}`
}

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
