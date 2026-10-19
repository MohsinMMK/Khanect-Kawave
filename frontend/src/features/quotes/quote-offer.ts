import { QATAR_ZONE, qatarWallToUtc } from "@/lib/qatar"
import type { ShopSettings } from "@/lib/types"
import { defaultQuoteValidUntil } from "./quote-issue-defaults"

/** What a quote offers the customer; it is fixed when the quote is sent. */
export type QuoteOffer = {
  /** Last Qatar day the quote is valid, as YYYY-MM-DD. */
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

/** The end of the offer's last Qatar day, or null when no valid day is set. */
export function offerExpiry(validUntil: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return null
  try {
    return new Date(qatarWallToUtc(`${validUntil}T23:59`))
  } catch {
    return null
  }
}

/** The offer's last day as printed, for example "26 Oct 2026". */
export function offerDayLabel(expiresAt: Date): string {
  return expiresAt.toLocaleDateString("en-GB", {
    timeZone: QATAR_ZONE,
    dateStyle: "medium",
  })
}

const OFFER_STORAGE_PREFIX = "quote-offer:"

/**
 * The offer fields changed in the editor for one saved draft. The draft
 * record has no place for them until the quote is sent, so they are kept for
 * this browser tab; storage may be unavailable, which only loses the edits.
 */
export function readOfferEdits(workId: string): Partial<QuoteOffer> {
  try {
    const stored = sessionStorage.getItem(`${OFFER_STORAGE_PREFIX}${workId}`)
    if (!stored) return {}
    const parsed: unknown = JSON.parse(stored)
    if (!parsed || typeof parsed !== "object") return {}
    const edits: Partial<QuoteOffer> = {}
    for (const field of ["validUntil", "terms", "reference"] as const) {
      const value = (parsed as Record<string, unknown>)[field]
      if (typeof value === "string") edits[field] = value
    }
    return edits
  } catch {
    return {}
  }
}

export function writeOfferEdits(
  workId: string,
  edits: Partial<QuoteOffer> | null
) {
  try {
    const key = `${OFFER_STORAGE_PREFIX}${workId}`
    if (edits && Object.keys(edits).length)
      sessionStorage.setItem(key, JSON.stringify(edits))
    else sessionStorage.removeItem(key)
  } catch {
    // Storage blocked: the edits stay on screen for this visit only.
  }
}
