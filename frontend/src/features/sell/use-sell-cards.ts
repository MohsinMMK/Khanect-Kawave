import { useSellView } from "@/lib/appearance-context"
import { useCallback, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { fetchOptionGroups } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { SellVariant } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import { addonsRequired, productOptionGroups } from "./item-options"
import { productCounts } from "./sell-catalog"
import type { UseQueryResult } from "@tanstack/react-query"

/** What the Sell page's cards show about the sale so far: how much of each item
 * it holds, the size each card has picked and the add-ons each item offers. */
export function useSellCards({
  variants,
  lines,
}: {
  variants: UseQueryResult<SellVariant[]>
  lines: CartLine[]
}) {
  // How much of each product the sale holds, for the cards' "n in sale",
  // and each item's plain line, which a card's stepper changes.
  const productOfItem = useMemo<ReadonlyMap<string, string>>(
    () =>
      new Map(
        (variants.data ?? []).map((variant) => [variant.id, variant.product_id])
      ),
    [variants.data]
  )
  const catalogCounts = useMemo(
    () => productCounts(lines, (id) => productOfItem.get(id)),
    [lines, productOfItem]
  )
  // A key is one exact item, so its card counts that item alone.
  const itemCounts = useMemo(() => productCounts(lines, (id) => id), [lines])
  const itemsById = useMemo<ReadonlyMap<string, SellVariant>>(
    () =>
      new Map((variants.data ?? []).map((variant) => [variant.id, variant])),
    [variants.data]
  )
  // Gallery or List, remembered on this device (owner decision, 4 Dec 2026).
  const [sellView, setSellView] = useSellView()
  // The size each product's card shows, once staff pick one.
  const [chosenSizes, setChosenSizes] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  )
  const chooseSize = useCallback((productId: string, variantId: string) => {
    setChosenSizes((current) => new Map(current).set(productId, variantId))
  }, [])
  // The made-to-order items' add-on groups, for the cards' Add-ons chevron.
  // Adding reads the menu fresh again, so a new required group is not missed.
  const optionMenu = useQuery({
    queryKey: keys.optionGroups,
    queryFn: fetchOptionGroups,
    staleTime: 30_000,
  })
  const cardAddons = useMemo(() => {
    const found = new Map<string, "optional" | "required">()
    for (const variant of variants.data ?? []) {
      if (variant.stock_mode !== "made_to_order") continue
      const groups = productOptionGroups(
        optionMenu.data?.groups,
        variant.product_id
      )
      if (groups.length)
        found.set(
          variant.product_id,
          addonsRequired(groups) ? "required" : "optional"
        )
    }
    return found
  }, [optionMenu.data, variants.data])
  // Each item's photo, for the cart lines' thumbnails, and the items whose
  // lines can change their add-ons.
  const variantImages = useMemo(() => {
    const found = new Map<string, string>()
    for (const variant of variants.data ?? [])
      if (variant.image_id) found.set(variant.id, variant.image_id)
    return found
  }, [variants.data])
  const addonItems = useMemo(
    () =>
      new Set(
        (variants.data ?? [])
          .filter((variant) => cardAddons.has(variant.product_id))
          .map((variant) => variant.id)
      ),
    [variants.data, cardAddons]
  )

  return {
    catalogCounts,
    itemCounts,
    itemsById,
    sellView,
    setSellView,
    chosenSizes,
    chooseSize,
    optionMenu,
    cardAddons,
    variantImages,
    addonItems,
  }
}
