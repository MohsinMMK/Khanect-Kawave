import { MoneyText } from "@/components/money-text"
import { addMoney, moneyPositive, zeroMoney } from "@/lib/money"
import { type SettlementDraft } from "@/lib/settlement"
import {
  salePaymentLabels,
  saleTillLabel,
  type SaleAppliedPayment,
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
}) {
  return discountError
    ? "Fix the manual discount under More details to complete the sale."
    : checkoutPending
      ? "Finish the current sale action before continuing."
      : canPost
        ? null
        : !periodId || periodUnavailable
          ? "Choose an open period under More details to continue."
          : !dateCanPost
            ? "Check the date under More details before continuing."
            : refreshingTills
              ? "Refreshing open tills…"
              : cashTillSelectionMissing
                ? "Choose a till above to continue."
                : hasOnAccount && !partyId
                  ? "Choose a customer for the on-account payment."
                  : !paymentReady
                    ? "Check the amount paid, cash handed over and card reference."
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
