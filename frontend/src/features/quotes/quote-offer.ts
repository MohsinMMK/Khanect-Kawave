import { shopWallToUtc } from "@/lib/shop-time"
import { shopTimeZone } from "@/lib/shop-location"
import type { ShopSettings } from "@/lib/types"
import { defaultQuoteValidUntil } from "./quote-issue-defaults"

/** What a quote offers the customer; it is fixed when the quote is sent. */
export type QuoteOffer = {
  /** Last shop day the quote is valid, as YYYY-MM-DD. */
  validUntil: string
  terms: string
  reference: string
}

/** The offer prefilled from Invoices & quotes settings. */
export function defaultQuoteOffer(
  settings: Pick<
    ShopSettings,
    "quote_validity_days" | "quote_default_terms"
  > | null = null,
  now: number = Date.now()
): QuoteOffer {
  return {
    validUntil: defaultQuoteValidUntil(
      settings?.quote_validity_days,
      now
    ).slice(0, 10),
    terms: settings?.quote_default_terms ?? "",
    reference: "",
  }
}

/** The end of the offer's last shop day, or null when no valid day is set. */
export function offerExpiry(validUntil: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return null
  try {
    return new Date(shopWallToUtc(`${validUntil}T23:59`))
  } catch {
    return null
  }
}

/**
 * A saved Valid until day that is still running, or null. A day that has
 * already ended (for example on a reopened quote) counts as unset, so the
 * editor offers the settings default instead of a past day.
 */
export function currentValidUntil(
  validUntil: string | null | undefined,
  now: number = Date.now()
): string | null {
  if (!validUntil) return null
  const expiry = offerExpiry(validUntil)
  return expiry && expiry.getTime() > now ? validUntil : null
}

/** The offer's last day as printed, for example "26 Oct 2026". */
export function offerDayLabel(expiresAt: Date): string {
  return expiresAt.toLocaleDateString("en-GB", {
    timeZone: shopTimeZone(),
    dateStyle: "medium",
  })
}
