import { useEffect, useState, type KeyboardEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { fetchOptionGroups } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { addMoney, multiplyMoneyByQuantity } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { SellService, SellVariant } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import {
  addonDraft,
  optionsKey,
  optionsTotal,
  productOptionGroups,
  withOptionsPrice,
  type CartLineOption,
} from "./item-options"
import {
  ARCHIVED_PRODUCT_ITEM_MESSAGE,
  cartDeviceIds,
  resolveLinePrice,
  deviceCartLine,
  editAccessoryLine,
  itemLeftSell,
  itemSoldOut,
  SOLD_OUT_ITEM_MESSAGE,
  EMPTY_BARCODE_MESSAGE,
  EMPTY_IDENTIFIER_MESSAGE,
  lookupSellableDevice,
  lookupVariantByBarcode,
  planAccessoryRepeat,
  CART_CHANGED_DURING_ADD_MESSAGE,
  prepareAccessoryLine,
  repeatedServiceMessage,
  prepareServiceLine,
  validateAccessoryDraft,
  validateServiceDraft,
} from "./sale-item-lookup"
import {
  quantityWithPriceLabel,
  readScaleLabelScan,
  type ScaleLabelUnit,
} from "./scale-label-scan"
import { useAccessoryDraft, type ScaleLabelDraft } from "./use-accessory-draft"
import type { useServiceDraft } from "./use-service-draft"
import type { useAddonsPanel } from "./use-addons-panel"
import { transactionUnitPriceSource } from "./sale-lines"
import { PAGE_SCAN_ID } from "./sell-scan-fields"
import { ADDED_ITEM_MESSAGE, type SaleEntry } from "./sale-entry"
import type { UseQueryResult } from "@tanstack/react-query"
import type { Dispatch, RefObject, SetStateAction } from "react"
import type { useSaleChoices } from "./use-sale-choices"
import type { useScanDraft } from "./use-scan-draft"
import type { useSellBrowse } from "./use-sell-browse"

/** Adds what the seller scans or enters by hand: devices, counted items and
 * services. */
export function useSaleItemEntry({
  scanDraft,
  accessoryDraft,
  serviceDraft,
  choices,
  itemEntryRef,
  variants,
  services,
  itemTitles,
  lines,
  setLines,
  committedLines,
  customerChangeSequence,
  cartEditPending,
  partyId,
  canOverridePrice,
  scaleLabelDraft,
  scannedItemLeftSell,
  scannedItemUnit,
  setEntry,
  setAddedItemMessage,
  setLookupError,
  showAddons,
}: {
  scanDraft: ReturnType<typeof useScanDraft>
  accessoryDraft: ReturnType<typeof useAccessoryDraft>
  serviceDraft: ReturnType<typeof useServiceDraft>
  choices: ReturnType<typeof useSaleChoices>
  itemEntryRef: RefObject<HTMLFieldSetElement | null>
  variants: Pick<UseQueryResult<SellVariant[]>, "data">
  services: Pick<UseQueryResult<SellService[]>, "data">
  itemTitles: ReturnType<typeof useSellBrowse>["itemTitles"]
  lines: CartLine[]
  setLines: Dispatch<SetStateAction<CartLine[]>>
  committedLines: RefObject<CartLine[]>
  customerChangeSequence: RefObject<number>
  cartEditPending: boolean
  partyId: string
  canOverridePrice: boolean
  scaleLabelDraft: RefObject<ScaleLabelDraft | null>
  scannedItemLeftSell: (variantId: string) => Promise<boolean>
  scannedItemUnit: (variantId: string) => Promise<ScaleLabelUnit | null>
  setEntry: (entry: SaleEntry | null) => void
  setAddedItemMessage: (message: string) => void
  setLookupError: (error: string | null) => void
  showAddons: ReturnType<typeof useAddonsPanel>["showAddons"]
}) {
  const {
    lookup,
    setLookup,
    price,
    setPrice,
    setDeviceAddPending,
    deviceAddInFlight,
    barcodeScan,
    setBarcodeScan,
    setBarcodeScanError,
    setBarcodeScanPending,
    barcodeScanInFlight,
  } = scanDraft
  const {
    accessoryId,
    accessoryPackId,
    setAccessoryConversion,
    accessoryQty,
    setAccessoryQty,
    accessoryPrice,
    accessoryPricingError,
    setAccessoryPricingError,
    setAccessoryQuantityError,
    setAccessoryPriceError,
    accessoryPricingPending,
    setAccessoryAddPending,
    accessoryAddInFlight,
    accessoryPriceSource,
    setAccessoryPriceSource,
    clearAccessoryDraft,
    selectAccessory,
  } = accessoryDraft
  const {
    serviceId,
    servicePrice,
    servicePricingError,
    setServicePricingError,
    setServicePriceError,
    servicePricingPending,
    setServiceAddPending,
    serviceAddInFlight,
    servicePriceSource,
    setServicePriceSource,
    clearServiceDraft,
  } = serviceDraft
  const { selectedAccessoryProfile, selectedAccessoryPack } = choices
  const queryClient = useQueryClient()
  // Set together with an add's pending flag, so it runs after the commit that
  // re-enables the entry field it focuses (see retainItemEntryFocus).
  const [itemEntryFocusRequest, setItemEntryFocusRequest] = useState<{
    restore: () => void
  } | null>(null)
  // A disabled Add control can drop focus to body. Restore entry only if the
  // cashier has not moved focus to another control or auxiliary dialog.
  function retainItemEntryFocus(targetId: string) {
    const origin = document.activeElement
    const entry = itemEntryRef.current
    let moved = !origin || !itemEntryRef.current?.contains(origin)
    const trackFocus = (event: FocusEvent) => {
      if (event.target !== origin && event.target !== document.body)
        moved = true
    }
    document.addEventListener("focusin", trackFocus)
    return () => {
      document.removeEventListener("focusin", trackFocus)
      // The target stays disabled until the cleared pending flag commits, so
      // the frame is requested from an effect after that commit, not here.
      setItemEntryFocusRequest({
        restore: () => {
          if (
            !entry?.isConnected ||
            moved ||
            (document.activeElement !== origin &&
              document.activeElement !== document.body)
          )
            return
          const target = document.getElementById(targetId)
          if (target && !target.matches(":disabled"))
            target.focus({ preventScroll: true })
        },
      })
    }
  }

  useEffect(() => {
    if (!itemEntryFocusRequest) return
    const frame = window.requestAnimationFrame(itemEntryFocusRequest.restore)
    return () => window.cancelAnimationFrame(frame)
  }, [itemEntryFocusRequest])

  /**
   * Moves focus into the form a page scan opened, since the scan field left
   * with the cards; focus the seller put somewhere else meanwhile stays.
   */
  function focusOpenedEntry(fieldId: string) {
    setItemEntryFocusRequest({
      restore: () => {
        if (document.activeElement && document.activeElement !== document.body)
          return
        document.getElementById(fieldId)?.focus()
      },
    })
  }

  function addOnEnter(
    event: KeyboardEvent<HTMLInputElement>,
    add: () => Promise<void>
  ) {
    if (
      event.key !== "Enter" ||
      event.repeat ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    event.preventDefault()
    void add()
  }

  /** Looks up a scanned barcode and opens its item's form; true when found. */
  async function scanBarcode(code: string = barcodeScan): Promise<boolean> {
    if (barcodeScanInFlight.current) return false
    const barcode = code.trim()
    if (!barcode) {
      setBarcodeScanError(EMPTY_BARCODE_MESSAGE)
      return false
    }

    barcodeScanInFlight.current = true
    setBarcodeScanPending(true)
    setBarcodeScanError(null)
    try {
      const result = await lookupVariantByBarcode(barcode)
      let variantId: string
      let scaleLabel: { quantity: string; price: string | null } | null = null
      if (result.status === "found") {
        variantId = result.value.id
      } else {
        // Only a barcode no item has is read as a scale label.
        const scale =
          result.reason === "not_found"
            ? await readScaleLabelScan({
                barcode,
                customerId: partyId,
                unitOf: scannedItemUnit,
              })
            : null
        if (scale?.status !== "found") {
          setBarcodeScanError(scale?.message ?? result.message)
          return false
        }
        variantId = scale.variant.id
        scaleLabel = { quantity: scale.quantity, price: scale.price }
      }
      if (await scannedItemLeftSell(variantId)) {
        setBarcodeScanError(ARCHIVED_PRODUCT_ITEM_MESSAGE)
        return false
      }
      if (itemSoldOut(variants.data, variantId)) {
        setBarcodeScanError(SOLD_OUT_ITEM_MESSAGE)
        return false
      }
      setEntry({ kind: "accessory" })
      selectAccessory(variantId)
      if (scaleLabel) {
        setAccessoryQty(scaleLabel.quantity)
        scaleLabelDraft.current = { variantId, ...scaleLabel }
      }
      setBarcodeScan("")
      return true
    } finally {
      barcodeScanInFlight.current = false
      setBarcodeScanPending(false)
    }
  }

  /**
   * Adds the device whose IMEI or serial was typed in the device form, or,
   * given `scanned`, one scanned on the page at its saved price. Says how
   * it went, so a page scan no device has can try a barcode next.
   */
  async function addDevice(
    scanned?: string
  ): Promise<"added" | "not_found" | "refused"> {
    if (deviceAddInFlight.current) return "refused"
    const fromPage = scanned !== undefined
    setLookupError(null)
    setAddedItemMessage("")
    const code = (scanned ?? lookup).trim()
    if (!code) {
      setLookupError(EMPTY_IDENTIFIER_MESSAGE)
      return "refused"
    }
    deviceAddInFlight.current = true
    const restoreFocus = retainItemEntryFocus(
      fromPage ? PAGE_SCAN_ID : "imei-lookup"
    )
    setDeviceAddPending(true)
    try {
      const found = await lookupSellableDevice(code, cartDeviceIds(lines))
      if (found.status === "rejected") {
        setLookupError(found.message)
        return found.reason === "not_found" ? "not_found" : "refused"
      }
      const device = found.value
      if (await scannedItemLeftSell(device.variant_id)) {
        setLookupError(ARCHIVED_PRODUCT_ITEM_MESSAGE)
        return "refused"
      }
      const priced = await resolveLinePrice({
        kind: "variant",
        id: device.variant_id,
        enteredPrice: fromPage ? "" : price,
        customerId: partyId,
        canOverridePrice,
      })
      setLines((current) => [
        ...current,
        deviceCartLine(
          device,
          priced,
          itemTitles.get(device.variant_id) ??
            variants.data?.find((variant) => variant.id === device.variant_id)
              ?.name
        ),
      ])
      if (!fromPage) {
        setLookup("")
        setPrice("")
      }
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
      return "added"
    } catch (error) {
      // resolveLinePrice throws plain Errors with staff-facing text (no saved
      // price, price change not allowed); API errors carry theirs too.
      setLookupError(error instanceof Error ? error.message : "Lookup failed")
      return "refused"
    } finally {
      deviceAddInFlight.current = false
      setDeviceAddPending(false)
      restoreFocus()
    }
  }

  /**
   * The options for a made-to-order item with linked groups (owner decision
   * D3): undefined when it has none, null when staff cancel. The menu is read
   * fresh enough that a new required group is never skipped.
   */
  async function pickItemOptions(
    variantId: string,
    title: string,
    basePrice: string | null
  ): Promise<CartLineOption[] | null | undefined> {
    const variant = variants.data?.find((item) => item.id === variantId)
    if (variant?.stock_mode !== "made_to_order") return undefined
    const menu = await queryClient.fetchQuery({
      queryKey: keys.optionGroups,
      queryFn: fetchOptionGroups,
      staleTime: 30_000,
    })
    const groups = productOptionGroups(menu.groups, variant.product_id)
    if (groups.length === 0) return undefined
    return new Promise((resolve) => {
      showAddons({
        place: "page",
        productId: variant.product_id,
        title,
        basePrice,
        groups,
        draft: addonDraft(),
        // The form has its own quantity.
        withQuantity: false,
        confirm: (options) => resolve(options),
        cancel: () => resolve(null),
      })
    })
  }

  async function addAccessory() {
    if (
      accessoryAddInFlight.current ||
      // A cart line save in flight could change the line this add joins.
      cartEditPending ||
      accessoryPricingPending ||
      accessoryPricingError ||
      !accessoryPriceSource
    ) {
      return
    }
    setAddedItemMessage("")
    const checked = validateAccessoryDraft({
      variantId: accessoryId,
      quantity: accessoryQty,
      enteredPrice: accessoryPrice,
    })
    if (!checked.ok) {
      if (checked.field === "quantity") {
        setAccessoryQuantityError(checked.message)
      } else {
        setAccessoryPriceError(checked.message)
      }
      return
    }
    // The product may have been archived after the accessory was chosen.
    if (itemLeftSell(variants.data, accessoryId)) {
      setAccessoryPriceError(ARCHIVED_PRODUCT_ITEM_MESSAGE)
      return
    }
    if (itemSoldOut(variants.data, accessoryId)) {
      setAccessoryPriceError(SOLD_OUT_ITEM_MESSAGE)
      return
    }
    const selectedPack = accessoryPackId || undefined
    const selectedVariant = variants.data?.find(
      (item) => item.id === accessoryId
    )
    const accessoryTitle = selectedVariant
      ? (itemTitles.get(selectedVariant.id) ?? selectedVariant.name)
      : "This accessory"
    let options: CartLineOption[] | undefined
    if (!selectedPack) {
      accessoryAddInFlight.current = true
      const sequence = customerChangeSequence.current
      try {
        const picked = await pickItemOptions(
          accessoryId,
          accessoryTitle,
          checked.value.unitPrice
        )
        // Its price was for the customer before the change.
        if (picked === null || customerChangeSequence.current !== sequence)
          return
        options = picked
      } catch (error) {
        setAccessoryPriceError(
          error instanceof Error
            ? error.message
            : "Could not read this item's options. Try again."
        )
        return
      } finally {
        accessoryAddInFlight.current = false
      }
    }
    // A sale carries each accessory once: the same accessory with the same
    // options joins its line.
    const repeat = planAccessoryRepeat({
      lines: committedLines.current,
      variantId: accessoryId,
      packVersionId: selectedPack,
      quantity: checked.value.quantity,
      unitPrice: options
        ? addMoney(checked.value.unitPrice, optionsTotal(options))
        : checked.value.unitPrice,
      title: accessoryTitle,
      optionsKey: options ? optionsKey(options.map((option) => option.id)) : "",
    })
    if (repeat.kind === "refused") {
      setAccessoryQuantityError(repeat.message)
      return
    }
    // A price label joining its line: the joined quantity comes from the
    // amounts, so the line still charges exactly what the labels say.
    const priceLabel = scaleLabelDraft.current
    let mergedQuantity = repeat.kind === "merge" ? repeat.quantity : ""
    if (
      repeat.kind === "merge" &&
      priceLabel?.price &&
      priceLabel.variantId === accessoryId &&
      priceLabel.quantity === accessoryQty &&
      !selectedPack
    ) {
      const joined = quantityWithPriceLabel({
        quantity: repeat.line.quantity,
        unitPrice: repeat.line.unit_price,
        labelPrice: priceLabel.price,
      })
      if (!joined) {
        setAccessoryQuantityError(
          `This label can't join the ${repeat.line.label} line at an exact weight. Enter the quantity by hand.`
        )
        return
      }
      mergedQuantity = joined
    } else if (
      repeat.kind !== "merge" &&
      priceLabel?.price &&
      priceLabel.variantId === accessoryId &&
      priceLabel.quantity === accessoryQty &&
      !selectedPack &&
      multiplyMoneyByQuantity(
        checked.value.unitPrice,
        checked.value.quantity
      ) !== multiplyMoneyByQuantity(priceLabel.price, "1")
    ) {
      // The price changed after the label was read (another customer or a
      // typed price), so its quantity no longer charges the label's price.
      setAccessoryQuantityError(
        `The price changed after the label was scanned, so ${checked.value.quantity} no longer charges the label's ${priceLabel.price}. Scan the label again or enter the quantity by hand.`
      )
      return
    }
    accessoryAddInFlight.current = true
    const restoreFocus = retainItemEntryFocus("sell-barcode-scan")
    setAccessoryAddPending(true)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    try {
      if (repeat.kind === "merge") {
        const merged = await editAccessoryLine({
          line: repeat.line,
          quantity: mergedQuantity,
          unitPrice: repeat.line.unit_price,
          customerId: partyId,
          canOverridePrice,
        })
        if (!merged.ok) {
          setAccessoryQuantityError(merged.message)
          return
        }
        // The merged quantity was worked out from the line as it was. If the
        // line was edited or removed meanwhile, add nothing and say so.
        const unchanged = committedLines.current.some(
          (item) => item === repeat.line
        )
        if (!unchanged) {
          setAccessoryQuantityError(CART_CHANGED_DURING_ADD_MESSAGE)
          return
        }
        setLines((current) =>
          current.map((item) =>
            item === repeat.line ? { ...item, ...merged.patch } : item
          )
        )
        clearAccessoryDraft()
        setAddedItemMessage(ADDED_ITEM_MESSAGE)
        return
      }
      const prepared = await prepareAccessoryLine({
        variantId: accessoryId,
        packVersionId: selectedPack,
        quantity: checked.value.quantity,
        enteredPrice: accessoryPrice,
        customerId: partyId,
        canOverridePrice,
        variant: variants.data?.find((item) => item.id === accessoryId),
        title: itemTitles.get(accessoryId),
        stockPrecisionClass:
          selectedAccessoryProfile?.stock_precision_class ?? null,
        packSymbol: selectedAccessoryPack?.symbol,
      })
      const preparedLine = options
        ? withOptionsPrice(prepared.line, options)
        : prepared.line
      setLines((current) => [...current, preparedLine])
      clearAccessoryDraft()
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
    } catch (error) {
      setAccessoryConversion(null)
      if (error instanceof ApiRequestError) {
        if (selectedPack) {
          setAccessoryPriceSource(transactionUnitPriceSource)
          setAccessoryPriceError(error.message)
        } else {
          setAccessoryPriceSource(null)
          setAccessoryPricingError(error.message)
        }
      } else {
        setAccessoryPriceError(
          error instanceof Error ? error.message : "Could not apply price"
        )
      }
    } finally {
      accessoryAddInFlight.current = false
      setAccessoryAddPending(false)
      restoreFocus()
    }
  }

  async function addService() {
    if (
      serviceAddInFlight.current ||
      servicePricingPending ||
      servicePricingError ||
      !servicePriceSource ||
      !serviceId
    ) {
      return
    }
    setAddedItemMessage("")
    const checked = validateServiceDraft(servicePrice)
    if (!checked.ok) {
      setServicePriceError(checked.message)
      return
    }
    const repeatedService = lines.some(
      (line) => line.kind === "service" && line.service_id === serviceId
    )
    if (repeatedService) {
      setServicePriceError(
        repeatedServiceMessage(
          services.data?.find((item) => item.id === serviceId)?.name ??
            "This service"
        )
      )
      return
    }
    serviceAddInFlight.current = true
    const restoreFocus = retainItemEntryFocus("sell-svc")
    setServiceAddPending(true)
    setServicePriceError(null)
    try {
      const line = await prepareServiceLine({
        serviceId,
        enteredPrice: servicePrice,
        customerId: partyId,
        canOverridePrice,
        serviceName: services.data?.find((item) => item.id === serviceId)?.name,
      })
      setLines((current) => [...current, line])
      clearServiceDraft()
      setAddedItemMessage(ADDED_ITEM_MESSAGE)
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setServicePriceSource(null)
        setServicePricingError(error.message)
      } else {
        setServicePriceError(
          error instanceof Error ? error.message : "Could not apply price"
        )
      }
    } finally {
      serviceAddInFlight.current = false
      setServiceAddPending(false)
      restoreFocus()
    }
  }

  return {
    focusOpenedEntry,
    addOnEnter,
    scanBarcode,
    addDevice,
    addAccessory,
    addService,
  }
}
