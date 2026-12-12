import { useId, useState, type ReactNode } from "react"
import {
  Calendar03Icon,
  CoinsDollarIcon,
  DiscountTag01Icon,
  MoneyExchange01Icon,
  PercentIcon,
  Shield01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import {
  LineCardActionRow,
  LineCardRow,
  LineCardStatic,
  LineCardSummary,
  LineCardTile,
} from "@/components/line-card"
import { lineCardAmount } from "@/components/line-card-amount"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { PostingDateFields } from "@/components/posting-date-fields"
import { RecordFieldRow, RecordFieldSection } from "@/components/record-profile"
import { SectionTitle } from "@/components/workspace-heading"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleIndicator,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { Input } from "@/components/ui/input"
import {
  addMoney,
  formatMoney,
  moneyEqual,
  moneyPositive,
  plainPercent,
  subMoney,
  sumMoney,
  zeroMoney,
} from "@/lib/money"
import type { useTransactionDate } from "@/lib/use-transaction-date"
import { cn } from "@/lib/utils"

import type { CartLineFacts } from "./cart-line-facts"
import { cartLineSummary } from "./cart-line-summary"
import { salePaymentIcons } from "./checkout-payment"
import { SaleCustomerBalance } from "./sale-customer-balance"
import { lineAmount } from "./sale-lines"
import { salePaymentLabels, type SaleAppliedPayment } from "./sale-payments"
import { CartLineThumbnail, type CartLine } from "./sell-cart"
import { SellOrderHeading, type SellOrderTitle } from "./sell-cart-header"
import type { useMoreDetails } from "./use-more-details"
import type { useSaleAmounts } from "./use-sale-amounts"
import type { SaleDetails } from "./use-sale-details"
import type { SaleOrder } from "./use-sale-order"

type Choice = { value: string; label: string }

export type SellCheckoutBillProps = {
  orderTitle: SellOrderTitle
  lines: readonly CartLine[]
  facts: ReadonlyMap<string, CartLineFacts> | undefined
  images: ReadonlyMap<string, string> | undefined
  amounts: ReturnType<typeof useSaleAmounts>
  saleOrder: SaleOrder
  saleDetails: SaleDetails
  canOverridePrice: boolean
  /** The discount's field shows; until then the row says Add. */
  discountOpen: boolean
  onOpenDiscount: () => void
  customerId: string
  customerName: string | undefined
  onChangeCustomer: () => void
  warrantyOptions: readonly Choice[] | null
  moreDetails: ReturnType<typeof useMoreDetails>
  transactionDate: ReturnType<typeof useTransactionDate>
  periodId: string
  periodUnavailable: boolean
  onPeriodChange: (periodId: string) => void
  openPeriodOptions: Choice[]
  reviewPeriodLabel: string | undefined
  appliedPayments: readonly SaleAppliedPayment[]
  changeDue: string
  /** The sale is saved: the bill only tells what was sold and paid. */
  posted: boolean
  pending: boolean
}

/** A bill's plain line: what it is, and how much. */
function BillLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm text-muted-foreground">
      <span className="min-w-0">{label}</span>
      <span className="shrink-0 tabular-nums">{children}</span>
    </div>
  )
}

/**
 * The checkout's bill (owner decision, 11 Dec 2026): whose sale it is, what
 * is on it, and what changes the total. Every business shows the same bill;
 * a tip and a service charge come with tables, warranty terms with the shops
 * that give them. On a narrow page it folds into one row that opens on tap.
 */
export function SellCheckoutBill({
  orderTitle,
  lines,
  facts,
  images,
  amounts,
  saleOrder,
  saleDetails,
  canOverridePrice,
  discountOpen,
  onOpenDiscount,
  customerId,
  customerName,
  onChangeCustomer,
  warrantyOptions,
  moreDetails,
  transactionDate,
  periodId,
  periodUnavailable,
  onPeriodChange,
  openPeriodOptions,
  reviewPeriodLabel,
  appliedPayments,
  changeDue,
  posted,
  pending,
}: SellCheckoutBillProps) {
  const bodyId = useId()
  // Narrow pages: opens itself when something on it needs an answer.
  const [opened, setOpened] = useState<boolean | null>(null)
  const needsAnswer = moreDetails.moreDetailsExpanded || discountOpen
  const [neededAnswer, setNeededAnswer] = useState(needsAnswer)
  if (needsAnswer !== neededAnswer) {
    setNeededAnswer(needsAnswer)
    // Closed by hand earlier; a new question on it opens it again.
    if (needsAnswer) setOpened(null)
  }
  const open = opened ?? needsAnswer
  const {
    itemsNet,
    draftGross,
    draftNet,
    chargeAmounts,
    tipError,
    shopServiceChargePercent,
    serviceChargeOffered,
    discountError,
  } = amounts
  const { warrantyId, setWarrantyId } = saleDetails
  // What was saved is the sum of its payments; the draft may be re-priced.
  const total = posted
    ? sumMoney(appliedPayments.map((payment) => payment.amount))
    : draftNet
  const reduction =
    draftGross && itemsNet ? subMoney(draftGross, itemsNet) : zeroMoney()
  const totalText = total ? (
    <MoneyText value={total} />
  ) : discountError ? (
    "Fix the discount"
  ) : tipError ? (
    "Fix the tip"
  ) : (
    "Checking…"
  )
  const count = `${lines.length} ${lines.length === 1 ? "item" : "items"}`
  const service = saleOrder.tableService
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpened}
      render={<section aria-label="Bill" />}
      className={cn(
        "flex min-w-0 flex-col @3xl/page-frame:flex-1",
        posted && "hidden @3xl/page-frame:flex"
      )}
    >
      <CollapsibleTrigger
        aria-controls={bodyId}
        render={
          <RecordPanel
            variant="muted"
            padding="row"
            interactive
            spacing="compact"
            render={<button type="button" />}
            className="flex min-h-14 w-full items-center text-start @3xl/page-frame:hidden"
          />
        }
      >
        <span className="flex min-w-0 flex-1 flex-col">
          {/* Open, the bill below carries the order's own name. */}
          <span className="truncate font-medium">
            {open ? "Bill" : orderTitle.title}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {service && orderTitle.subtitle
              ? `${orderTitle.subtitle} · ${count}`
              : orderTitle.subtitle || count}
          </span>
        </span>
        <span className="shrink-0 font-medium tabular-nums">{totalText}</span>
        {/* Muted like the chevrons of the bill's own rows; the wrapper
            takes the colour, so the turn is set here. */}
        <span className="flex shrink-0 text-muted-foreground">
          <CollapsibleIndicator className={cn(open && "rotate-180")} />
        </span>
      </CollapsibleTrigger>
      <div
        id={bodyId}
        className={cn(
          "min-w-0 flex-1 flex-col gap-4 @max-3xl/page-frame:pt-4",
          open ? "flex" : "hidden @3xl/page-frame:flex"
        )}
      >
        {posted ? (
          <div className="flex min-w-0 flex-col">
            <SectionTitle>{orderTitle.title}</SectionTitle>
            {orderTitle.subtitle ? (
              <p className="truncate text-xs text-muted-foreground">
                {orderTitle.subtitle}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="ps-1">
            <SellOrderHeading {...orderTitle} />
          </div>
        )}
        <ul aria-label="Items on the bill" className="flex min-w-0 flex-col">
          {lines.map((line) => {
            const about = facts?.get(line.key)
            const { badge, details } = cartLineSummary(line, about)
            const amount = lineAmount(line)
            return (
              <LineCardStatic key={line.key}>
                <LineCardSummary
                  tile={
                    <LineCardTile badge={badge}>
                      <CartLineThumbnail
                        line={line}
                        icon={about?.icon}
                        imageId={
                          line.kind === "service"
                            ? undefined
                            : images?.get(line.variant_id)
                        }
                      />
                    </LineCardTile>
                  }
                  name={about?.title ?? line.label}
                  amount={amount ? lineCardAmount(amount) : "—"}
                  details={details}
                />
              </LineCardStatic>
            )
          })}
        </ul>
        <div className="mt-auto flex min-w-0 flex-col gap-4">
          {posted ? (
            <div className="flex min-w-0 flex-col">
              {appliedPayments.map((payment) => (
                <LineCardRow
                  key={payment.id}
                  icon={salePaymentIcons[payment.method]}
                  label={
                    payment.method === "cash" && payment.change
                      ? "Cash given"
                      : salePaymentLabels[payment.method]
                  }
                >
                  <MoneyText
                    value={
                      payment.change
                        ? addMoney(payment.amount, payment.change)
                        : payment.amount
                    }
                  />
                </LineCardRow>
              ))}
              {moneyPositive(changeDue) ? (
                <LineCardRow icon={MoneyExchange01Icon} label="Change">
                  <MoneyText value={changeDue} />
                </LineCardRow>
              ) : null}
            </div>
          ) : (
            <div className="flex min-w-0 flex-col">
              <LineCardActionRow
                icon={UserIcon}
                label="Customer"
                value={customerName ?? "Walk-in customer"}
                onClick={() => onChangeCustomer()}
              />
              {customerId ? (
                <div className="pb-3 text-xs text-muted-foreground">
                  <SaleCustomerBalance partyId={customerId} />
                </div>
              ) : null}
              <BillDiscount
                amounts={amounts}
                saleDetails={saleDetails}
                canOverridePrice={canOverridePrice}
                open={discountOpen}
                onOpen={onOpenDiscount}
              />
              {service ? (
                <BillCharges
                  saleOrder={saleOrder}
                  percent={
                    serviceChargeOffered ? shopServiceChargePercent : null
                  }
                  serviceCharge={chargeAmounts?.serviceCharge ?? null}
                  tipError={tipError}
                />
              ) : null}
              {warrantyOptions ? (
                <LineCardRow icon={Shield01Icon} label="Warranty" field>
                  <AppSelect
                    id="sell-warranty"
                    aria-label="Warranty terms"
                    value={warrantyId}
                    width="fit"
                    onChange={setWarrantyId}
                    placeholder="Default terms"
                    options={[...warrantyOptions]}
                  />
                </LineCardRow>
              ) : null}
              <LineCardActionRow
                icon={Calendar03Icon}
                label="More details"
                value={
                  moreDetails.moreDetailsExpanded
                    ? ""
                    : moreDetails.moreDetailsSummary
                }
                trailing="expand"
                aria-expanded={moreDetails.moreDetailsExpanded}
                onClick={() =>
                  moreDetails.setMoreDetailsOpen(
                    !moreDetails.moreDetailsExpanded
                  )
                }
              />
              {moreDetails.moreDetailsExpanded ? (
                <div className="flex min-w-0 flex-col gap-4 pb-4">
                  <PostingDateFields
                    date={transactionDate}
                    idPrefix="sell"
                    pending={pending}
                  />
                  <RecordFieldSection title="Other details">
                    <RecordFieldRow
                      label="Accounting period"
                      htmlFor="sell-period"
                    >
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
                        value={saleDetails.memo}
                        onChange={(event) =>
                          saleDetails.setMemo(event.target.value)
                        }
                        maxLength={500}
                        autoComplete="off"
                      />
                    </RecordFieldRow>
                  </RecordFieldSection>
                </div>
              ) : null}
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-2 border-t pt-4">
            <BillLine label="Subtotal">
              {draftGross ? <MoneyText value={draftGross} /> : "—"}
            </BillLine>
            {moneyPositive(reduction) ? (
              <BillLine label="Discount">−{formatMoney(reduction)}</BillLine>
            ) : null}
            {chargeAmounts?.serviceCharge ? (
              <BillLine
                label={`Service charge ${plainPercent(shopServiceChargePercent ?? "")}%`}
              >
                <MoneyText value={chargeAmounts.serviceCharge} />
              </BillLine>
            ) : null}
            {chargeAmounts?.tip ? (
              <BillLine label="Tip">
                <MoneyText value={chargeAmounts.tip} />
              </BillLine>
            ) : null}
            <div
              role="status"
              aria-label="Total"
              className="flex min-w-0 items-baseline justify-between gap-3"
            >
              <span className="text-sm font-medium">Total</span>
              <AmountFigure className="shrink-0">{totalText}</AmountFigure>
            </div>
          </div>
        </div>
      </div>
    </Collapsible>
  )
}

/** Discount: one row until it is used, then its field. */
function BillDiscount({
  amounts,
  saleDetails,
  canOverridePrice,
  open,
  onOpen,
}: {
  amounts: ReturnType<typeof useSaleAmounts>
  saleDetails: SaleDetails
  canOverridePrice: boolean
  open: boolean
  onOpen: () => void
}) {
  const { discountError, discountReasonShown, promotionRunning } = amounts
  const {
    discount,
    setDiscount,
    manualDiscountReason,
    setManualDiscountReason,
  } = saleDetails
  const used =
    open ||
    Boolean(discountError) ||
    discountReasonShown ||
    !moneyEqual(discount, zeroMoney())
  if (!used)
    return (
      <LineCardActionRow
        icon={DiscountTag01Icon}
        label="Discount"
        value="Add"
        trailing="expand"
        onClick={() => onOpen()}
      />
    )
  return (
    <>
      <LineCardRow icon={DiscountTag01Icon} label="Discount" field>
        <Input
          id="discount"
          aria-label="Manual discount"
          className="w-28 text-end"
          inputMode="decimal"
          aria-invalid={discountError ? true : undefined}
          aria-describedby={
            discountError ? "sell-discount-error" : "sell-discount-hint"
          }
          value={discount}
          onChange={(event) => setDiscount(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          autoComplete="off"
        />
      </LineCardRow>
      <div className="flex flex-col gap-2 pb-3">
        {discountError ? (
          <FieldError id="sell-discount-error" className="text-end">
            {discountError}
          </FieldError>
        ) : promotionRunning ? (
          <FieldDescription id="sell-discount-hint">
            {canOverridePrice
              ? "A promotion applies. A manual discount replaces it."
              : "A promotion applies, so you can't add a manual discount."}
          </FieldDescription>
        ) : null}
        {discountReasonShown ? (
          <Field>
            <FieldLabel htmlFor="manual-discount-reason">
              Promotion replacement reason
            </FieldLabel>
            <Input
              id="manual-discount-reason"
              value={manualDiscountReason}
              onChange={(event) => setManualDiscountReason(event.target.value)}
              maxLength={500}
              autoComplete="off"
            />
          </Field>
        ) : null}
      </div>
    </>
  )
}

/** A shop with tables: its service charge, when this order has one, and a tip. */
function BillCharges({
  saleOrder,
  percent,
  serviceCharge,
  tipError,
}: {
  saleOrder: SaleOrder
  /** The shop's rate when this order qualifies, else null. */
  percent: string | null
  /** The amount when it applies and is above zero. */
  serviceCharge: string | null
  tipError: string | null
}) {
  const { tip, setTip, serviceChargeRemoved, setServiceChargeRemoved } =
    saleOrder
  return (
    <>
      {percent ? (
        <LineCardRow
          icon={PercentIcon}
          label={`Service charge ${plainPercent(percent)}%`}
        >
          {!serviceChargeRemoved && serviceCharge ? (
            <MoneyText value={serviceCharge} />
          ) : (
            <span className="font-normal text-muted-foreground">Off</span>
          )}
          <Checkbox
            id="sell-service-charge"
            aria-label={`Service charge ${plainPercent(percent)}%`}
            className="ms-2"
            checked={!serviceChargeRemoved}
            onCheckedChange={(checked) => setServiceChargeRemoved(!checked)}
          />
        </LineCardRow>
      ) : null}
      <LineCardRow icon={CoinsDollarIcon} label="Tip" field>
        <Input
          id="sell-tip"
          aria-label="Tip"
          className="w-28 text-end"
          value={tip}
          inputMode="decimal"
          autoComplete="off"
          placeholder="Add"
          aria-invalid={tipError ? true : undefined}
          aria-describedby={tipError ? "sell-tip-error" : undefined}
          onChange={(event) => setTip(event.target.value)}
        />
      </LineCardRow>
      {tipError ? (
        <div className="pb-3 text-end">
          <FieldError id="sell-tip-error">{tipError}</FieldError>
        </div>
      ) : null}
    </>
  )
}
