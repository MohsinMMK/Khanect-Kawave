import { cn } from "@/lib/utils"
import { RecordPanel } from "@/components/ui/record-panel"
import { Link } from "@tanstack/react-router"
import { RecordAddFooter } from "@/components/record-add-sheet"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { formatMoney, moneyPositive } from "@/lib/money"
import type { DocumentView } from "@/lib/types"
import type { CartLine } from "./sell-cart"
import type { useSalePosting } from "./use-sale-posting"
import type { useSaleTotals } from "./use-sale-totals"
import { orderServiceText } from "@/features/documents/invoice-labels"
import type { useHeldCart } from "./use-held-cart"

/** The cart's bar: the next step of the sale, and once it is posted, what to do now. */
export function SellCartBar({
  lines,
  draftGross,
  cartReady,
  checkoutStep,
  held,
  resumePending,
  salePosting,
  checkoutPending,
  tableService,
  canPost,
  canComplete,
  reviewBlockedReason,
  postedSale,
  onHold,
  onDiscard,
  onStep,
  onComplete,
  onStartAnother,
}: {
  lines: CartLine[]
  draftGross: ReturnType<typeof useSaleTotals>["draftGross"]
  cartReady: boolean
  checkoutStep: number
  held: ReturnType<typeof useHeldCart>
  resumePending: boolean
  salePosting: ReturnType<typeof useSalePosting>
  checkoutPending: boolean
  tableService: boolean
  canPost: boolean
  /** Whether this person may take payment and complete the sale. */
  canComplete: boolean
  reviewBlockedReason: string | null
  postedSale: DocumentView | null
  onHold: () => void
  onDiscard: () => void
  onStep: (step: number) => void
  onComplete: () => void
  onStartAnother: () => void
}) {
  const { uncertain } = salePosting
  const holdAction = lines.length ? (
    <Button
      type="button"
      variant="outline"
      disabled={
        held.pending ||
        resumePending ||
        salePosting.isRetained() ||
        (!held.uncertain && checkoutPending) ||
        held.reloadRequired
      }
      onClick={() => onHold()}
    >
      {held.pending ? <Spinner data-icon="inline-start" /> : null}
      {held.uncertain
        ? "Try again"
        : tableService
          ? "Send to kitchen"
          : "Hold sale"}
    </Button>
  ) : null
  // While a sale is posting or unconfirmed the button itself says so.
  const showBlockedReason = Boolean(
    reviewBlockedReason && !salePosting.isPending && !uncertain
  )
  // Calm-flow rule 2: the posted result has one primary next action.
  if (postedSale)
    return (
      <RecordAddFooter>
        <Button
          variant="outline"
          nativeButton={false}
          role="link"
          render={
            <Link
              to="/documents/$documentId"
              params={{ documentId: postedSale.id }}
            />
          }
        >
          View receipt
        </Button>
        <Button disabled={checkoutPending} onClick={onStartAnother}>
          New sale
        </Button>
      </RecordAddFooter>
    )
  return checkoutStep === 0 ? (
    // The cart's bar (owner direction, 4 and 5 Dec 2026): the subtotal,
    // Hold, then Discard and Continue in one row.
    <div className="flex w-full flex-col gap-2">
      <RecordPanel
        variant="muted"
        padding="sm"
        spacing="tight"
        className="flex items-center justify-between"
        aria-live="polite"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium">Subtotal</p>
          <p className="text-xs text-muted-foreground">
            {cartReady
              ? `${lines.length} ${lines.length === 1 ? "item" : "items"} in cart`
              : "Add at least one valid item to continue"}
          </p>
        </div>
        <strong className="shrink-0 text-lg font-medium tabular-nums">
          {draftGross ? <MoneyText value={draftGross} /> : "—"}
        </strong>
      </RecordPanel>
      {/* Hold (or Send to kitchen) across the cart, then Discard and
            Continue in one row (owner direction, 5 Dec 2026). */}
      {holdAction ? <div className="grid">{holdAction}</div> : null}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={checkoutPending}
          onClick={() => onDiscard()}
        >
          Discard
        </Button>
        {canComplete ? (
          <Button
            type="button"
            className="grow"
            disabled={!cartReady || checkoutPending}
            onClick={() => onStep(1)}
          >
            Continue to payment
          </Button>
        ) : null}
      </div>
    </div>
  ) : (
    <div
      className={cn(
        "flex w-full flex-wrap items-center justify-between gap-3",
        showBlockedReason && "py-3"
      )}
    >
      {holdAction}
      <Button
        type="button"
        variant="outline"
        disabled={checkoutPending}
        onClick={() => onStep(0)}
      >
        Back
      </Button>
      <Button
        type="button"
        disabled={
          salePosting.isPending || (!uncertain && (checkoutPending || !canPost))
        }
        aria-describedby={showBlockedReason ? "sell-review-blocked" : undefined}
        onClick={() => onComplete()}
      >
        {salePosting.isPending ? (
          <>
            <Spinner data-icon="inline-start" />
            Completing…
          </>
        ) : uncertain ? (
          "Try again"
        ) : (
          "Complete sale"
        )}
      </Button>
      {showBlockedReason ? (
        <p
          id="sell-review-blocked"
          role="status"
          className="w-full text-sm text-muted-foreground"
        >
          {reviewBlockedReason}
        </p>
      ) : null}
    </div>
  )
}

/** What replaces the cart once the sale is posted. */
export function SellCompletionBody({
  postedSale,
  changeDue,
}: {
  postedSale: DocumentView
  changeDue: string
}) {
  return (
    <div className="flex flex-col gap-4">
      {moneyPositive(changeDue) ? (
        <p role="status" aria-atomic="true" className="flex flex-col gap-1">
          <span className="text-sm font-medium">Change due </span>
          <bdi dir="ltr">
            <AmountFigure>{formatMoney(changeDue)}</AmountFigure>
          </bdi>
        </p>
      ) : null}
      {/* Café orders are called out by the number the server gave (0120). */}
      {postedSale.render_document?.service ? (
        <p className="flex flex-col gap-1">
          <span className="text-sm font-medium">Order</span>
          <AmountFigure>
            {postedSale.render_document.service.order_number}
          </AmountFigure>
          <span className="text-sm text-muted-foreground">
            {orderServiceText(postedSale.render_document.service)}
          </span>
        </p>
      ) : null}
      <Alert>
        <AlertTitle>{postedSale.doc_number} is saved</AlertTitle>
        <AlertDescription>
          The sale, stock and payment were saved together. You can view or print
          the receipt, or start a new sale.
        </AlertDescription>
      </Alert>
    </div>
  )
}
