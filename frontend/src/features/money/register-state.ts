import { formatBusinessDate } from "@/lib/qatar"
import type {
  RegisterPaymentMethod,
  RegisterRecordStatus,
  RegisterSettlement,
} from "@/lib/api-registers"
import { formatMoney } from "@/lib/money"

import { PAYMENT_METHODS, RECORD_STATUSES } from "./money-search"

/**
 * Register words shared by the Payments, Expenses and Trade-ins registers:
 * the date range chips and the status and payment method words. Search,
 * pages, columns and URL sort values are shared (`@/lib/use-url-search-text`,
 * `@/lib/register-state`).
 */

/** Filter chips for an applied date range. */
export function dateRangeChips(
  from: string | undefined,
  to: string | undefined,
  onClear: (patch: { from?: undefined; to?: undefined }) => void
) {
  return [
    ...(from
      ? [
          {
            key: "from",
            kind: "From",
            label: formatBusinessDate(from),
            clearLabel: "Clear from date",
            onClear: () => onClear({ from: undefined }),
          },
        ]
      : []),
    ...(to
      ? [
          {
            key: "to",
            kind: "To",
            label: formatBusinessDate(to),
            clearLabel: "Clear to date",
            onClear: () => onClear({ to: undefined }),
          },
        ]
      : []),
  ]
}

export function recordStatusLabel(status: RegisterRecordStatus) {
  return status === "cancelled" ? "Cancelled" : "Saved"
}

export const RECORD_STATUS_OPTIONS = RECORD_STATUSES.map((status) => ({
  value: status,
  label: recordStatusLabel(status),
}))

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
