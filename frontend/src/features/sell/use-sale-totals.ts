import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { previewPromotions } from "@/lib/api"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { businessQueryKey } from "@/lib/session-runtime"
import {
  cartPreviewKey,
  promotionPreviewLines,
  saleDraftGross,
  saleDraftNet,
  saleLineDiscountTotal,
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
 *
 * Line discounts (document editors only) travel with the preview lines and
 * reduce the net. With `previewManualDiscount` the positive manual discount
 * is also sent, so the server reports which discount replaced promotions.
 * The POS passes neither, so its preview request and key are unchanged.
 */
export function useSaleTotals({
  lines,
  partyId,
  discount,
  previewManualDiscount = false,
}: {
  lines: CartLine[]
  partyId: string
  discount: string
  previewManualDiscount?: boolean
}) {
  const draftGross = useMemo(() => saleDraftGross(lines), [lines])
  const lineDiscount = useMemo(() => saleLineDiscountTotal(lines), [lines])
  const manualDiscount = parseStaffMoney(discount.trim() || "0.00")
  const sentManualDiscount =
    previewManualDiscount && manualDiscount && moneyPositive(manualDiscount)
      ? manualDiscount
      : null
  const cartKey = `${cartPreviewKey(lines)}${sentManualDiscount ? `|manual:${sentManualDiscount}` : ""}`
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
        ...(sentManualDiscount
          ? { manual_discount_amount: sentManualDiscount }
          : {}),
      }),
    enabled: lines.length > 0 && Boolean(draftGross) && cartSettled,
  })

  const promotionNet = promotionPreview.data?.net
  const draftNet = useMemo(
    () =>
      saleDraftNet({
        gross: draftGross,
        discount,
        lineDiscount,
        promotionNet,
        promotionPending: promotionPreview.isPending,
        promotionError: promotionPreview.isError,
      }),
    [
      draftGross,
      discount,
      lineDiscount,
      promotionNet,
      promotionPreview.isPending,
      promotionPreview.isError,
    ]
  )

  return { draftGross, draftNet, lineDiscount, cartSettled, promotionPreview }
}
