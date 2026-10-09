import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  fetchCatalogBaseUnits,
  fetchParties,
  fetchVariantUnitProfiles,
  fetchVariants,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { StockItemCatalog } from "./quote-lines"

/**
 * Customer, catalog-item, base-unit and pack choices the quote editor needs
 * to check and price draft lines. Items are found through the shared item
 * search, so services and available devices are not listed here.
 */
export function useQuoteCatalog() {
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
  })

  const variantById = useMemo(
    () =>
      new Map(
        (variants.data ?? [])
          .filter((item) => item.is_active)
          .map((item) => [item.id, item])
      ),
    [variants.data]
  )
  const stockCatalog: StockItemCatalog = {
    variantById,
    baseUnits: { isSuccess: baseUnits.isSuccess, data: baseUnits.data },
  }

  function refreshCatalogChoices() {
    void Promise.all([
      variants.refetch(),
      baseUnits.refetch(),
      unitProfiles.refetch(),
    ])
  }

  return {
    parties,
    variants,
    unitProfiles,
    baseUnits,
    variantById,
    stockCatalog,
    refreshCatalogChoices,
  }
}
