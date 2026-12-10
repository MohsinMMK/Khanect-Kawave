import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { fetchPosQuickKeys, fetchSellVariants } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { useShopCapabilities } from "@/lib/settings-query"
import { STALE } from "@/lib/query-policy"
import type { SellVariant } from "@/lib/types"
import { useSellCatalogView } from "./sell-page-slot"
import { KEYS_SECTION, SERVICES_SECTION } from "./sell-catalog"
import type { SaleEntry, SellItemTab } from "./sale-entry"

/** The till's items and quick keys, and which of the Sell page's bodies shows:
 * the keys, the cards, or a form for entering an item by hand. */
export function useSellItemTab({
  capabilities,
  entry,
  setEntry,
}: {
  capabilities: ReturnType<typeof useShopCapabilities>
  entry: SaleEntry | null
  setEntry: (entry: SaleEntry | null) => void
}) {
  // The shop's quick keys. Sell works without them: a failed read only
  // leaves the Keys tab out.
  const quickKeys = useQuery({
    queryKey: keys.posQuickKeys,
    queryFn: fetchPosQuickKeys,
    staleTime: STALE.reference,
  })
  // With Services switched off (Settings, Features) the Service tab is gone
  // and so are service keys; a resumed sale keeps the service lines it has.
  const servicesOn = capabilities.immediate_services
  const quickKeyPages = useMemo(
    () =>
      (quickKeys.data?.pages ?? [])
        .map((page) =>
          servicesOn
            ? page
            : {
                ...page,
                keys: page.keys.filter((key) => key.kind !== "service"),
              }
        )
        .filter((page) => page.keys.length),
    [quickKeys.data, servicesOn]
  )
  const hasQuickKeys = quickKeyPages.length > 0
  // The till's items carry their product name, brand, type and specs, so
  // Sell reads no catalog or product list.
  const variants = useQuery<SellVariant[]>({
    queryKey: keys.sellVariants,
    queryFn: fetchSellVariants,
  })
  // The Sell page's section (Home's sidebar, the filter row) picks what the
  // page shows; a new section closes the open form and leaves the cart.
  const { view: catalogView, change: changeCatalogView } = useSellCatalogView()
  const [seenSection, setSeenSection] = useState(catalogView.section)
  if (seenSection !== catalogView.section) {
    setSeenSection(catalogView.section)
    setEntry(null)
  }
  const sectionBody =
    catalogView.section === KEYS_SECTION
      ? "keys"
      : catalogView.section === SERVICES_SECTION
        ? "service"
        : catalogView.section
          ? "catalog"
          : null
  // Without a section the till opens on Keys when the shop has quick keys,
  // else on its cards (loading ones too, so focus does not jump when they
  // arrive); a shop with no items, or whose items failed, opens on the
  // device form.
  const pageBody: SellItemTab =
    sectionBody ??
    (hasQuickKeys
      ? "keys"
      : variants.isPending || (variants.data?.length ?? 0) > 0
        ? "catalog"
        : "device")
  // A device item's card lists only its units in the device form.
  const deviceUnitsOf =
    entry?.kind === "device" ? (entry.unitsOf ?? null) : null
  const chosenItemTab = entry?.kind ?? pageBody
  // With device tracking off the device form is gone and without quick keys
  // the keys are; either falls back to the item form.
  const shownItemTab: SellItemTab =
    chosenItemTab === "keys" && !hasQuickKeys
      ? capabilities.device_identity
        ? "device"
        : "accessory"
      : (chosenItemTab === "device" && !capabilities.device_identity) ||
          (chosenItemTab === "service" && !servicesOn)
        ? "accessory"
        : chosenItemTab

  return {
    servicesOn,
    quickKeyPages,
    hasQuickKeys,
    variants,
    catalogView,
    changeCatalogView,
    pageBody,
    deviceUnitsOf,
    shownItemTab,
  }
}
