import { useState, type ReactNode, type Ref } from "react"

import { PauseIcon } from "@hugeicons/core-free-icons"

import { PostingDateNotice } from "@/components/posting-date-fields"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert } from "@/components/query-state"
import { StepBar } from "@/components/step-bar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  formatMoney,
  moneyAtLeast,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import type { SettlementDraft } from "@/lib/settlement"
import { shopCurrency } from "@/lib/shop-location"
import type {
  CashSessionView,
  DocumentView,
  Party,
  SellCustomer,
} from "@/lib/types"

import { CheckoutAmountStep, CheckoutSettledStep } from "./checkout-amount-step"
import { CheckoutCustomerStep } from "./checkout-customer-step"
import { CheckoutDoneStep } from "./checkout-done-step"
import { CheckoutPaymentStep } from "./checkout-payment-step"
import {
  CHECKOUT_STAGES,
  CHECKOUT_STEPS,
  type CheckoutStage,
} from "./checkout-steps"
import { parseSaleGuests } from "./sale-lines"
import type {
  salePaymentDraft,
  SaleAppliedPayment,
  SalePaymentMethod,
} from "./sale-payments"
import { SaleSplitBill } from "./sale-split-bill"
import { saleHoldDisabled, saleHoldLabel, type SellHold } from "./sale-hold"
import { SellHoldButton } from "./sell-cart-bar"
import type { CartLine } from "./sell-cart"
import {
  SellCheckoutBill,
  type SellCheckoutBillProps,
} from "./sell-checkout-bill"
import { SellCheckoutPage, type CheckoutAction } from "./sell-checkout-page"
import type { useSalePosting } from "./use-sale-posting"
import type { SalePayment } from "./use-sale-payment"

/**
 * Taking payment for a sale (owner decision, 11 Dec 2026): the bill on the
 * left and one question at a time on the right, until the sale is done. The
 * Sell workspace owns every value; this only asks for them.
 */
export function SellCheckout({
  open,
  frameRef,
  stage,
  settled,
  onStage,
  onBack,
  actions,
  alerts,
  bill,
  hold,
  salePosting,
  postingErrorShown,
  salePayment,
  paymentDraft,
  settlement,
  onSettlementChange,
  hasOnAccount,
  sessions,
  savedTillMissing,
  requireTillSelection,
  onRemovePayment,
  onAddPayment,
  onComplete,
  canPost,
  blockedReason,
  confirmLine,
  onCustomer,
  pendingPartyId,
  parties,
  canAddCustomer,
  creditReason,
  postedSale,
  changeDue,
  onStartAnother,
}: {
  open: boolean
  frameRef?: Ref<HTMLElement>
  stage: CheckoutStage
  /** Nothing is left to pay. */
  settled: boolean
  onStage: (stage: CheckoutStage) => void
  onBack: () => void
  /** The ⋯ menu's actions, after Hold. */
  actions: readonly CheckoutAction[]
  /** What the seller must know first, above the question. */
  alerts: ReactNode
  bill: Omit<SellCheckoutBillProps, "posted" | "onChangeCustomer" | "changeDue">
  hold: SellHold
  salePosting: ReturnType<typeof useSalePosting>
  postingErrorShown: boolean
  salePayment: SalePayment
  paymentDraft: ReturnType<typeof salePaymentDraft>
  settlement: SettlementDraft
  onSettlementChange: (next: SettlementDraft) => void
  hasOnAccount: boolean
  sessions: readonly CashSessionView[]
  savedTillMissing: boolean
  requireTillSelection: boolean
  onRemovePayment: (payment: SaleAppliedPayment) => void
  /** Adds the typed payment to the sale, leaving the rest to pay. */
  onAddPayment: () => void
  onComplete: () => void
  canPost: boolean
  blockedReason: string | null
  confirmLine: (key: string) => void
  /** Chooses a customer; resolves to whether the sale now has it. */
  onCustomer: (partyId: string) => Promise<boolean>
  pendingPartyId: string | null
  parties: readonly (Party | SellCustomer)[]
  canAddCustomer: boolean
  creditReason: { value: string; onChange: (reason: string) => void } | null
  postedSale: DocumentView | null
  changeDue: string
  onStartAnother: () => void
}) {
  // The seller asked to split, so the amount of each payment can be changed.
  const [splitting, setSplitting] = useState(false)
  const {
    paymentMethod,
    setPaymentMethod,
    nextPaymentAmount,
    setNextPaymentAmount,
    cashReceived,
    setCashReceived,
    appliedPayments,
  } = salePayment
  const { remainingBalance, nextAmount, canApplyPayment } = paymentDraft
  const { lines, saleOrder, amounts, pending, customerId, customerName } = bill
  const { draftNet } = amounts
  const { uncertain } = salePosting
  const asking = settled && stage !== "customer" ? "settled" : stage
  const partPaid = appliedPayments.length > 0
  const splits =
    draftNet !== null &&
    remainingBalance !== null &&
    moneyPositive(remainingBalance)
  // A payment smaller than what is left is added; the sale completes with
  // the one that covers the rest.
  const part =
    !uncertain &&
    asking === "amount" &&
    remainingBalance !== null &&
    moneyPositive(nextAmount) &&
    !moneyEqual(nextAmount, remainingBalance) &&
    moneyAtLeast(remainingBalance, nextAmount)

  function chooseMethod(method: SalePaymentMethod) {
    setPaymentMethod(method)
    setCashReceived("")
    // A share already asked for (split, or a table's share) is kept: the
    // question above named it. Anything else pays what is left.
    const share =
      nextPaymentAmount !== null &&
      remainingBalance !== null &&
      moneyPositive(nextPaymentAmount) &&
      !moneyAtLeast(nextPaymentAmount, remainingBalance)
    if (!splitting && !share) setNextPaymentAmount(null)
    // An on-account sale is someone's debt, so it needs their name first.
    onStage(method === "on_account" && !customerId ? "customer" : "amount")
  }

  async function chooseCustomer(partyId: string) {
    const onAccount = paymentMethod === "on_account"
    if (!partyId && onAccount) {
      setPaymentMethod("cash")
      setCashReceived("")
    }
    if (partyId !== customerId || pendingPartyId !== null) {
      if (!(await onCustomer(partyId))) return
    }
    onStage(partyId && onAccount ? "amount" : "payment")
  }

  // Why a part payment cannot be added yet; the fields never show it as wrong
  // before the seller tries.
  const partBlocked =
    part && !canApplyPayment && !pending
      ? paymentMethod === "card" && !settlement.terminal_reference.trim()
        ? "Enter the terminal reference to add this payment."
        : paymentMethod === "cash" && cashReceived.trim()
          ? "The cash given is less than this payment."
          : null
      : null
  const overpaid =
    remainingBalance !== null &&
    moneyPositive(subMoney(zeroMoney(), remainingBalance))
      ? subMoney(zeroMoney(), remainingBalance)
      : null
  const showBlockedReason = Boolean(
    blockedReason && !salePosting.isPending && !uncertain
  )
  const total = draftNet
  const footer = postedSale ? (
    <Button
      type="button"
      size="bar"
      className="w-full"
      disabled={pending}
      onClick={() => onStartAnother()}
    >
      New sale
    </Button>
  ) : hold.held.uncertain ? (
    <SellHoldButton {...hold} variant="outline" />
  ) : part ? (
    <div className="flex flex-col gap-2">
      {partBlocked ? (
        <p
          id="sell-part-blocked"
          role="status"
          className="text-center text-sm text-muted-foreground"
        >
          {partBlocked}
        </p>
      ) : null}
      <Button
        type="button"
        size="bar"
        className="w-full"
        disabled={pending || !canApplyPayment}
        aria-describedby={partBlocked ? "sell-part-blocked" : undefined}
        onClick={() => {
          onAddPayment()
          setSplitting(false)
          onStage("payment")
        }}
      >
        Add payment
        <span aria-hidden="true">
          · {formatMoney(parseStaffMoney(nextAmount) ?? nextAmount)}
        </span>
      </Button>
    </div>
  ) : asking === "amount" || asking === "settled" || uncertain ? (
    <div className="flex flex-col gap-2">
      {showBlockedReason ? (
        <p
          id="sell-review-blocked"
          role="status"
          className="text-center text-sm text-muted-foreground"
        >
          {blockedReason}
        </p>
      ) : null}
      <Button
        type="button"
        size="bar"
        className="w-full"
        disabled={
          salePosting.isPending || (!uncertain && (pending || !canPost))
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
          <>
            Complete sale
            {total && moneyPositive(total) ? (
              <span aria-hidden="true">· {formatMoney(total)}</span>
            ) : null}
          </>
        )}
      </Button>
    </div>
  ) : undefined

  return (
    <SellCheckoutPage
      open={open}
      label={postedSale ? "Sale complete" : "Checkout"}
      pending={pending}
      frameRef={frameRef}
      onBack={postedSale ? undefined : onBack}
      backDisabled={pending}
      actions={
        postedSale
          ? []
          : [
              {
                label: saleHoldLabel(hold),
                icon: PauseIcon,
                disabled: saleHoldDisabled(hold),
                onSelect: hold.onHold,
              },
              ...actions,
            ]
      }
      steps={
        <StepBar
          label="Checkout steps"
          steps={CHECKOUT_STEPS}
          current={
            postedSale ? "done" : asking === "settled" ? "amount" : asking
          }
          complete={Boolean(postedSale)}
          disabled={pending}
          onStep={(id) => {
            const next = CHECKOUT_STAGES.find((option) => option === id)
            if (next) onStage(next)
          }}
        />
      }
      bill={
        <fieldset
          disabled={pending}
          className="flex min-w-0 flex-col @3xl/page-frame:flex-1"
        >
          <SellCheckoutBill
            {...bill}
            posted={Boolean(postedSale)}
            changeDue={changeDue}
            onChangeCustomer={() => onStage("customer")}
          />
        </fieldset>
      }
      footer={footer}
    >
      {postedSale ? (
        <CheckoutDoneStep
          sale={postedSale}
          customerName={customerName}
          changeDue={changeDue}
        />
      ) : (
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-4 empty:hidden">
            {alerts}
            {uncertain ? (
              <Alert variant="warning">
                <AlertTitle>We couldn’t confirm the sale was saved</AlertTitle>
                <AlertDescription>
                  The sale may already be saved. Keep this page open and try
                  again to get its receipt — it won’t be saved twice. Items and
                  payment stay locked until the result is confirmed.
                </AlertDescription>
              </Alert>
            ) : null}
            <PriceConfirmAlert lines={lines} onConfirm={confirmLine} />
            {savedTillMissing ? (
              <Alert variant="warning">
                <AlertTitle>Choose an open till</AlertTitle>
                <AlertDescription>
                  The saved till is closed or unavailable. Choose an open till,
                  or replace the cash payment.
                </AlertDescription>
              </Alert>
            ) : null}
            {!uncertain && postingErrorShown && salePosting.error ? (
              <ErrorAlert error={salePosting.error} />
            ) : null}
          </div>
          {asking === "customer" ? (
            <CheckoutCustomerStep
              customerId={pendingPartyId ?? customerId}
              refreshing={pendingPartyId !== null}
              onAccount={paymentMethod === "on_account"}
              parties={parties}
              canAddCustomer={canAddCustomer}
              onChoose={(partyId) => void chooseCustomer(partyId)}
            />
          ) : asking === "payment" ? (
            <CheckoutPaymentStep
              method={paymentMethod}
              sharePaying={
                nextPaymentAmount && moneyPositive(nextPaymentAmount)
                  ? nextPaymentAmount
                  : null
              }
              partPaid={partPaid}
              splitting={splitting}
              canSplit={!saleOrder.tableService && splits}
              customerName={customerId ? customerName : undefined}
              onChoose={chooseMethod}
              onSplit={(next) => {
                setSplitting(next)
                if (!next) setNextPaymentAmount(null)
              }}
            />
          ) : asking === "settled" ? (
            <CheckoutSettledStep
              overpaid={overpaid}
              settlement={settlement}
              onSettlementChange={onSettlementChange}
              sessions={sessions}
              requireTillSelection={requireTillSelection}
              appliedPayments={appliedPayments}
              onRemovePayment={onRemovePayment}
              creditReason={creditReason}
              onAccount={hasOnAccount}
              changeDue={changeDue}
            />
          ) : (
            <CheckoutAmountStep
              settlement={settlement}
              onSettlementChange={onSettlementChange}
              sessions={sessions}
              requireTillSelection={requireTillSelection}
              appliedPayments={appliedPayments}
              onRemovePayment={onRemovePayment}
              creditReason={creditReason}
              method={paymentMethod}
              onPayAnotherWay={() => onStage("payment")}
              amount={nextAmount}
              amountEditable={
                splitting || partPaid || nextPaymentAmount !== null
              }
              onAmountChange={setNextPaymentAmount}
              remaining={remainingBalance}
              received={cashReceived}
              onReceivedChange={setCashReceived}
              partyId={customerId}
              customerName={customerName}
              onChooseCustomer={() => onStage("customer")}
            />
          )}
          {/* Kept while its share is being paid, so it remembers which
              items are already paid for. */}
          {saleOrder.tableService && splits ? (
            <div hidden={asking !== "payment"}>
              <SaleSplitBill
                key={`${draftNet}:${lines.map((line: CartLine) => line.key).join(",")}`}
                amountDue={draftNet}
                remaining={remainingBalance}
                lines={lines}
                guests={
                  saleOrder.orderType === "dine_in"
                    ? parseSaleGuests(saleOrder.guests)
                    : null
                }
                onUse={(amount) => {
                  setNextPaymentAmount(amount)
                  setSplitting(true)
                }}
                disabled={pending || uncertain}
              />
            </div>
          ) : null}
          {uncertain && salePosting.attemptedReview ? (
            <PostingReview items={salePosting.attemptedReview} />
          ) : null}
          {(asking === "amount" || asking === "settled") &&
          !salePosting.attemptedReview ? (
            <div className="flex flex-col gap-2">
              <PostingDateNotice date={bill.transactionDate} />
              {/* The bill is folded on a narrow page, and the date and
                  period must stay in sight (owner decision D2). */}
              <p className="text-xs text-muted-foreground @3xl/page-frame:hidden">
                {bill.moreDetails.moreDetailsSummary}
              </p>
            </div>
          ) : null}
        </fieldset>
      )}
    </SellCheckoutPage>
  )
}

/** Prices a customer change left for staff to accept. */
function PriceConfirmAlert({
  lines,
  onConfirm,
}: {
  lines: readonly CartLine[]
  onConfirm: (key: string) => void
}) {
  const waiting = lines.filter((line) => line.price_needs_confirmation)
  if (!waiting.length) return null
  return (
    <Alert variant="warning" layout="stacked">
      <AlertTitle>Price needs confirmation</AlertTitle>
      <AlertDescription>
        Check prices you changed or entered when no saved price was available.
        Confirm each amount before completing the sale.
      </AlertDescription>
      {waiting.map((line) => (
        <Button
          key={line.key}
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => onConfirm(line.key)}
        >
          Confirm {line.label} at {shopCurrency()} {line.unit_price}
        </Button>
      ))}
    </Alert>
  )
}
