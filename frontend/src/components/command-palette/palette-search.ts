import type { Party, Product, Variant } from "@/lib/types"

export const RESULTS_PER_GROUP = 5

/**
 * Only a full identifier hits `/api/devices`: a short fragment never returns
 * an exact match, so the palette shows no device row for it.
 */
export function isFullIdentifier(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length >= 8 && /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(trimmed)
}

/**
 * A full 15-digit IMEI queries the IMEI index only; anything else shaped
 * like an identifier queries the serial index only, so short fragments never
 * fan out to both lookups.
 */
export function isImeiIdentifier(value: string): boolean {
  return /^\d{15}$/.test(value.trim())
}

function matches(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle)
}

export function filterParties(
  parties: Party[],
  query: string,
  limit = RESULTS_PER_GROUP
): Party[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return parties
    .filter(
      (party) =>
        matches(party.display_name, needle) ||
        (party.phone ? matches(party.phone, needle) : false) ||
        (party.email ? matches(party.email, needle) : false)
    )
    .slice(0, limit)
}

export function filterProducts(
  products: Product[],
  query: string,
  limit = RESULTS_PER_GROUP
): Product[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return products
    .filter(
      (product) =>
        matches(product.name, needle) || matches(product.brand, needle)
    )
    .slice(0, limit)
}

export function filterVariants(
  variants: Variant[],
  query: string,
  limit = RESULTS_PER_GROUP
): Variant[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return variants
    .filter(
      (variant) =>
        matches(variant.name, needle) ||
        matches(variant.sku, needle) ||
        (variant.barcode ? matches(variant.barcode, needle) : false)
    )
    .slice(0, limit)
}
