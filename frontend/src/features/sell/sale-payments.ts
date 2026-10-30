import {
  addMoney,
  formatMoney,
  moneyAtLeast,
  moneyDecimalsRule,
  moneyPositive,
  parseStaffMoney,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import { formatQatarPostedOn } from "@/lib/posted-on"
import type { CashSessionView } from "@/lib/types"
import { settlementsDraftTotal, type SettlementDraft } from "@/lib/settlement"

export type SalePaymentMethod = "cash" | "card" | "bank" | "on_account"

export type SaleAppliedPayment = {
  id: number
  method: SalePaymentMethod
  amount: string
  /** Local tender information only; never persisted in a held cart or command. */
  change?: string
}

/** Which till cash goes to. The till's starting cash is not part of a payment. */
export function saleTillLabel(session: CashSessionView): string {
  return `Till opened ${formatQatarPostedOn(session.opened_at)}`
}

/**
 * A till choice: when it opened, plus its starting cash only when two open
 * tills opened in the same minute and would otherwise read the same.
 */
export function saleTillOptionLabel(
  session: CashSessionView,
  openSessions: readonly CashSessionView[]
): string {
  const label = saleTillLabel(session)
  const twins = openSessions.filter((item) => saleTillLabel(item) === label)
  return twins.length > 1
    ? `${label} · starting cash ${formatMoney(session.opening_cash)}`
    : label
}

export function saleDiscountError(
  discount: string,
  gross: string | null
): string | null {
  const amount = parseStaffMoney(discount.trim() || "0.00")
  if (!amount) return `Enter a discount amount ${moneyDecimalsRule()}.`
  if (amount.startsWith("-") || (gross && !moneyAtLeast(gross, amount)))
    return gross
      ? `Enter a discount from ${formatMoney(zeroMoney())} to ${shopCurrency()} ${gross}.`
      : `Enter a discount of ${formatMoney(zeroMoney())} or more.`
  return null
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
