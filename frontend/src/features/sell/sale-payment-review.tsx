import { MoneyText } from "@/components/money-text"
import { addMoney, moneyPositive, zeroMoney } from "@/lib/money"
import { type SettlementDraft } from "@/lib/settlement"
import {
  salePaymentLabels,
  saleTillLabel,
  type SaleAppliedPayment,
  type SalePaymentMethod,
} from "./sale-payments"

/** Why the sale cannot be completed yet, or null when it can. */
export function saleBlockedReason({
  discountError,
  checkoutPending,
  canPost,
  periodId,
  periodUnavailable,
  dateCanPost,
  refreshingTills,
  cashTillSelectionMissing,
  hasOnAccount,
  partyId,
  paymentReady,
  checkingTotal,
  paymentMethod,
  terminalReference,
  stillToPay,
}: {
  discountError: boolean
  checkoutPending: boolean
  canPost: boolean
  periodId: string
  periodUnavailable: boolean
  dateCanPost: boolean
  refreshingTills: boolean
  cashTillSelectionMissing: boolean
  hasOnAccount: boolean
  partyId: string
  paymentReady: boolean
  checkingTotal: boolean
  paymentMethod: SalePaymentMethod
  terminalReference: string
  /** Something is left to pay, so the typed payment matters. */
  stillToPay: boolean
}) {
  const payment =
    stillToPay && paymentMethod === "card" && !terminalReference.trim()
      ? "Enter the terminal reference to continue."
      : stillToPay && paymentMethod === "cash"
        ? "Check the amount and the cash given."
        : "Check the amount paid and the card reference."

  return discountError
    ? "Fix the discount on the bill to complete the sale."
    : checkoutPending
      ? "Finish the current sale action before continuing."
      : canPost
        ? null
        : !periodId || periodUnavailable
          ? "Choose an open period under More details on the bill."
          : !dateCanPost
            ? "Check the date under More details on the bill."
            : refreshingTills
              ? "Refreshing open tills…"
              : cashTillSelectionMissing
                ? "Choose a till above to continue."
                : hasOnAccount && !partyId
                  ? "Choose a customer for the on-account payment."
                  : !paymentReady
                    ? payment
                    : checkingTotal
                      ? "Checking the sale total…"
                      : "Check the items and match payments to the amount due before continuing."
}

/** The payments as the review lists them, with the change to give. */
export function salePaymentReviewItems({
  appliedPayments,
  pendingPayment,
  selectedTill,
  settlement,
}: {
  appliedPayments: SaleAppliedPayment[]
  pendingPayment: Omit<SaleAppliedPayment, "id"> | null
  selectedTill: Parameters<typeof saleTillLabel>[0] | undefined
  settlement: SettlementDraft
}) {
  const reviewPayments: Omit<SaleAppliedPayment, "id">[] = pendingPayment
    ? [...appliedPayments, pendingPayment]
    : appliedPayments
  const reviewChangeDue = reviewPayments.reduce(
    (total, payment) => addMoney(total, payment.change ?? zeroMoney()),
    zeroMoney()
  )
  return [
    ...reviewPayments.map((payment, index) => ({
      label: `Payment ${index + 1} · ${salePaymentLabels[payment.method]}`,
      value: (
        <>
          <MoneyText value={payment.amount} />
          {payment.method === "cash"
            ? ` · ${selectedTill ? saleTillLabel(selectedTill) : settlement.cash_session_id ? "Selected till unavailable" : "No till selected"}`
            : payment.method === "card" && settlement.terminal_reference.trim()
              ? ` · ${settlement.terminal_reference.trim()}`
              : ""}
        </>
      ),
    })),
    ...(moneyPositive(reviewChangeDue)
      ? [{ label: "Change", value: <MoneyText value={reviewChangeDue} /> }]
      : []),
  ]
}
