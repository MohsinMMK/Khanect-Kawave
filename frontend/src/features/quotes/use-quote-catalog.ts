import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  fetchCatalogBaseUnits,
  fetchDevices,
  fetchParties,
  fetchServices,
  fetchVariantUnitProfiles,
  fetchVariants,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { StockItemCatalog } from "./quote-lines"

/**
 * Catalog, customer and available-device choices for planning a sale. Base
 * units load only while a draft is being edited (`editingDraft`).
 */
export function useQuoteCatalog({ editingDraft }: { editingDraft: boolean }) {
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const services = useQuery({ queryKey: keys.services, queryFn: fetchServices })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
    enabled: editingDraft,
  })
  const devices = useQuery({
    queryKey: keys.devices("available"),
    queryFn: () => fetchDevices({ status: "available" }),
  })

  const activeVariants = (variants.data ?? []).filter((item) => item.is_active)
  const activeServices = (services.data ?? []).filter((item) => item.is_active)
  const variantById = useMemo(
    () => new Map(activeVariants.map((item) => [item.id, item])),
    [activeVariants]
  )
  const variantNames = useMemo(
    () => new Map(activeVariants.map((item) => [item.id, item.name])),
    [activeVariants]
  )
  const customers = (parties.data ?? []).filter(
    (item) => item.is_customer && item.is_active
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
    services,
    unitProfiles,
    baseUnits,
    devices,
    activeVariants,
    activeServices,
    variantById,
    variantNames,
    customers,
    stockCatalog,
    refreshCatalogChoices,
  }
}

export type QuoteCatalog = ReturnType<typeof useQuoteCatalog>
