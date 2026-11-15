import type {
  RegisterPaymentMethod,
  RegisterSettlement,
} from "@/lib/api-registers"
import { formatMoney } from "@/lib/money"

import { PAYMENT_METHODS } from "./money-search"

/**
 * Register words shared by the Payments and Expenses databases: the
 * payment method words and a settlement line.
 */

export function paymentMethodLabel(method: RegisterPaymentMethod) {
  switch (method) {
    case "cash":
      return "Cash"
    case "card_terminal":
      return "Card"
    case "bank_transfer":
      return "Bank transfer"
  }
}

export const PAYMENT_METHOD_OPTIONS = PAYMENT_METHODS.map((method) => ({
  value: method,
  label: paymentMethodLabel(method),
}))

/** "Cash, Card" for a register cell; "—" when nothing was paid. */
export function methodsText(methods: readonly RegisterPaymentMethod[]) {
  return methods.length ? methods.map(paymentMethodLabel).join(", ") : "—"
}

/** One settlement line for a record sheet: "Card 50.00 · Ref 1234" (amount in the shop currency). */
export function settlementText(settlement: RegisterSettlement) {
  const reference = settlement.terminal_reference?.trim()
  return [
    `${paymentMethodLabel(settlement.method)} ${formatMoney(settlement.amount)}`,
    reference ? `Ref ${reference}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
}
