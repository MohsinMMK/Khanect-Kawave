import type { ReactNode } from "react"
import { formatMoney, moneyEqual } from "@/lib/money"
import { DOCUMENT_ACCENTS, type DocumentAccent } from "./document-look"
import type { PaperItemRow } from "./paper-parts"

export type LookPaperParty = {
  label: string
  name: string
  lines: readonly { key: string; text: string; ltr?: boolean }[]
}

export type LookPaperTotal = {
  key: string
  label: string
  /** Exact money string. */
  value: string
  /** The Total row: bigger, after a rule. */
  strong?: boolean
  /** A discount row the Discount switch may hide while it is zero. */
  discount?: boolean
}

export type LookPaperModel = {
  /** "Invoice" or "Quote". */
  heading: string
  /** The document's own title, such as "Phones and setup". */
  subtitle?: string | null
  /** Accessible name of the whole paper. */
  label: string
  shopName: string
  logoSrc?: string
  meta: readonly { key: string; label: string; value: ReactNode }[]
  from: LookPaperParty
  billTo: LookPaperParty
  /** "QAR 4,899.00 due 9 Jan 2027" or "QAR 6,400.00, valid until 17 Dec 2026". */
  headline: string
  /** A printed status such as "Cancelled"; absent for ordinary documents. */
  status?: string | null
  reference: string
  rows: readonly PaperItemRow[]
  emptyText: string
  totals: readonly LookPaperTotal[]
  /**
   * Customer reference, notes and other frozen references: always printed,
   * before Terms, as the PDF's References section.
   */
  references?: readonly { key: string; label: string; text: string }[]
  terms?: string | null
  /** Further printed sections after Terms, such as the customer's notes. */
  extraSections?: readonly { key: string; label: string; text: string }[]
  paymentDetails?: string | null
  returnPolicy?: string | null
  /** Small print lines, such as "This offer does not reserve stock." */
  notes?: readonly string[]
  footerText?: string | null
  /** Quotes: "Accepted by" and "For <shop>, <name>". */
  signature?: { shopName: string; signerName?: string | null } | null
}

/** "QAR 4,899.00 due 9 Jan 2027". */
export function invoiceHeadline(total: string, dueLabel: string | null) {
  return dueLabel ? `${formatMoney(total)} due ${dueLabel}` : formatMoney(total)
}

/** "QAR 6,400.00, valid until 17 Dec 2026". */
export function quoteHeadline(total: string, validUntilLabel: string | null) {
  return validUntilLabel
    ? `${formatMoney(total)}, valid until ${validUntilLabel}`
    : formatMoney(total)
}

/**
 * The Terms section: the offered terms, then the payment days, as the PDF's
 * template v2 prints them (never the validity, which has its own row).
 */
export function termsText(
  terms: string | null | undefined,
  paymentTermsDays: number | null | undefined
): string | null {
  const parts = [
    terms?.trim() || null,
    paymentTermsDays !== null && paymentTermsDays !== undefined
      ? `Payment terms: ${paymentTermsDays} days.`
      : null,
  ].filter(Boolean)
  return parts.length ? parts.join("\n") : null
}

/** Totals: a zero discount row hides when the Discount switch is off. */
export function visibleTotals(
  totals: readonly LookPaperTotal[],
  showDiscount: boolean
): LookPaperTotal[] {
  return totals.filter(
    (row) =>
      !row.discount ||
      showDiscount ||
      // A real discount always prints, or the total would not add up.
      !moneyEqual(row.value, "0.00")
  )
}

/** The stylesheet's name for an allowed accent (`data-doc-accent`). */
export function accentName(accent: DocumentAccent): string {
  return (
    DOCUMENT_ACCENTS.find((item) => item.value === accent)?.label ?? "Ink"
  ).toLowerCase()
}

/** An amount without the currency code, as the item columns print it. */
export function plainAmount(value: string): string {
  return formatMoney(value).replace(/^(-?)[A-Z]{3} /, "$1")
}

/** First letter of the shop, for the mark when no logo is shown. */
export function monogram(name: string): string {
  return Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "·"
}
