import { useEffect } from "react"

import { setCustomerLinkLocation, type ShopLocation } from "@/lib/shop-location"

/**
 * Shows a customer link page's amounts and dates in the location its
 * response carries. It is set during render, so the first paint of the
 * loaded page already uses it, and cleared when the page closes.
 */
export function useCustomerLinkLocation(
  location: ShopLocation | undefined
): void {
  if (location) setCustomerLinkLocation(location)
  useEffect(() => {
    if (location) setCustomerLinkLocation(location)
    return () => setCustomerLinkLocation(null)
  }, [location])
}
