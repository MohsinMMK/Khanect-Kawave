import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { SellExchangeNote } from "./sell-exchange-note"
import { useHeldCart, heldCartConflict } from "./use-held-cart"

/** What the seller must know before going on, above the items and the cart. */
export function SellSaleAlerts({
  promotionReviewRequired,
  promotionRefreshing,
  promotionReady,
  onReviewPromotion,
  initialReplacementFor,
  exchangeReturn,
  saleTotal,
  held,
  heldPostingConflict,
  resumeError,
  resumedReview,
  checkoutPending,
  onReload,
}: {
  promotionReviewRequired: boolean
  promotionRefreshing: boolean
  /** The renewed promotion is priced, so it can be reviewed. */
  promotionReady: boolean
  onReviewPromotion: () => void
  initialReplacementFor?: string
  /** The saved return this exchange sale follows. */
  exchangeReturn?: string
  /** What the sale comes to, once it holds items. */
  saleTotal: string | null
  held: ReturnType<typeof useHeldCart>
  heldPostingConflict: boolean
  resumeError: unknown
  /** A resumed sale is at review. */
  resumedReview: boolean
  checkoutPending: boolean
  onReload: (heldCartId: string) => void
}) {
  return (
    <>
      {promotionReviewRequired ? (
        <Alert>
          <AlertTitle>Promotion changed. Check the total.</AlertTitle>
          <Button
            type="button"
            variant="outline"
            disabled={promotionRefreshing || !promotionReady}
            onClick={() => onReviewPromotion()}
          >
            {promotionRefreshing
              ? "Refreshing promotion…"
              : "Review renewed promotion"}
          </Button>
        </Alert>
      ) : null}
      {exchangeReturn ? (
        <SellExchangeNote returnId={exchangeReturn} saleTotal={saleTotal} />
      ) : initialReplacementFor ? (
        <Alert>
          <AlertTitle>Separate replacement sale</AlertTitle>
          <AlertDescription>
            This is a new replacement sale. Record any return separately;
            completing this sale does not cancel the original.
          </AlertDescription>
        </Alert>
      ) : null}
      {held.error || heldPostingConflict || resumeError ? (
        <Alert variant="warning" layout="stacked">
          <AlertTitle>
            {heldPostingConflict || heldCartConflict(held.error)
              ? "This held sale changed or is no longer open."
              : held.uncertain
                ? "We couldn't confirm this sale was held"
                : "Held sale needs attention"}
          </AlertTitle>
          <AlertDescription>
            {held.uncertain
              ? UNCERTAIN_OUTCOME_MESSAGE
              : held.reloadRequired
                ? "Your changes are still here. Reload the held sale before checking payment."
                : resumeError instanceof Error
                  ? resumeError.message
                  : held.error instanceof Error
                    ? held.error.message
                    : "Reload the held sale before continuing."}
          </AlertDescription>
          {held.active && (held.reloadRequired || heldPostingConflict) ? (
            <Button
              variant="outline"
              disabled={checkoutPending}
              onClick={() => onReload(held.active!.id)}
            >
              Reload
            </Button>
          ) : null}
        </Alert>
      ) : null}
      {resumedReview ? (
        <p role="status" className="text-sm text-muted-foreground">
          Resumed sale — review payment and till before continuing.
        </p>
      ) : null}
    </>
  )
}
