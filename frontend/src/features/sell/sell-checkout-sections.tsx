import type { ComponentProps, ReactNode } from "react"

import { MoneyText } from "@/components/money-text"
import { PostingReview } from "@/components/posting-review"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldGroup } from "@/components/ui/field"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { moneyEqual, plainPercent } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"

import { SaleCustomerBalance } from "./sale-customer-balance"
import type { SaleChargeAmounts } from "./sale-lines"
import type { CartLine } from "./sell-cart"

type ReviewEntry = { label: string; value: ReactNode }
type Choice = { value: string; label: string }

/**
 * The checkout step's customer: the picker, the balance, and the prices to
 * confirm after a customer change. The Sell workspace owns every value.
 */
export function SellCheckoutCustomer({
  customerId,
  refreshing,
  pending,
  onCustomerChange,
  parties,
  canAddCustomer,
  lines,
  onConfirmPrice,
}: {
  /** The chosen customer, or the one whose prices are loading; "" for none. */
  customerId: string
  /** The new customer's prices are still loading. */
  refreshing: boolean
  /** A sale action is still running. */
  pending: boolean
  onCustomerChange: (partyId: string | null) => void
  parties: ComponentProps<typeof CustomerCombobox>["parties"]
  canAddCustomer: boolean
  lines: readonly CartLine[]
  /** Accept a line's price as shown. */
  onConfirmPrice: (lineKey: string) => void
}) {
  return (
    <FieldGroup density="form-compact">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <CustomerCombobox
              id="sell-customer"
              value={customerId || null}
              onChange={onCustomerChange}
              placeholder="Optional unless on account"
              parties={parties}
              disabled={refreshing || pending}
              canAdd={canAddCustomer}
            />
          </div>
          <SaleCustomerBalance partyId={customerId} />
        </div>
        <FieldDescription>
          {refreshing
            ? "Refreshing customer pricing…"
            : "Changing the customer refreshes saved prices. Prices you changed stay and may need confirmation."}
        </FieldDescription>
        {lines.some((line) => line.price_needs_confirmation) ? (
          <Alert variant="warning" layout="stacked" className="mt-2">
            <AlertTitle>Price needs confirmation</AlertTitle>
            <AlertDescription>
              Check prices you changed or entered when no saved price was
              available. Confirm each amount before completing the sale.
            </AlertDescription>
            {lines
              .filter((line) => line.price_needs_confirmation)
              .map((line) => (
                <Button
                  key={line.key}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="self-start"
                  onClick={() => onConfirmPrice(line.key)}
                >
                  Confirm {line.label} at {shopCurrency()} {line.unit_price}
                </Button>
              ))}
          </Alert>
        ) : null}
      </div>
    </FieldGroup>
  )
}

/**
 * What completing the sale will post: date, period, customer, lines,
 * totals and payments, or the review the server rejected.
 */
export function SellPostingReview({
  attemptedReview,
  reviewDate,
  openPeriodOptions,
  periodId,
  reviewPeriodLabel,
  customerOptions,
  partyId,
  lines,
  draftGross,
  chargeAmounts,
  serviceChargePercent,
  draftNet,
  tenderTotal,
  paymentReviewItems,
  canPost,
  hasOnAccount,
}: {
  /** The review of a sale the server rejected, shown in place of the draft. */
  attemptedReview: ReviewEntry[] | null
  reviewDate: ReactNode
  openPeriodOptions: readonly Choice[]
  periodId: string
  /** The period's name from a resumed or rejected sale. */
  reviewPeriodLabel: string | undefined
  customerOptions: readonly Choice[]
  partyId: string
  lines: readonly CartLine[]
  draftGross: string | null
  chargeAmounts: SaleChargeAmounts | null
  serviceChargePercent: string | null
  draftNet: string | null
  tenderTotal: string | null
  paymentReviewItems: readonly ReviewEntry[]
  canPost: boolean
  hasOnAccount: boolean
}) {
  return (
    <PostingReview
      items={
        attemptedReview ?? [
          {
            label: "Date",
            value: reviewDate,
          },
          {
            label: "Accounting period",
            value:
              openPeriodOptions.find((period) => period.value === periodId)
                ?.label ??
              reviewPeriodLabel ??
              "Not chosen",
          },
          {
            label: "Customer",
            value:
              customerOptions.find((customer) => customer.value === partyId)
                ?.label ?? "Walk-in customer",
          },
          {
            label: "Lines",
            value:
              lines.length === 0
                ? "Empty cart"
                : `${lines.length} line${lines.length === 1 ? "" : "s"}`,
          },
          ...lines
            .filter(
              (line): line is Extract<CartLine, { kind: "accessory" }> =>
                line.kind === "accessory" && Boolean(line.conversion)
            )
            .map((line) => ({
              label: `Conversion · ${line.label}`,
              value: `${line.conversion!.transaction_quantity} ${line.transaction_unit_symbol} → ${line.conversion!.stock_quantity} ${line.base_unit_symbol ?? "stock"}`,
            })),
          {
            label: "Subtotal",
            value: draftGross ? <MoneyText value={draftGross} /> : "—",
          },
          ...(chargeAmounts?.serviceCharge
            ? [
                {
                  label: `Service charge ${plainPercent(serviceChargePercent ?? "")}%`,
                  value: <MoneyText value={chargeAmounts.serviceCharge} />,
                },
              ]
            : []),
          ...(chargeAmounts?.tip
            ? [
                {
                  label: "Tip",
                  value: <MoneyText value={chargeAmounts.tip} />,
                },
              ]
            : []),
          {
            label: "Total",
            value: draftNet ? <MoneyText value={draftNet} /> : "—",
          },
          {
            label: "Payment total",
            value: tenderTotal ? (
              <MoneyText value={tenderTotal} />
            ) : (
              "Check the payment amounts"
            ),
          },
          ...paymentReviewItems,
          {
            label: "Payment matches total",
            value:
              draftNet && tenderTotal && moneyEqual(draftNet, tenderTotal) ? (
                <Badge variant="secondary">Yes</Badge>
              ) : (
                <Badge variant="outline">Not yet</Badge>
              ),
          },
        ]
      }
      warning={
        !attemptedReview && !canPost ? (
          <p className="text-sm text-muted-foreground">
            {!periodId
              ? "Choose an open accounting period before completing the sale. "
              : null}
            {lines.length === 0
              ? "Add at least one line before completing the sale. "
              : null}
            {draftNet && tenderTotal && !moneyEqual(draftNet, tenderTotal)
              ? "Payment must match the total. "
              : null}
            {hasOnAccount && !partyId
              ? "Customer required for on-account sale."
              : null}
          </p>
        ) : undefined
      }
    />
  )
}
