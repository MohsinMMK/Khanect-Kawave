import type { Dispatch, SetStateAction } from "react"
import type { useMoreDetails } from "./use-more-details"
import type { useSaleAmounts } from "./use-sale-amounts"
import type { useSaleDetails } from "./use-sale-details"
import type { useSaleOrder } from "./use-sale-order"
import type { useSalePayment } from "./use-sale-payment"
import { PostingDateNotice } from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { MoneyText } from "@/components/money-text"
import { SectionTitle } from "@/components/workspace-heading"
import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useAuth } from "@/lib/auth"
import { moneyPositive } from "@/lib/money"
import { can } from "@/lib/permissions"
import { type SettlementDraft } from "@/lib/settlement"
import type { Party, SellCustomer } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import { useSalePosting } from "./use-sale-posting"
import { parseSaleGuests } from "./sale-lines"
import {
  SellCheckoutCustomer,
  SellMoreDetails,
  SellPostingReview,
} from "./sell-checkout-sections"
import { SaleChargeFields } from "./sale-charge-fields"
import { SaleSplitBill } from "./sale-split-bill"
import { SalePaymentFields } from "./sale-payment-fields"
import { salePaymentDraft, type SaleAppliedPayment } from "./sale-payments"

/** The review step: who buys, how they pay, and what will be posted. */
export function SellReviewStep({
  amounts,
  saleOrder,
  salePayment,
  paymentDraft,
  saleDetails,
  moreDetails,
  salePosting,
  user,
  canOverridePrice,
  lines,
  setLines,
  transactionDate,
  settlement,
  setSettlement,
  tenderTotal,
  zeroNet,
  hasOnAccount,
  paymentReviewItems,
  applyNextPayment,
  removePayment,
  sessions,
  savedTillMissing,
  requireTillSelection,
  onTillChosen,
  partyId,
  pendingPartyId,
  onCustomerChange,
  parties,
  customerOptions,
  periodId,
  periodUnavailable,
  onPeriodChange,
  openPeriodOptions,
  reviewPeriodLabel,
  warrantiesOn,
  warrantyPolicies,
  checkoutPending,
  canPost,
  postingErrorShown,
}: {
  amounts: ReturnType<typeof useSaleAmounts>
  saleOrder: ReturnType<typeof useSaleOrder>
  salePayment: ReturnType<typeof useSalePayment>
  paymentDraft: ReturnType<typeof salePaymentDraft>
  saleDetails: ReturnType<typeof useSaleDetails>
  moreDetails: ReturnType<typeof useMoreDetails>
  salePosting: ReturnType<typeof useSalePosting>
  user: ReturnType<typeof useAuth>["user"]
  canOverridePrice: boolean
  lines: CartLine[]
  setLines: Dispatch<SetStateAction<CartLine[]>>
  transactionDate: ReturnType<typeof useTransactionDate>
  settlement: SettlementDraft
  setSettlement: (next: SettlementDraft) => void
  tenderTotal: string | null
  zeroNet: boolean
  hasOnAccount: boolean
  paymentReviewItems: Parameters<
    typeof SellPostingReview
  >[0]["paymentReviewItems"]
  applyNextPayment: () => void
  removePayment: (payment: SaleAppliedPayment) => void
  sessions: Parameters<typeof SalePaymentFields>[0]["sessions"]
  savedTillMissing: boolean
  requireTillSelection: boolean
  onTillChosen: () => void
  partyId: string
  pendingPartyId: string | null
  onCustomerChange: (partyId: string) => void
  parties: (SellCustomer | Party)[]
  customerOptions: { value: string; label: string }[]
  periodId: string
  periodUnavailable: boolean
  onPeriodChange: (periodId: string) => void
  openPeriodOptions: { value: string; label: string }[]
  reviewPeriodLabel: string | undefined
  warrantiesOn: boolean
  warrantyPolicies: Parameters<typeof SellMoreDetails>[0]["warrantyPolicies"]
  checkoutPending: boolean
  canPost: boolean
  postingErrorShown: boolean
}) {
  const {
    itemsNet,
    draftGross,
    draftNet,
    chargeAmounts,
    tipError,
    shopServiceChargePercent,
    serviceChargeOffered,
    promotionRunning,
    discountError,
    discountReasonShown,
  } = amounts
  const {
    tableService,
    orderType,
    guests,
    tip,
    setTip,
    serviceChargeRemoved,
    setServiceChargeRemoved,
  } = saleOrder
  const {
    paymentMethod,
    setPaymentMethod,
    setNextPaymentAmount,
    cashReceived,
    setCashReceived,
    appliedPayments,
  } = salePayment
  const { remainingBalance, nextAmount, canApplyPayment } = paymentDraft
  const {
    warrantyId,
    setWarrantyId,
    discount,
    setDiscount,
    manualDiscountReason,
    setManualDiscountReason,
    memo,
    setMemo,
    creditOverrideReason,
    setCreditOverrideReason,
  } = saleDetails
  const { setMoreDetailsOpen, moreDetailsExpanded, moreDetailsSummary } =
    moreDetails
  const { uncertain, attemptedReview } = salePosting
  return (
    <section className="flex flex-col gap-4">
      {!attemptedReview ? <PostingDateNotice date={transactionDate} /> : null}
      {uncertain ? (
        <Alert variant="warning">
          <AlertTitle>We couldn’t confirm the sale was saved</AlertTitle>
          <AlertDescription>
            The sale may already be saved. Keep this review open and try again
            to get its receipt — it won’t be saved twice. Items and payment stay
            locked until the result is confirmed.
          </AlertDescription>
        </Alert>
      ) : null}
      <header className="flex flex-col gap-1">
        <SectionTitle>Payment</SectionTitle>
        <p className="text-sm text-muted-foreground">
          Payments must add up to the total. For card payments enter the
          terminal reference, never the card number.
        </p>
      </header>
      {tableService ? (
        <SaleChargeFields
          itemsNet={itemsNet}
          serviceChargePercent={
            serviceChargeOffered ? shopServiceChargePercent : null
          }
          serviceChargeOn={!serviceChargeRemoved}
          onServiceChargeChange={(on) => setServiceChargeRemoved(!on)}
          serviceCharge={chargeAmounts?.serviceCharge ?? null}
          tip={tip}
          onTipChange={setTip}
          tipError={tipError}
          disabled={checkoutPending || uncertain}
        />
      ) : null}
      <div className="flex items-center justify-between gap-4 border-b pb-3 text-lg font-medium">
        <span>Amount due</span>
        {draftNet ? (
          <MoneyText value={draftNet} />
        ) : discountError ? (
          "Fix the manual discount."
        ) : tipError ? (
          "Fix the tip."
        ) : (
          "Checking total…"
        )}
      </div>

      <SellCheckoutCustomer
        customerId={pendingPartyId ?? partyId}
        refreshing={pendingPartyId !== null}
        pending={checkoutPending}
        onCustomerChange={(value) => onCustomerChange(value ?? "")}
        parties={parties}
        canAddCustomer={can(user, "party_write")}
        lines={lines}
        onConfirmPrice={(key) =>
          setLines((current) =>
            current.map((item) =>
              item.key === key
                ? {
                    ...item,
                    price_needs_confirmation: false,
                  }
                : item
            )
          )
        }
      />
      {savedTillMissing ? (
        <Alert variant="warning">
          <AlertTitle>Choose an open till</AlertTitle>
          <AlertDescription>
            The saved till is closed or unavailable. Choose an open till, or
            replace the cash payment.
          </AlertDescription>
        </Alert>
      ) : null}
      {zeroNet ? (
        <p className="text-sm text-foreground/80">
          Discount covers the full sale. No payment is needed.
        </p>
      ) : null}
      {tableService &&
      draftNet &&
      remainingBalance &&
      moneyPositive(remainingBalance) ? (
        <SaleSplitBill
          key={`${draftNet}:${lines.map((line) => line.key).join(",")}`}
          amountDue={draftNet}
          remaining={remainingBalance}
          lines={lines}
          guests={orderType === "dine_in" ? parseSaleGuests(guests) : null}
          onUse={setNextPaymentAmount}
          disabled={checkoutPending || uncertain}
        />
      ) : null}
      {!zeroNet || appliedPayments.length > 0 ? (
        <SalePaymentFields
          totalError={discountError}
          value={settlement}
          onChange={(next) => {
            if (next.cash_session_id !== settlement.cash_session_id)
              onTillChosen()
            setSettlement(next)
          }}
          method={paymentMethod}
          onMethodChange={(method) => {
            setPaymentMethod(method)
            setNextPaymentAmount(null)
            setCashReceived("")
          }}
          amount={nextAmount}
          onAmountChange={setNextPaymentAmount}
          remaining={remainingBalance}
          canApply={canApplyPayment}
          onApply={applyNextPayment}
          appliedPayments={appliedPayments}
          onRemove={removePayment}
          received={cashReceived}
          onReceivedChange={setCashReceived}
          sessions={sessions}
          requireTillSelection={requireTillSelection}
        />
      ) : null}
      <SellMoreDetails
        open={moreDetailsExpanded}
        onOpenChange={setMoreDetailsOpen}
        summary={moreDetailsSummary}
        warrantiesOn={warrantiesOn}
        warrantyPolicies={warrantyPolicies}
        warrantyId={warrantyId}
        onWarrantyChange={setWarrantyId}
        discount={discount}
        onDiscountChange={setDiscount}
        discountError={discountError}
        promotionRunning={promotionRunning}
        canOverridePrice={canOverridePrice}
        discountReasonShown={discountReasonShown}
        manualDiscountReason={manualDiscountReason}
        onManualDiscountReasonChange={setManualDiscountReason}
        creditOverrideShown={hasOnAccount && user?.role === "owner"}
        creditOverrideReason={creditOverrideReason}
        onCreditOverrideReasonChange={setCreditOverrideReason}
        transactionDate={transactionDate}
        pending={checkoutPending}
        periodUnavailable={periodUnavailable}
        periodId={periodId}
        onPeriodChange={onPeriodChange}
        openPeriodOptions={openPeriodOptions}
        reviewPeriodLabel={reviewPeriodLabel}
        memo={memo}
        onMemoChange={setMemo}
      />
      <SellPostingReview
        attemptedReview={attemptedReview}
        reviewDate={transactionDate.reviewDate}
        openPeriodOptions={openPeriodOptions}
        periodId={periodId}
        reviewPeriodLabel={reviewPeriodLabel}
        customerOptions={customerOptions}
        partyId={partyId}
        lines={lines}
        draftGross={draftGross}
        chargeAmounts={chargeAmounts}
        serviceChargePercent={shopServiceChargePercent}
        draftNet={draftNet}
        tenderTotal={tenderTotal}
        paymentReviewItems={paymentReviewItems}
        canPost={canPost}
        hasOnAccount={hasOnAccount}
      />
      {!uncertain && postingErrorShown && salePosting.error ? (
        <ErrorAlert error={salePosting.error} />
      ) : null}
      <p className="text-xs text-muted-foreground">
        If the connection drops, keep this sale open and try again — it won’t be
        saved twice.
      </p>
    </section>
  )
}
