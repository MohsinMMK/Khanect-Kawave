import type { OrderType, ShopSettings } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import { useSaleTotals } from "./use-sale-totals"
import { saleChargeAmounts } from "./sale-lines"
import {
  manualDiscountReasonNeeded,
  manualDiscountReplacementError,
  saleDiscountError,
  salePromotionRunning,
} from "./sale-payments"

/** What the sale comes to: its items, promotions, manual discount, service
 * charge and tip, and what is left to pay. */
export function useSaleAmounts({
  lines,
  partyId,
  discount,
  canOverridePrice,
  settings,
  tableService,
  orderType,
  serviceChargeRemoved,
  tip,
}: {
  lines: CartLine[]
  partyId: string
  discount: string
  canOverridePrice: boolean
  settings: { data?: ShopSettings }
  tableService: boolean
  orderType: OrderType | ""
  serviceChargeRemoved: boolean
  tip: string
}) {
  const {
    draftGross,
    draftNet: previewedNet,
    cartSettled,
    promotionPreview,
  } = useSaleTotals({ lines, partyId, discount })
  // Until the price preview catches up with a changed cart, its net is the
  // old cart's: Payment shows "Checking total…" instead of working from it.
  const itemsNet = cartSettled ? previewedNet : null
  // The shop's service charge offers itself on table service orders that
  // qualify: dine in, or any order type when it is not dine-in only.
  const shopServiceChargePercent = settings.data?.service_charge_percent ?? null
  const serviceChargeOffered = Boolean(
    tableService &&
    shopServiceChargePercent &&
    orderType &&
    (orderType === "dine_in" ||
      settings.data?.service_charge_dine_in_only === false)
  )
  const chargeAmounts = itemsNet
    ? saleChargeAmounts({
        itemsNet,
        serviceChargePercent:
          serviceChargeOffered && !serviceChargeRemoved
            ? shopServiceChargePercent
            : null,
        tipText: tableService ? tip : "",
      })
    : null
  const tipError =
    itemsNet && !chargeAmounts ? "Enter the tip as an amount, like 5." : null
  // What the payments must add up to: the items plus any charges.
  const draftNet = chargeAmounts?.amountDue ?? null
  // The till does not send its manual discount to the preview, so the
  // preview's discount is what the running promotions give.
  const promotionRunning = salePromotionRunning(promotionPreview.data)
  const discountError =
    saleDiscountError(discount, draftGross) ??
    manualDiscountReplacementError({
      discount,
      promotionRunning,
      canOverridePrice,
    })
  const discountReasonShown = manualDiscountReasonNeeded({
    discount,
    promotionRunning,
    canOverridePrice,
  })

  return {
    draftGross,
    itemsNet,
    cartSettled,
    promotionPreview,
    shopServiceChargePercent,
    serviceChargeOffered,
    chargeAmounts,
    tipError,
    draftNet,
    promotionRunning,
    discountError,
    discountReasonShown,
  }
}
