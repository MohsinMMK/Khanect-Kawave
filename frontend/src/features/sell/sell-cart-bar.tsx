import { AmountFigure, MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { saleHoldDisabled, saleHoldLabel, type SellHold } from "./sale-hold"
import type { useSaleTotals } from "./use-sale-totals"

/** Hold the sale (Send to kitchen with table service), or try that again. */
export function SellHoldButton({
  variant = "secondary",
  ...hold
}: SellHold & { variant?: "secondary" | "outline" }) {
  return (
    <Button
      type="button"
      variant={variant}
      size="bar"
      className="w-full"
      disabled={saleHoldDisabled(hold)}
      onClick={() => hold.onHold()}
    >
      {hold.held.pending ? <Spinner data-icon="inline-start" /> : null}
      {saleHoldLabel(hold)}
    </Button>
  )
}

/** The cart's bar: the subtotal and the sale's next step. */
export function SellCartBar({
  hasLines,
  draftGross,
  cartReady,
  hold,
  canComplete,
  onContinue,
}: {
  hasLines: boolean
  draftGross: ReturnType<typeof useSaleTotals>["draftGross"]
  cartReady: boolean
  hold: SellHold
  /** Whether this person may take payment and complete the sale. */
  canComplete: boolean
  onContinue: () => void
}) {
  return (
    // The cart's bar (owner direction, 11 Dec 2026): the subtotal with no
    // box, then Hold (or Send to kitchen) and Continue as two equal buttons.
    // Discard moved to the cart header's menu.
    <div className="flex w-full flex-col gap-3">
      <div aria-live="polite" className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3 px-1">
          <span className="text-sm text-muted-foreground">Subtotal</span>
          <AmountFigure className="shrink-0">
            {draftGross ? <MoneyText value={draftGross} /> : "—"}
          </AmountFigure>
        </div>
        {!cartReady ? (
          <p className="px-1 text-xs text-muted-foreground">
            Add at least one valid item to continue
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2 *:min-w-0 *:flex-1">
        {hasLines ? <SellHoldButton {...hold} /> : null}
        {canComplete ? (
          <Button
            type="button"
            size="bar"
            aria-label="Continue to payment"
            disabled={!cartReady || hold.checkoutPending}
            onClick={() => onContinue()}
          >
            Continue
          </Button>
        ) : null}
      </div>
    </div>
  )
}
