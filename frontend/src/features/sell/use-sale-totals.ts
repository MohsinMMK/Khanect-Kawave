import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { previewPromotions } from "@/lib/api"
import { businessQueryKey } from "@/lib/session-runtime"
import {
  cartPreviewKey,
  promotionPreviewLines,
  saleDraftGross,
  saleDraftNet,
  type CartLine,
} from "./sale-lines"

/** Delay before a changed cart asks the server for a promotion preview. */
export const PROMOTION_PREVIEW_DEBOUNCE_MS = 300

/** Query-key root of every promotion preview, for targeted invalidation. */
export function promotionPreviewQueryRoot() {
  return businessQueryKey(["promotion-preview"])
}

/**
 * Live sale totals: client gross, a debounced server promotion preview and the
 * resulting net. `cartSettled` is false while the debounced preview lags the
 * cart, so callers can withhold posting until the preview matches.
 */
export function useSaleTotals({
  lines,
  partyId,
  discount,
}: {
  lines: CartLine[]
  partyId: string
  discount: string
}) {
  const draftGross = useMemo(() => saleDraftGross(lines), [lines])
  const cartKey = cartPreviewKey(lines)
  const [debouncedCartKey, setDebouncedCartKey] = useState(cartKey)
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedCartKey(cartKey),
      PROMOTION_PREVIEW_DEBOUNCE_MS
    )
    return () => window.clearTimeout(timer)
  }, [cartKey, partyId])
  const cartSettled = cartKey === debouncedCartKey
  const promotionPreview = useQuery({
    queryKey: businessQueryKey([
      "promotion-preview",
      partyId,
      debouncedCartKey,
    ]),
    queryFn: () =>
      previewPromotions({
        party_id: partyId || null,
        lines: promotionPreviewLines(lines),
      }),
    enabled: lines.length > 0 && Boolean(draftGross) && cartSettled,
  })

  const promotionNet = promotionPreview.data?.net
  const draftNet = useMemo(
    () =>
      saleDraftNet({
        gross: draftGross,
        discount,
        promotionNet,
        promotionPending: promotionPreview.isPending,
        promotionError: promotionPreview.isError,
      }),
    [
      draftGross,
      discount,
      promotionNet,
      promotionPreview.isPending,
      promotionPreview.isError,
    ]
  )

  return { draftGross, draftNet, cartSettled, promotionPreview }
}
