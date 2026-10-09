import { addMoney, moneyPositive, parseStaffMoney, subMoney } from "@/lib/money"
import { settlementsDraftTotal, type SettlementDraft } from "@/lib/settlement"

export type SalePaymentMethod = "cash" | "card" | "bank" | "on_account"

export type SaleAppliedPayment = {
  id: number
  method: SalePaymentMethod
  amount: string
}

export const salePaymentLabels: Record<SalePaymentMethod, string> = {
  cash: "Cash",
  card: "Card terminal",
  bank: "Bank transfer",
  on_account: "On account",
}

export function remainingSaleBalance(
  net: string | null,
  draft: SettlementDraft
): string | null {
  const total = settlementsDraftTotal(draft, true)
  return net && total ? subMoney(net, total) : null
}

/** Add to the existing aggregate, retaining the one terminal reference and till. */
export function applySalePayment(
  draft: SettlementDraft,
  method: SalePaymentMethod,
  rawAmount: string
): SettlementDraft | null {
  const amount = parseStaffMoney(rawAmount)
  const previous = parseStaffMoney(draft[method] || "0.00")
  if (!amount || !moneyPositive(amount) || !previous) return null
  return { ...draft, [method]: addMoney(previous, amount) }
}

/** Received cash is local only; a negative result means more cash is needed. */
export function saleCashChange(
  received: string,
  cashAmount: string
): string | null {
  const canonicalReceived = parseStaffMoney(received)
  const canonicalAmount = parseStaffMoney(cashAmount || "0.00")
  if (
    !canonicalReceived ||
    canonicalReceived.startsWith("-") ||
    !canonicalAmount
  )
    return null
  return subMoney(canonicalReceived, canonicalAmount)
}
