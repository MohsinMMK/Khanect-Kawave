import { useMemo } from "react"
import type { SellVariant } from "@/lib/types"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import type { SellItemTab } from "./sale-entry"
import type { SellCatalogControl } from "./sell-page-slot"
import {
  ALL_SECTION,
  filterCatalog,
  KEYS_SECTION,
  NO_SECTION,
  sectionItems,
  SERVICES_SECTION,
} from "./sell-catalog"
import { useAddressField } from "./use-address-field"
import { useSellSections } from "./sell-section-order"
import type { UseQueryResult } from "@tanstack/react-query"

/** What the Sell page's section, search and filters leave to pick from. */
export function useSellBrowse({
  catalogView,
  changeCatalogView,
  pageBody,
  shownItemTab,
  variants,
  canEditCatalog,
}: {
  catalogView: SellCatalogControl["view"]
  changeCatalogView: SellCatalogControl["change"]
  pageBody: SellItemTab
  shownItemTab: SellItemTab
  variants: UseQueryResult<SellVariant[]>
  canEditCatalog: boolean
}) {
  // The section tabs share the sidebar's order and the person's hiding.
  const sellSections = useSellSections({
    openSection: catalogView.section,
    canEdit: canEditCatalog,
    orderFailed: "The new order was not saved.",
  })
  // The tab marked open, which may be the page's default.
  const sectionTab =
    catalogView.section ??
    (pageBody === "keys"
      ? KEYS_SECTION
      : pageBody === "catalog"
        ? ALL_SECTION
        : undefined)
  // Keys and Services are tabs of their own; any other section is browsed.
  const browsedView = useMemo(
    () =>
      catalogView.section === KEYS_SECTION ||
      catalogView.section === SERVICES_SECTION
        ? { ...catalogView, section: ALL_SECTION }
        : catalogView,
    [catalogView]
  )
  // The search-or-scan field shows over Keys and the cards; a search typed
  // over Keys shows the cards it finds in place of the keys.
  const pageFieldShown = shownItemTab === "keys" || shownItemTab === "catalog"
  const catalogShown =
    shownItemTab === "catalog" ||
    (shownItemTab === "keys" && Boolean(browsedView.q))
  // One field above the tabs both searches the cards and takes scans: it
  // types into the address's search while it has focus (owner decision,
  // 5 Dec 2026).
  const search = useAddressField(browsedView.q, (q) => changeCatalogView({ q }))
  const browsedSection = useMemo(
    () => sectionItems(variants.data ?? [], browsedView.section),
    [variants.data, browsedView.section]
  )
  // A section with nothing to sell yet (a new one) says so and, for catalog
  // editors, offers items to move into it.
  const emptySection =
    variants.data && browsedView.section && browsedSection.length === 0
      ? sellSections.sections.find(
          (section) =>
            section.id === browsedView.section && section.id !== NO_SECTION
        )
      : undefined
  const browsedItems = useMemo(
    () => filterCatalog(variants.data ?? [], browsedView),
    [variants.data, browsedView]
  )
  // A card is a product, its sizes together, so the count is of cards.
  const browsedProducts = useMemo(
    () => new Set(browsedItems.map((item) => item.product_id)).size,
    [browsedItems]
  )
  const itemTitles = useMemo<ReadonlyMap<string, string>>(
    () =>
      new Map(
        (variants.data ?? []).map((variant) => [
          variant.id,
          variantTitle(variant),
        ])
      ),
    [variants.data]
  )

  return {
    sellSections,
    sectionTab,
    browsedView,
    pageFieldShown,
    catalogShown,
    search,
    browsedSection,
    emptySection,
    browsedItems,
    browsedProducts,
    itemTitles,
  }
}
