import { useRef, useState, type RefObject } from "react"

import { resolvePrice } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type { ResolvedPrice } from "@/lib/types"

import type { ConversionPreview } from "./sell-cart"
import { PACK_PRICE_DENIED_MESSAGE } from "./sale-item-lookup"
import { transactionUnitPriceSource } from "./sale-lines"

/** What the last scale label filled in: its item, quantity and price. */
export type ScaleLabelDraft = {
  variantId: string
  quantity: string
  price: string | null
}

/**
 * The counted-item form's draft on the Sell page: the chosen item and unit,
 * quantity, price as typed or as the shop's saved price for the customer, and
 * the add's pending flags. A new choice or customer reads the saved price
 * again; a reply that arrives after a newer choice is ignored.
 */
export function useAccessoryDraft({
  partyId,
  canOverridePrice,
  scaleLabelDraft,
  focusQuantity,
}: {
  partyId: string
  canOverridePrice: boolean
  /** Shared with the scan field, which fills a weighed label's amount. */
  scaleLabelDraft: RefObject<ScaleLabelDraft | null>
  /** Moves focus to the quantity field once it has rendered. */
  focusQuantity: () => void
}) {
  const [accessoryId, setAccessoryId] = useState("")
  const [accessoryPackId, setAccessoryPackId] = useState("")
  const [accessoryConversion, setAccessoryConversion] =
    useState<ConversionPreview | null>(null)
  const [accessoryQty, setAccessoryQty] = useState("1")
  const [accessoryPrice, setAccessoryPrice] = useState("")
  const [accessoryPricingError, setAccessoryPricingError] = useState<
    string | null
  >(null)
  const [accessoryQuantityError, setAccessoryQuantityError] = useState<
    string | null
  >(null)
  const [accessoryPriceError, setAccessoryPriceError] = useState<string | null>(
    null
  )
  const [accessoryPricingPending, setAccessoryPricingPending] = useState(false)
  const [accessoryAddPending, setAccessoryAddPending] = useState(false)
  const accessoryAddInFlight = useRef(false)
  const accessoryPriceRequest = useRef(0)
  const accessoryPriceEdit = useRef(0)
  const [accessoryPriceSource, setAccessoryPriceSource] =
    useState<ResolvedPrice | null>(null)

  function clearAccessoryDraft() {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryId("")
    setAccessoryPackId("")
    setAccessoryConversion(null)
    setAccessoryQty("1")
    scaleLabelDraft.current = null
    setAccessoryPrice("")
    setAccessoryPriceSource(null)
    setAccessoryPricingError(null)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    setAccessoryPricingPending(false)
  }

  async function loadAccessoryPrice(
    variantId: string,
    customerId: string,
    editVersion: number
  ) {
    const request = accessoryPriceRequest.current + 1
    accessoryPriceRequest.current = request
    setAccessoryPricingPending(true)
    setAccessoryPricingError(null)
    setAccessoryPriceSource(null)
    try {
      const resolved = await resolvePrice(
        "variant",
        variantId,
        customerId || undefined
      )
      if (accessoryPriceRequest.current !== request) return
      setAccessoryPriceSource(resolved)
      if (accessoryPriceEdit.current === editVersion) {
        setAccessoryPrice(resolved.price ?? "")
      }
    } catch (error) {
      if (accessoryPriceRequest.current !== request) return
      setAccessoryPriceSource(null)
      setAccessoryPricingError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not load saved price"
      )
    } finally {
      if (accessoryPriceRequest.current === request) {
        setAccessoryPricingPending(false)
      }
    }
  }

  function selectAccessory(variantId: string, shouldFocusQuantity = false) {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryId(variantId)
    setAccessoryPackId("")
    setAccessoryConversion(null)
    setAccessoryPrice("")
    setAccessoryPriceSource(null)
    setAccessoryPricingError(null)
    setAccessoryQuantityError(null)
    setAccessoryPriceError(null)
    setAccessoryPricingPending(false)
    // A weighed amount belongs to its label: choosing again starts from one.
    if (
      scaleLabelDraft.current &&
      accessoryQty === scaleLabelDraft.current.quantity
    ) {
      setAccessoryQty("1")
    }
    scaleLabelDraft.current = null
    if (variantId) {
      void loadAccessoryPrice(variantId, partyId, accessoryPriceEdit.current)
      // Quantity and price appear once the accessory is chosen; a pick from
      // the list starts there, while a scan keeps the scan field for the next.
      if (shouldFocusQuantity) focusQuantity()
    }
  }

  function selectAccessoryUnit(packVersionId: string) {
    accessoryPriceRequest.current += 1
    accessoryPriceEdit.current += 1
    setAccessoryPackId(packVersionId)
    setAccessoryConversion(null)
    setAccessoryPrice("")
    setAccessoryPricingError(null)
    setAccessoryPriceError(null)
    setAccessoryPricingPending(false)
    if (packVersionId) {
      if (canOverridePrice) {
        setAccessoryPriceSource(transactionUnitPriceSource)
      } else {
        setAccessoryPriceSource(null)
        setAccessoryPricingError(PACK_PRICE_DENIED_MESSAGE)
      }
      return
    }
    setAccessoryPriceSource(null)
    if (accessoryId) {
      void loadAccessoryPrice(accessoryId, partyId, accessoryPriceEdit.current)
    }
  }

  return {
    accessoryId,
    setAccessoryId,
    accessoryPackId,
    setAccessoryPackId,
    accessoryConversion,
    setAccessoryConversion,
    accessoryQty,
    setAccessoryQty,
    accessoryPrice,
    setAccessoryPrice,
    accessoryPricingError,
    setAccessoryPricingError,
    accessoryQuantityError,
    setAccessoryQuantityError,
    accessoryPriceError,
    setAccessoryPriceError,
    accessoryPricingPending,
    setAccessoryPricingPending,
    accessoryAddPending,
    setAccessoryAddPending,
    accessoryAddInFlight,
    accessoryPriceRequest,
    accessoryPriceEdit,
    accessoryPriceSource,
    setAccessoryPriceSource,
    clearAccessoryDraft,
    loadAccessoryPrice,
    selectAccessory,
    selectAccessoryUnit,
  }
}
