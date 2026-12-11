import type { useHeldCart } from "./use-held-cart"
import type { useSalePosting } from "./use-sale-posting"

/** What holding the sale depends on, in the cart and at the checkout. */
export type SellHold = {
  held: ReturnType<typeof useHeldCart>
  resumePending: boolean
  salePosting: ReturnType<typeof useSalePosting>
  checkoutPending: boolean
  tableService: boolean
  onHold: () => void
}

export function saleHoldLabel({
  held,
  tableService,
}: Pick<SellHold, "held" | "tableService">) {
  return held.uncertain
    ? "Try again"
    : tableService
      ? "Send to kitchen"
      : "Hold sale"
}

export function saleHoldDisabled({
  held,
  resumePending,
  salePosting,
  checkoutPending,
}: SellHold) {
  return (
    held.pending ||
    resumePending ||
    salePosting.isRetained() ||
    (!held.uncertain && checkoutPending) ||
    held.reloadRequired
  )
}
