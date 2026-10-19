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
