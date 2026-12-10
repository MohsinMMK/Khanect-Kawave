import type { ComponentProps, ReactNode } from "react"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { PostingDateFields } from "@/components/posting-date-fields"
import { PostingReview } from "@/components/posting-review"
import { RecordFieldRow, RecordFieldSection } from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { FieldDescription, FieldError, FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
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

/**
 * The checkout's optional details: warranty, manual discount, the reasons
 * that need one, the posting date, the accounting period and the memo.
 */
export function SellMoreDetails({
  open,
  onOpenChange,
  summary,
  warrantiesOn,
  warrantyPolicies,
  warrantyId,
  onWarrantyChange,
  discount,
  onDiscountChange,
  discountError,
  promotionRunning,
  canOverridePrice,
  discountReasonShown,
  manualDiscountReason,
  onManualDiscountReasonChange,
  creditOverrideShown,
  creditOverrideReason,
  onCreditOverrideReasonChange,
  transactionDate,
  pending,
  periodUnavailable,
  periodId,
  onPeriodChange,
  openPeriodOptions,
  reviewPeriodLabel,
  memo,
  onMemoChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Shown beside the closed trigger: the posting date and period. */
  summary: string
  warrantiesOn: boolean
  warrantyPolicies: readonly { id: string; name: string }[] | undefined
  warrantyId: string
  onWarrantyChange: (warrantyId: string) => void
  discount: string
  onDiscountChange: (discount: string) => void
  discountError: string | null
  promotionRunning: boolean
  canOverridePrice: boolean
  discountReasonShown: boolean
  manualDiscountReason: string
  onManualDiscountReasonChange: (reason: string) => void
  creditOverrideShown: boolean
  creditOverrideReason: string
  onCreditOverrideReasonChange: (reason: string) => void
  transactionDate: ComponentProps<typeof PostingDateFields>["date"]
  pending: boolean
  periodUnavailable: boolean
  periodId: string
  onPeriodChange: (periodId: string) => void
  openPeriodOptions: Choice[]
  reviewPeriodLabel: string | undefined
  memo: string
  onMemoChange: (memo: string) => void
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <div className="flex flex-wrap items-center gap-x-2">
        <CollapsibleTrigger
          render={<Button type="button" variant="ghost" size="sm" />}
        >
          More details
        </CollapsibleTrigger>
        {!open ? (
          <span className="text-sm text-muted-foreground">{summary}</span>
        ) : null}
      </div>
      <CollapsibleContent className="mt-3">
        <RecordFieldSection title="Sale details">
          {warrantiesOn ? (
            <RecordFieldRow label="Warranty terms" htmlFor="sell-warranty">
              <AppSelect
                id="sell-warranty"
                value={warrantyId}
                onChange={onWarrantyChange}
                placeholder="Default warranty terms"
                options={(warrantyPolicies ?? []).map((policy) => ({
                  value: policy.id,
                  label: policy.name,
                }))}
              />
              <FieldDescription>Saved with the sale.</FieldDescription>
            </RecordFieldRow>
          ) : null}
          <RecordFieldRow
            label="Manual discount"
            htmlFor="discount"
            invalid={Boolean(discountError)}
          >
            <Input
              id="discount"
              inputMode="decimal"
              aria-invalid={Boolean(discountError)}
              aria-describedby={
                discountError ? "sell-discount-error" : undefined
              }
              value={discount}
              onChange={(event) => onDiscountChange(event.target.value)}
              autoComplete="off"
            />
            <FieldDescription>
              {!promotionRunning
                ? "A manual discount replaces automatic promotions."
                : canOverridePrice
                  ? "A promotion applies. A manual discount replaces it."
                  : "A promotion applies, so you can't add a manual discount."}
            </FieldDescription>
            {discountError ? (
              <FieldError id="sell-discount-error">{discountError}</FieldError>
            ) : null}
          </RecordFieldRow>
          {discountReasonShown ? (
            <RecordFieldRow
              label="Promotion replacement reason"
              htmlFor="manual-discount-reason"
            >
              <Input
                id="manual-discount-reason"
                value={manualDiscountReason}
                onChange={(event) =>
                  onManualDiscountReasonChange(event.target.value)
                }
                maxLength={500}
                autoComplete="off"
              />
              <FieldDescription>
                Required to replace the promotion.
              </FieldDescription>
            </RecordFieldRow>
          ) : null}
          {creditOverrideShown ? (
            <RecordFieldRow
              label="Reason for extra credit"
              htmlFor="sale-credit-override"
            >
              <Input
                id="sale-credit-override"
                value={creditOverrideReason}
                onChange={(event) =>
                  onCreditOverrideReasonChange(event.target.value)
                }
                maxLength={500}
                autoComplete="off"
              />
              <FieldDescription>
                Leave blank normally. Needed only when the owner allows an
                on-account sale above the customer’s limit.
              </FieldDescription>
            </RecordFieldRow>
          ) : null}
        </RecordFieldSection>
        <div className="mt-4">
          <PostingDateFields
            date={transactionDate}
            idPrefix="sell"
            pending={pending}
          />
        </div>
        <div className="mt-4">
          <RecordFieldSection title="Other details">
            <RecordFieldRow label="Accounting period" htmlFor="sell-period">
              <AppSelect
                id="sell-period"
                value={periodUnavailable ? "" : periodId}
                onChange={onPeriodChange}
                placeholder="Open period"
                options={openPeriodOptions}
              />
              {periodUnavailable ? (
                <FieldDescription>
                  {reviewPeriodLabel
                    ? `Chosen accounting period: ${reviewPeriodLabel}. It is unavailable; choose another period to continue.`
                    : "The chosen accounting period is no longer open; choose another period to continue."}
                </FieldDescription>
              ) : null}
            </RecordFieldRow>
            <RecordFieldRow label="Memo" htmlFor="sale-memo">
              <Input
                id="sale-memo"
                value={memo}
                onChange={(event) => onMemoChange(event.target.value)}
                maxLength={500}
                autoComplete="off"
              />
            </RecordFieldRow>
          </RecordFieldSection>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
