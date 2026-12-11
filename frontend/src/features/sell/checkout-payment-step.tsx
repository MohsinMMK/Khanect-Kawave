import { HugeiconsIcon } from "@hugeicons/react"

import { ChoiceList, ChoiceRow } from "@/components/choice-list"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"

import { CheckoutQuestion } from "./checkout-question"
import { SALE_PAYMENT_METHODS, salePaymentIcons } from "./checkout-payment"
import { salePaymentLabels, type SalePaymentMethod } from "./sale-payments"

/** Step 2: how they pay. One tap answers it and moves on. */
export function CheckoutPaymentStep({
  method,
  sharePaying,
  partPaid,
  splitting,
  canSplit,
  customerName,
  onChoose,
  onSplit,
}: {
  method: SalePaymentMethod
  /** One guest's share of the bill, when the bill is being split. */
  sharePaying: string | null
  /** Part of the sale is paid; this question is about the rest. */
  partPaid: boolean
  splitting: boolean
  /** Whether the plain split is offered (a shop with tables splits the bill). */
  canSplit: boolean
  customerName: string | undefined
  onChoose: (method: SalePaymentMethod) => void
  onSplit: (splitting: boolean) => void
}) {
  return (
    <>
      <CheckoutQuestion>
        {sharePaying ? (
          <>
            How are they paying <MoneyText value={sharePaying} />?
          </>
        ) : partPaid ? (
          "How are they paying the rest?"
        ) : (
          "How are they paying?"
        )}
      </CheckoutQuestion>
      <ChoiceList label="Payment methods">
        {SALE_PAYMENT_METHODS.map((option) => (
          <li key={option}>
            <ChoiceRow
              leading={
                <IconTile size="sm">
                  <HugeiconsIcon
                    icon={salePaymentIcons[option]}
                    size={18}
                    aria-hidden="true"
                  />
                </IconTile>
              }
              label={salePaymentLabels[option]}
              hint={
                option === "on_account"
                  ? customerName
                    ? `${customerName} pays later`
                    : "Pay later. Needs a customer"
                  : undefined
              }
              trailing="chevron"
              selected={option === method}
              onClick={() => onChoose(option)}
            />
          </li>
        ))}
      </ChoiceList>
      {canSplit ? (
        <div className="flex flex-col items-start gap-1">
          <Button
            type="button"
            variant="ghost"
            aria-pressed={splitting}
            onClick={() => onSplit(!splitting)}
          >
            {splitting ? "Don’t split the payment" : "Split between payments"}
          </Button>
          {splitting ? (
            <p role="status" className="px-3 text-sm text-muted-foreground">
              Choose how the first part is paid.
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
