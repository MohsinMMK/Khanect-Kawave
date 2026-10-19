import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  fetchParties,
  fetchProducts,
  fetchVariantUnitProfiles,
  fetchVariants,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { quotableVariantsById, type StockItemCatalog } from "./quote-lines"

/**
 * Customer, catalog-item and pack choices the quote editor needs
 * to check and price draft lines. Items are found through the shared item
 * search, so services and available devices are not listed here.
 */
export function useQuoteCatalog() {
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  // Products tell whether an item's product is still active.
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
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
  // Lines are checked against what the server accepts on a quote, so the
  // editor does not save a line that sending would later refuse.
  const quotableById = useMemo(
    () => quotableVariantsById(variants.data ?? [], products.data ?? []),
    [variants.data, products.data]
  )
  const stockCatalog: StockItemCatalog = {
    variantById: quotableById,
    loaded: variants.isSuccess && products.isSuccess,
  }

  function refreshCatalogChoices() {
    void Promise.all([
      variants.refetch(),
      products.refetch(),
      unitProfiles.refetch(),
    ])
  }

  return {
    parties,
    variants,
    products,
    unitProfiles,
    variantById,
    stockCatalog,
    refreshCatalogChoices,
  }
}
