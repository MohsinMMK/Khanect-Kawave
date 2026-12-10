import { useRef, useState } from "react"

import { resolvePrice } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type { ResolvedPrice } from "@/lib/types"

/**
 * The Service form's draft on the Sell page: the chosen service, its price as
 * typed or as the shop's saved price for the customer, and the add's pending
 * flags. A new choice or customer reads the saved price again; a reply that
 * arrives after a newer choice is ignored.
 */
export function useServiceDraft(partyId: string) {
  const [serviceId, setServiceId] = useState("")
  const [servicePrice, setServicePrice] = useState("")
  const [servicePricingError, setServicePricingError] = useState<string | null>(
    null
  )
  const [servicePriceError, setServicePriceError] = useState<string | null>(
    null
  )
  const [servicePricingPending, setServicePricingPending] = useState(false)
  const [serviceAddPending, setServiceAddPending] = useState(false)
  const serviceAddInFlight = useRef(false)
  const servicePriceRequest = useRef(0)
  const servicePriceEdit = useRef(0)
  const [servicePriceSource, setServicePriceSource] =
    useState<ResolvedPrice | null>(null)

  function clearServiceDraft() {
    servicePriceRequest.current += 1
    servicePriceEdit.current += 1
    setServiceId("")
    setServicePrice("")
    setServicePriceSource(null)
    setServicePricingError(null)
    setServicePriceError(null)
    setServicePricingPending(false)
  }

  async function loadServicePrice(
    selectedServiceId: string,
    customerId: string,
    editVersion: number
  ) {
    const request = servicePriceRequest.current + 1
    servicePriceRequest.current = request
    setServicePricingPending(true)
    setServicePricingError(null)
    setServicePriceSource(null)
    try {
      const resolved = await resolvePrice(
        "service",
        selectedServiceId,
        customerId || undefined
      )
      if (servicePriceRequest.current !== request) return
      setServicePriceSource(resolved)
      if (servicePriceEdit.current === editVersion) {
        setServicePrice(resolved.price ?? "")
      }
    } catch (error) {
      if (servicePriceRequest.current !== request) return
      setServicePriceSource(null)
      setServicePricingError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not load saved price"
      )
    } finally {
      if (servicePriceRequest.current === request) {
        setServicePricingPending(false)
      }
    }
  }

  function selectService(selectedServiceId: string) {
    servicePriceRequest.current += 1
    servicePriceEdit.current += 1
    setServiceId(selectedServiceId)
    setServicePrice("")
    setServicePriceSource(null)
    setServicePricingError(null)
    setServicePriceError(null)
    setServicePricingPending(false)
    if (selectedServiceId) {
      void loadServicePrice(
        selectedServiceId,
        partyId,
        servicePriceEdit.current
      )
    }
  }

  return {
    serviceId,
    setServiceId,
    servicePrice,
    setServicePrice,
    servicePricingError,
    setServicePricingError,
    servicePriceError,
    setServicePriceError,
    servicePricingPending,
    setServicePricingPending,
    serviceAddPending,
    setServiceAddPending,
    serviceAddInFlight,
    servicePriceRequest,
    servicePriceEdit,
    servicePriceSource,
    setServicePriceSource,
    clearServiceDraft,
    loadServicePrice,
    selectService,
  }
}
