/**
 * Payment terms typed by staff, in days. One server rule (0081) for customer
 * and supplier terms and the invoice override: whole days from 0 to 3650.
 */

/** Largest payment terms, in days (server rule, 0081). */
export const MAX_PAYMENT_TERMS_DAYS = 3650

/**
 * Typed payment terms: whole days up to ten years, `null` for blank (the
 * default applies), `undefined` when it cannot be saved.
 */
export function parseTermsDays(value: string): number | null | undefined {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) return undefined
  const days = Number(trimmed)
  return days <= MAX_PAYMENT_TERMS_DAYS ? days : undefined
}
