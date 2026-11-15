import { shopLocation } from "@/lib/shop-location"
import { toast } from "@/lib/toast"

/**
 * Links and copying for a phone number, email address or web link, wherever
 * one shows: a record's contact rows, a register's cells, a share dialog.
 * Nothing here is fetched: the app only opens or copies these addresses.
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

/** Copies text and says so; when the browser refuses, says how to copy by hand. */
export async function copyText(value: string, copied: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(copied)
  } catch {
    toast.error("Could not copy. Select the text and copy it instead.")
  }
}

/** A web address that opens in a new tab: only http and https. */
export function webHref(value: string): string | undefined {
  const text = value.trim()
  if (!text) return undefined
  try {
    const url = new URL(
      /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`
    )
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}
