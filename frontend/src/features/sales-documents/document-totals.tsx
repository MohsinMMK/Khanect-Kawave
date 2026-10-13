import { MoneyText } from "@/components/money-text"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { moneyEqual } from "@/lib/money"

function Amount({ value }: { value: string | null }) {
  return value ? <MoneyText value={value} /> : <span>—</span>
}

/**
 * Live draft totals beside a document editor. A null amount is shown as "—"
 * (never as zero); `pending` marks a server preview (for example promotions)
 * still settling. The posted or issued document remains authoritative.
 */
export function DocumentTotals({
  subtotal,
  lineDiscounts = null,
  discount = null,
  discountLabel = "Discount",
  total,
  pending = false,
  note,
}: {
  subtotal: string | null
  /** Total staff line discounts; shown above the document discount when non-zero. */
  lineDiscounts?: string | null
  discount?: string | null
  discountLabel?: string
  total: string | null
  pending?: boolean
  note?: string
}) {
  const showLineDiscounts =
    lineDiscounts !== null && !moneyEqual(lineDiscounts, "0.00")
  const showDiscount = discount !== null && !moneyEqual(discount, "0.00")
  return (
    <RecordPanel
      render={<section />}
      aria-label="Document totals"
      data-slot="document-totals"
      variant="muted"
      padding="sm"
      spacing="tight"
      className="flex flex-col"
    >
      <dl className="flex flex-col gap-1 text-sm" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd>
            <Amount value={subtotal} />
          </dd>
        </div>
        {showLineDiscounts ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Line discounts</dt>
            <dd>
              <MoneyText value={lineDiscounts} />
            </dd>
          </div>
        ) : null}
        {showDiscount ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">{discountLabel}</dt>
            <dd>
              <MoneyText value={discount} />
            </dd>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <dt className="font-medium">Total</dt>
          <dd className="flex items-center gap-2 text-lg font-medium tabular-nums">
            {pending ? <Spinner aria-label="Updating total" /> : null}
            <Amount value={total} />
          </dd>
        </div>
      </dl>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </RecordPanel>
  )
}
