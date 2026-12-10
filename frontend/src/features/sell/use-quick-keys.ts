import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useQueryClient } from "@tanstack/react-query"
import { fetchOptionGroups, resolvePrice } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { addMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { PosQuickKey, SellService, SellVariant } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import {
  addonDraft,
  addonsComplete,
  chosenOptions,
  optionsKey,
  optionsTotal,
  productOptionGroups,
  withOptionsPrice,
  type CartLineOption,
} from "./item-options"
import {
  accessoryLineAtPrice,
  itemLeftSell,
  itemSoldOut,
  planAccessoryRepeat,
  CART_CHANGED_DURING_ADD_MESSAGE,
  repeatedServiceMessage,
  serviceLineAtPrice,
} from "./sale-item-lookup"
import { type ScaleLabelUnit } from "./scale-label-scan"
import type { useAccessoryDraft } from "./use-accessory-draft"
import type { useServiceDraft } from "./use-service-draft"
import type { useAddonsPanel } from "./use-addons-panel"
import {
  ADDED_ITEM_MESSAGE,
  type QuickKeyPreset,
  type SaleEntry,
} from "./sale-entry"
import type { UseQueryResult } from "@tanstack/react-query"
import type { Dispatch, RefObject, SetStateAction } from "react"
import type { useSellBrowse } from "./use-sell-browse"

/** Adds from a quick key or a card, one tap after another. */
export function useQuickKeys({
  accessoryDraft,
  serviceDraft,
  variants,
  services,
  itemTitles,
  committedLines,
  setLines,
  customerChangeSequence,
  partyId,
  setEntry,
  setAddedItemMessage,
  cartBusy,
  removeLine,
  scannedItemUnit,
  showAddons,
}: {
  accessoryDraft: ReturnType<typeof useAccessoryDraft>
  serviceDraft: ReturnType<typeof useServiceDraft>
  variants: Pick<UseQueryResult<SellVariant[]>, "data">
  services: Pick<UseQueryResult<SellService[]>, "data">
  itemTitles: ReturnType<typeof useSellBrowse>["itemTitles"]
  committedLines: RefObject<CartLine[]>
  setLines: Dispatch<SetStateAction<CartLine[]>>
  customerChangeSequence: RefObject<number>
  partyId: string
  setEntry: (entry: SaleEntry | null) => void
  setAddedItemMessage: (message: string) => void
  cartBusy: boolean
  removeLine: (key: string) => void
  scannedItemUnit: (variantId: string) => Promise<ScaleLabelUnit | null>
  showAddons: ReturnType<typeof useAddonsPanel>["showAddons"]
}) {
  const { selectAccessory } = accessoryDraft
  const { selectService } = serviceDraft
  const queryClient = useQueryClient()
  // Quick key taps run one after another, each against the cart the one
  // before left, so fast taps on one key add up instead of racing.
  const quickKeyQueue = useRef<Promise<void>>(Promise.resolve())
  const [quickKeysBusy, setQuickKeysBusy] = useState(0)
  const [quickKeyError, setQuickKeyError] = useState<string | null>(null)

  /** A sold-out key shows Sold out (owner decision D5) and does not add. */
  function quickKeySoldOut(key: PosQuickKey) {
    return (
      key.kind === "variant" &&
      (Boolean(key.sold_out) || itemSoldOut(variants.data, key.id))
    )
  }

  function quickKeyAvailable(key: PosQuickKey) {
    if (!key.available || quickKeySoldOut(key)) return false
    if (key.kind === "variant") return !itemLeftSell(variants.data, key.id)
    return (
      services.data === undefined ||
      services.data.some(
        (service) => service.id === key.id && service.is_active
      )
    )
  }

  function tapQuickKey(key: PosQuickKey, preset?: QuickKeyPreset) {
    setAddedItemMessage("")
    setQuickKeyError(null)
    if (cartBusy) {
      setQuickKeyError("Wait for the cart to update, then tap again.")
      return
    }
    // A card's + or an add-on panel can still reach an item marked sold out
    // after it was added; it does not add (owner decision D5).
    if (quickKeySoldOut(key)) {
      setQuickKeyError(`${key.name} is sold out.`)
      return
    }
    const customerId = partyId
    const sequence = customerChangeSequence.current
    setQuickKeysBusy((count) => count + 1)
    quickKeyQueue.current = quickKeyQueue.current
      .then(() => addQuickKey(key, customerId, sequence, preset))
      .finally(() => setQuickKeysBusy((count) => count - 1))
  }

  /**
   * A card on the Sell page: an item counted by quantity adds like its quick
   * key would; a device item lists its units in stock to pick one.
   */
  function pickCatalogItem(variant: SellVariant, preset?: QuickKeyPreset) {
    if (variant.tracking_mode !== "quantity") {
      setEntry({
        kind: "device",
        unitsOf: {
          id: variant.id,
          title: itemTitles.get(variant.id) ?? variant.product_name,
        },
      })
      setAddedItemMessage("")
      setQuickKeyError(null)
      return
    }
    tapQuickKey(
      {
        kind: "variant",
        id: variant.id,
        name: itemTitles.get(variant.id) ?? variant.product_name,
        available: variant.is_active,
        price: variant.base_selling_price,
        image_id: variant.image_id,
        sold_out: variant.sold_out,
      },
      preset
    )
  }

  /**
   * A card's stepper: up adds one more to the item's plain line, down takes
   * one off it, and at one removes it. Steps queue behind any add still on
   * its way, so fast taps add up.
   */
  function stepCatalogItem(variant: SellVariant, direction: 1 | -1) {
    if (direction === 1) {
      pickCatalogItem(variant, { options: [] })
      return
    }
    takeOneOff(variant.id)
  }
  /** A key's Add and stepper, as a card's: one more or one fewer. */
  function stepQuickKey(key: PosQuickKey, direction: 1 | -1) {
    if (direction === 1) tapQuickKey(key, { options: [] })
    else if (key.kind === "variant") takeOneOff(key.id)
  }
  /** Takes one off the item's plain line, removing it at one. */
  function takeOneOff(variantId: string) {
    setAddedItemMessage("")
    setQuickKeyError(null)
    if (cartBusy) {
      setQuickKeyError("Wait for the cart to update, then tap again.")
      return
    }
    quickKeyQueue.current = quickKeyQueue.current.then(() => {
      const line = committedLines.current.find(
        (item): item is Extract<CartLine, { kind: "accessory" }> =>
          item.kind === "accessory" &&
          item.variant_id === variantId &&
          !item.pack_version_id &&
          !item.options?.length
      )
      if (!line) return
      // A fixed discount could end up above the line; the cart checks it.
      if (line.discount_amount) {
        setQuickKeyError(
          `${line.label} has a discount. Change its quantity in the cart.`
        )
        return
      }
      const quantity = Number(line.quantity)
      if (Number.isInteger(quantity) && quantity > 1)
        flushSync(() =>
          setLines((current) =>
            current.map((item) =>
              item.key === line.key
                ? { ...item, quantity: String(quantity - 1) }
                : item
            )
          )
        )
      else flushSync(() => removeLine(line.key))
    })
  }
  /** Opens a key's item in its own form to enter its amount or price. */
  function openQuickKeyInForm(key: PosQuickKey) {
    if (key.kind === "variant") {
      setEntry({ kind: "accessory" })
      selectAccessory(key.id, true)
    } else {
      setEntry({ kind: "service" })
      selectService(key.id)
    }
  }

  /**
   * Adds one of the key's item at its saved price for the customer: a
   * repeat joins the item's line, a service already in the cart is refused.
   * A weighed item or one with no saved price opens its form instead.
   */
  async function addQuickKey(
    key: PosQuickKey,
    customerId: string,
    sequence: number,
    preset?: QuickKeyPreset
  ): Promise<void> {
    const customerChanged = () => customerChangeSequence.current !== sequence
    try {
      const precision =
        key.kind === "variant"
          ? ((await scannedItemUnit(key.id))?.precision ?? null)
          : null
      if (precision === "measured") {
        if (customerChanged()) setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
        else openQuickKeyInForm(key)
        return
      }
      const resolved = await resolvePrice(
        key.kind,
        key.id,
        customerId || undefined
      )
      if (customerChanged()) {
        setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
        return
      }
      if (!resolved.price) {
        openQuickKeyInForm(key)
        return
      }
      const priced = { resolved, unitPrice: resolved.price, overridden: false }
      const cart = committedLines.current
      if (key.kind === "service") {
        if (
          cart.some(
            (line) => line.kind === "service" && line.service_id === key.id
          )
        ) {
          setQuickKeyError(repeatedServiceMessage(key.name))
          return
        }
        const line = serviceLineAtPrice({
          serviceId: key.id,
          priced,
          serviceName:
            services.data?.find((service) => service.id === key.id)?.name ??
            key.name,
        })
        flushSync(() => setLines((current) => [...current, line]))
      } else {
        const title = itemTitles.get(key.id) ?? key.name
        const quantity = preset?.quantity ?? "1"
        let options: CartLineOption[] | undefined = preset?.options.length
          ? preset.options
          : undefined
        const variant = variants.data?.find((item) => item.id === key.id)
        if (variant?.stock_mode === "made_to_order") {
          // The menu is read fresh enough that a new required group, or a
          // choice taken off it, is never skipped.
          const menu = await queryClient.fetchQuery({
            queryKey: keys.optionGroups,
            queryFn: fetchOptionGroups,
            staleTime: 30_000,
          })
          const groups = productOptionGroups(menu.groups, variant.product_id)
          if (groups.length) {
            const draft = addonDraft(preset?.options, groups)
            const current = chosenOptions(groups, draft.selected)
            // A card's or key's choices ask only when they no longer fit
            // the menu (a required group added since it was drawn).
            if (
              !preset ||
              current.length !== preset.options.length ||
              !addonsComplete(groups, draft.selected)
            ) {
              if (customerChanged()) {
                setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
                return
              }
              showAddons({
                place: "page",
                productId: variant.product_id,
                title,
                basePrice: resolved.price,
                groups,
                draft: { ...draft, quantity: Number(quantity) || 1 },
                withQuantity: true,
                quickKey: key,
                confirm: () => {},
                cancel: () => {},
              })
              return
            }
            // The menu's own names and prices, in its order.
            options = current.length ? current : undefined
          }
        }
        if (customerChanged()) {
          setQuickKeyError(CART_CHANGED_DURING_ADD_MESSAGE)
          return
        }
        const repeat = planAccessoryRepeat({
          lines: committedLines.current,
          variantId: key.id,
          packVersionId: undefined,
          quantity,
          unitPrice: options
            ? addMoney(resolved.price, optionsTotal(options))
            : resolved.price,
          title,
          optionsKey: options
            ? optionsKey(options.map((option) => option.id))
            : "",
        })
        if (repeat.kind === "refused") {
          setQuickKeyError(repeat.message)
          return
        }
        if (repeat.kind === "merge") {
          flushSync(() =>
            setLines((current) =>
              current.map((item) =>
                item === repeat.line
                  ? { ...item, quantity: repeat.quantity }
                  : item
              )
            )
          )
        } else {
          const line = accessoryLineAtPrice({
            variantId: key.id,
            quantity,
            priced,
            variant,
            title,
            stockPrecisionClass: precision,
          })
          const pricedLine = options ? withOptionsPrice(line, options) : line
          flushSync(() => setLines((current) => [...current, pricedLine]))
        }
      }
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
    } catch (error) {
      setQuickKeyError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not add this key. Try again."
      )
    }
  }

  return {
    quickKeysBusy,
    quickKeyError,
    setQuickKeyError,
    quickKeySoldOut,
    quickKeyAvailable,
    tapQuickKey,
    pickCatalogItem,
    stepCatalogItem,
    stepQuickKey,
  }
}
