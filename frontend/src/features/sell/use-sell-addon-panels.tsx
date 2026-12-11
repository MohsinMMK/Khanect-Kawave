import type { AccessoryCartLine } from "./sale-lines"
import { useCallback, useEffect, useRef } from "react"
import type { PosQuickKey, SellVariant } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import {
  addonDraft,
  lineOptionsKey,
  optionsKey,
  productOptionGroups,
  withChangedOptions,
  type CartLineOption,
} from "./item-options"
import { SellAddonPanel } from "./sell-addon-panel"
import { planAccessoryRepeat } from "./sale-item-lookup"
import type { useAddonsPanel, AddonsOpen } from "./use-addons-panel"
import { quickKeyCardId, sizeLabel, type SellProduct } from "./sell-catalog"
import { SellSizePicker } from "./sell-item-card"
import type { UseQueryResult } from "@tanstack/react-query"
import type { Dispatch, RefObject, SetStateAction } from "react"
import type { useQuickKeys } from "./use-quick-keys"
import type { useSellBrowse } from "./use-sell-browse"
import type { useSellCards } from "./use-sell-cards"

/** The add-on panels under a card, a key or a cart line, and the stable
 * actions the cards and cart lines call. */
export function useSellAddonPanels({
  cards,
  addonsPanel,
  quickKeys,
  variants,
  itemTitles,
  lines,
  committedLines,
  setLines,
  setAddedItemMessage,
  cartBusy,
  checkoutPending,
}: {
  cards: ReturnType<typeof useSellCards>
  addonsPanel: ReturnType<typeof useAddonsPanel>
  quickKeys: ReturnType<typeof useQuickKeys>
  variants: Pick<UseQueryResult<SellVariant[]>, "data">
  itemTitles: ReturnType<typeof useSellBrowse>["itemTitles"]
  lines: CartLine[]
  committedLines: RefObject<CartLine[]>
  setLines: Dispatch<SetStateAction<CartLine[]>>
  setAddedItemMessage: (message: string) => void
  cartBusy: boolean
  checkoutPending: boolean
}) {
  const { itemsById, chooseSize, optionMenu } = cards
  const {
    addons,
    setAddons,
    addonsRef,
    markAddonsFocused,
    showAddons,
    changeAddonDraft,
  } = addonsPanel
  const {
    setQuickKeyError,
    tapQuickKey,
    pickCatalogItem,
    stepCatalogItem,
    stepQuickKey,
  } = quickKeys
  /**
   * A panel's Add: closes it, then adds (`add`, else its key) or answers its
   * waiting form. While the cart is changing it stays open and says so, so
   * the choices are not lost.
   */
  function confirmAddons(
    open: AddonsOpen,
    options: CartLineOption[],
    quantity: string,
    add?: () => void
  ) {
    if (cartBusy && (add || open.quickKey)) {
      const next = {
        ...open,
        message: "Wait for the cart to update, then add again.",
      }
      addonsRef.current = next
      setAddons(next)
      return
    }
    showAddons(null, true)
    if (add) add()
    else if (open.quickKey) tapQuickKey(open.quickKey, { options, quantity })
    else open.confirm(options, quantity)
  }
  /** The open card's panel, drawn by the grid under the card's row. */
  function cardAddonPanel(
    product: SellProduct,
    chosen: SellVariant,
    width: number
  ) {
    const open = addons
    if (open?.place !== "card" || open.cardId !== product.id) return null
    const title =
      product.sizes.length > 1
        ? `${chosen.product_name} ${sizeLabel(chosen)}`
        : chosen.product_name
    // The panel's padding, and its two columns from sm up.
    const room = width >= 640 ? width / 2 - 38 : width - 32
    return (
      <SellAddonPanel
        id={`sell-addons-${product.id}`}
        title={title}
        basePrice={chosen.base_selling_price}
        groups={open.groups}
        draft={open.draft}
        onDraftChange={changeAddonDraft}
        autoFocus={!open.focused}
        onFocused={markAddonsFocused}
        sizes={
          product.sizes.length > 1 ? (
            <SellSizePicker
              product={product}
              chosen={chosen}
              width={Math.floor(room)}
              onChoose={chooseSize}
            />
          ) : undefined
        }
        withQuantity
        message={open.message}
        onCancel={() => showAddons(null)}
        onConfirm={(options, quantity) =>
          confirmAddons(open, options, quantity, () =>
            pickCatalogItem(chosen, { options, quantity })
          )
        }
      />
    )
  }
  /** A card's Add-ons chevron: opens its panel under the row, or closes it. */
  function toggleCardAddons(productId: string) {
    const open = addonsRef.current
    if (open?.place === "card" && open.cardId === productId) {
      showAddons(null)
      return
    }
    const groups = productOptionGroups(optionMenu.data?.groups, productId)
    if (!groups.length) return
    setAddedItemMessage("")
    setQuickKeyError(null)
    showAddons({
      place: "card",
      productId,
      cardId: productId,
      title:
        variants.data?.find((item) => item.product_id === productId)
          ?.product_name ?? "",
      // The card's chosen size gives the price and the item.
      basePrice: null,
      groups,
      draft: addonDraft(),
      withQuantity: true,
      confirm: () => {},
      cancel: () => {},
    })
  }
  /** A key's Add-ons chevron: opens its panel under the key's row, or closes it. */
  function toggleKeyAddons(key: PosQuickKey) {
    const cardId = quickKeyCardId(key)
    const open = addonsRef.current
    if (open?.place === "card" && open.cardId === cardId) {
      showAddons(null)
      return
    }
    const item = key.kind === "variant" ? itemsById.get(key.id) : undefined
    if (!item) return
    const groups = productOptionGroups(optionMenu.data?.groups, item.product_id)
    if (!groups.length) return
    setAddedItemMessage("")
    setQuickKeyError(null)
    showAddons({
      place: "card",
      productId: item.product_id,
      cardId,
      title: itemTitles.get(key.id) ?? key.name,
      basePrice: key.price ?? item.base_selling_price,
      groups,
      draft: addonDraft(),
      withQuantity: true,
      quickKey: key,
      confirm: () => {},
      cancel: () => {},
    })
  }
  /** The open key's panel, drawn by the grid under the key's row. */
  function keyAddonPanel(key: PosQuickKey) {
    const open = addons
    const cardId = quickKeyCardId(key)
    if (open?.place !== "card" || open.cardId !== cardId) return null
    return (
      <SellAddonPanel
        id={`sell-addons-${cardId}`}
        title={open.title}
        basePrice={open.basePrice}
        groups={open.groups}
        draft={open.draft}
        onDraftChange={changeAddonDraft}
        autoFocus={!open.focused}
        onFocused={markAddonsFocused}
        withQuantity
        message={open.message}
        onCancel={() => showAddons(null)}
        onConfirm={(options, quantity) =>
          confirmAddons(open, options, quantity)
        }
      />
    )
  }
  /** A cart line's Add-ons chevron: opens its panel in the line, or closes it. */
  function toggleLineAddons(key: string) {
    const open = addonsRef.current
    if (open?.place === "line" && open.lineKey === key) {
      showAddons(null)
      return
    }
    const line = lines.find(
      (item): item is AccessoryCartLine =>
        item.key === key && item.kind === "accessory"
    )
    const productId = variants.data?.find(
      (item) => item.id === line?.variant_id
    )?.product_id
    const groups = productOptionGroups(optionMenu.data?.groups, productId)
    if (!line || !productId || !groups.length) return
    showAddons({
      place: "line",
      productId,
      lineKey: key,
      title: line.label,
      // The line's own price without its add-ons, so a changed price keeps
      // its change.
      basePrice: withChangedOptions(line, []).unit_price,
      groups,
      draft: addonDraft(line.options, groups),
      withQuantity: false,
      confirm: () => {},
      cancel: () => {},
    })
  }
  /**
   * Saves a line's new add-ons: its price follows them, and when another
   * line already has this item with the same add-ons the two become one.
   */
  function saveLineAddons(key: string, options: CartLineOption[]) {
    const line = committedLines.current.find(
      (item): item is AccessoryCartLine =>
        item.key === key && item.kind === "accessory"
    )
    const open = addonsRef.current
    if (!line || !open) {
      showAddons(null, true)
      return
    }
    const refuse = (message: string) => {
      const next = { ...open, message }
      addonsRef.current = next
      setAddons(next)
    }
    if (checkoutPending) {
      refuse("Wait for the cart to update, then save again.")
      return
    }
    const nextKey = optionsKey(options.map((option) => option.id))
    if (nextKey === lineOptionsKey(line)) {
      showAddons(null, true)
      return
    }
    const changed = withChangedOptions(line, options)
    const repeat = planAccessoryRepeat({
      lines: committedLines.current.filter((item) => item.key !== key),
      variantId: line.variant_id,
      packVersionId: line.pack_version_id,
      quantity: line.quantity,
      unitPrice: changed.unit_price,
      title: line.label,
      optionsKey: nextKey,
    })
    if (repeat.kind === "refused") {
      refuse(repeat.message)
      return
    }
    // Joining the other line would drop this line's own discount, note or
    // price check.
    if (
      repeat.kind === "merge" &&
      (line.discount_amount ||
        line.discount_percent ||
        line.note ||
        line.price_needs_confirmation ||
        line.attention)
    ) {
      refuse(
        `${line.label} is already in the cart with these add-ons. Change that line, or remove this line's discount or note first.`
      )
      return
    }
    if (repeat.kind === "merge") {
      // The keyboard goes back to the line the two became.
      addonsRef.current = { ...open, lineKey: repeat.line.key }
      showAddons(null, true)
      setLines((current) =>
        current
          .filter((item) => item.key !== key)
          .map((item) =>
            item.key === repeat.line.key && item.kind === "accessory"
              ? { ...item, quantity: repeat.quantity }
              : item
          )
      )
      return
    }
    showAddons(null, true)
    setLines((current) =>
      current.map((item) => (item.key === key ? changed : item))
    )
  }
  /** The open line's panel, drawn inside its cart line. */
  function lineAddonPanel() {
    const open = addons
    if (open?.place !== "line") return null
    const line = lines.find(
      (item): item is AccessoryCartLine =>
        item.key === open.lineKey && item.kind === "accessory"
    )
    if (!line) return null
    return (
      <SellAddonPanel
        id={`sell-line-addons-${line.key}`}
        title={line.label}
        // The line's price as it is now: its size may have changed since.
        basePrice={withChangedOptions(line, []).unit_price}
        groups={open.groups}
        draft={open.draft}
        onDraftChange={changeAddonDraft}
        autoFocus={!open.focused}
        onFocused={markAddonsFocused}
        confirmLabel="Save"
        fixedQuantity={line.quantity}
        message={open.message}
        onCancel={() => showAddons(null)}
        onConfirm={(options) => saveLineAddons(line.key, options)}
      />
    )
  }
  // Cards are memoized; stable callbacks keep a cart change from redrawing
  // every card.
  const catalogActions = useRef({
    pickCatalogItem,
    stepCatalogItem,
    stepQuickKey,
    toggleCardAddons,
    toggleKeyAddons,
    toggleLineAddons,
  })
  useEffect(() => {
    catalogActions.current = {
      pickCatalogItem,
      stepCatalogItem,
      stepQuickKey,
      toggleCardAddons,
      toggleKeyAddons,
      toggleLineAddons,
    }
  })
  // A card's Add adds the size alone; its add-ons come from its panel.
  const onPickCatalogItem = useCallback(
    (variant: SellVariant) =>
      catalogActions.current.pickCatalogItem(variant, { options: [] }),
    []
  )
  const onCardAddons = useCallback(
    (productId: string) => catalogActions.current.toggleCardAddons(productId),
    []
  )
  const onLineAddons = useCallback(
    (key: string) => catalogActions.current.toggleLineAddons(key),
    []
  )
  const onStepCatalogItem = useCallback(
    (variant: SellVariant, direction: 1 | -1) =>
      catalogActions.current.stepCatalogItem(variant, direction),
    []
  )
  // A key's Add adds its item alone, as a card's does.
  const onAddQuickKey = useCallback(
    (key: PosQuickKey) => catalogActions.current.stepQuickKey(key, 1),
    []
  )
  const onStepQuickKey = useCallback(
    (key: PosQuickKey, direction: 1 | -1) =>
      catalogActions.current.stepQuickKey(key, direction),
    []
  )
  const onKeyAddons = useCallback(
    (key: PosQuickKey) => catalogActions.current.toggleKeyAddons(key),
    []
  )

  return {
    confirmAddons,
    cardAddonPanel,
    keyAddonPanel,
    lineAddonPanel,
    onPickCatalogItem,
    onCardAddons,
    onLineAddons,
    onStepCatalogItem,
    onAddQuickKey,
    onStepQuickKey,
    onKeyAddons,
  }
}
