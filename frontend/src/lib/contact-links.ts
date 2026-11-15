import { homeDial as shopDial } from "@/lib/phone-number"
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
 * A WhatsApp chat link. WhatsApp needs the country code: numbers written
 * with + or 00 keep theirs, and a bare local number (7 to 10 digits, one
 * leading 0 dropped) takes the shop country's code (`homeDial`). A longer
 * bare number is taken to carry its code already.
 */
export function whatsAppHref(
  phone: string,
  homeDial: string | undefined = shopDial()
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
