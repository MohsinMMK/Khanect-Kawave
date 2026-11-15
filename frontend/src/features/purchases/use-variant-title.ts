import { useCallback, useMemo } from "react"
import { useQuery } from "@tanstack/react-query"

import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import { fetchProducts } from "@/lib/api"
import { STALE } from "@/lib/query-policy"
import { keys } from "@/lib/query-keys"
import type { Variant } from "@/lib/types"

/**
 * A catalog variant's name with its product (“USB-C cable · 1 metre”), the
 * same title Sell shows. Product names only enrich the title: while they
 * load, or when they cannot be read, the variant name stands alone.
 */
export function useVariantTitle(enabled = true) {
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled,
    staleTime: STALE.reference,
  })
  const productNames = useMemo<ReadonlyMap<string, string>>(
    () =>
      new Map(
        (products.data ?? []).map((product) => [product.id, product.name])
      ),
    [products.data]
  )
  return useCallback(
    (variant: Variant) => variantTitle(variant, productNames),
    [productNames]
  )
}

/** A picker option label: the item title, then its item code. */
export function variantOptionLabel(
  title: string,
  variant: Pick<Variant, "sku">
): string {
  return `${title} · ${variant.sku}`
}

/**
 * The item picker's choices on a draft lines table, by title and item code,
 * with a lookup of each choice's label for the column's value.
 */
export function variantPickerOptions(
  variants: readonly Variant[],
  itemTitle: (variant: Variant) => string
) {
  const options = variants.map((variant) => ({
    value: variant.id,
    label: variantOptionLabel(itemTitle(variant), variant),
  }))
  const labelById = new Map(
    options.map((option) => [option.value, option.label])
  )
  return { options, labelOf: (id: string) => labelById.get(id) ?? null }
}

/** A typed line quantity as a number, or null while blank or not a number. */
export function lineQuantityValue(text: string): number | null {
  const quantity = Number(text)
  return text.trim() && Number.isFinite(quantity) ? quantity : null
}
