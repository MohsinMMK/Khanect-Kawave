import {
  CardExchange01Icon,
  Cash01Icon,
  Invoice01Icon,
  MoneyAdd01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
} from "@hugeicons/core-free-icons"
import type { PermissionKey } from "@/lib/permissions"
import type { DocumentView } from "@/lib/types"

export type MoneyLegacyTask = "receipt" | "payment" | "cash"
export type MoneyActionId =
  | "customer-payment"
  | "customer-deposit"
  | "customer-deposit-refund"
  | "supplier-payment"
  | "supplier-advance"
  | "supplier-advance-refund"
  | "cash-shift"
  | "cash-movement"
  | "expense"
  | "expense-categories"
  | "due-queue"
  | "card-settlement"
export type MoneyTask = MoneyLegacyTask | MoneyActionId
export type MoneyDirection = "money-in" | "money-out" | "till-clearing"

export type MoneyCompletion = {
  actionId: MoneyActionId
  title: string
  description: string
  document?: DocumentView
  /**
   * Cash-shift outcome. Opened and closed are explicit; do not infer either
   * from whether close figures happen to be present.
   */
  shift?: "opened" | "closed"
  /** Saved close figures. Present only when `shift` is closed. */
  tillClose?: {
    expected: string
    counted: string
    difference: string
  }
}

export type MoneyAction = {
  id: MoneyActionId
  tab:
    | "receipt"
    | "deposit"
    | "payment"
    | "advance"
    | "cash"
    | "expense"
    | "categories"
    | "dues"
    | "card"
  direction: MoneyDirection
  label: string
  description: string
  searchTerms: string
  icon: typeof MoneyReceive01Icon
  requiresBooks?: boolean
  /** The per-person permission the action also needs, when it has one. */
  permission?: PermissionKey
}

export const MONEY_DIRECTIONS: {
  value: MoneyDirection
  label: string
  description: string
}[] = [
  {
    value: "money-in",
    label: "Money in",
    description: "Choose a task to record money coming into the shop.",
  },
  {
    value: "money-out",
    label: "Money out",
    description: "Choose a task to record money leaving the shop.",
  },
  {
    value: "till-clearing",
    label: "Till & card payouts",
    description:
      "Open or close the till, add or remove cash, or record card payouts.",
  },
]

export const MONEY_ACTIONS: MoneyAction[] = [
  {
    id: "customer-payment",
    tab: "receipt",
    direction: "money-in",
    label: "Take customer payment",
    description: "Take payment for a customer's unpaid invoices.",
    searchTerms: "customer payment receive invoice unpaid",
    icon: MoneyReceive01Icon,
    permission: "customer_payment_record",
  },
  {
    id: "customer-deposit",
    tab: "deposit",
    direction: "money-in",
    label: "Take customer deposit",
    description: "Record money received before a sale.",
    searchTerms: "customer deposit receive advance",
    icon: MoneyAdd01Icon,
    permission: "customer_payment_record",
  },
  {
    id: "supplier-advance-refund",
    tab: "advance",
    direction: "money-in",
    label: "Receive supplier advance refund",
    description: "Record an unused advance returned by a supplier.",
    searchTerms: "supplier advance refund returned",
    icon: MoneyReceive01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "customer-deposit-refund",
    tab: "deposit",
    direction: "money-out",
    label: "Refund customer deposit",
    description: "Return an unused customer deposit.",
    searchTerms: "customer deposit refund return",
    icon: MoneySend01Icon,
    // `POST /api/deposits/refunds` is owner/accountant only.
    permission: "customer_payment_record",
    requiresBooks: true,
  },
  {
    id: "supplier-payment",
    tab: "payment",
    direction: "money-out",
    label: "Pay supplier",
    description: "Pay a supplier and optionally cover unpaid purchases.",
    searchTerms: "supplier payment pay purchase owed",
    icon: MoneySend01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "supplier-advance",
    tab: "advance",
    direction: "money-out",
    label: "Send supplier advance",
    description: "Record money paid before a purchase.",
    searchTerms: "supplier advance prepayment",
    icon: MoneySend01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "due-queue",
    tab: "dues",
    direction: "money-in",
    label: "Review due payments",
    description: "See what customers and suppliers owe, by due date.",
    searchTerms: "due overdue owed invoice purchase unpaid",
    icon: Invoice01Icon,
  },
  {
    id: "expense",
    tab: "expense",
    direction: "money-out",
    label: "Record expense",
    description: "Record a shop expense and how it was paid.",
    searchTerms: "expense cost payment operating",
    icon: Invoice01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "expense-categories",
    tab: "categories",
    direction: "money-out",
    label: "Manage expense categories",
    description: "Name expense categories and choose their accounts.",
    searchTerms: "expense category categories account mapping",
    icon: Invoice01Icon,
    requiresBooks: true,
  },
  {
    id: "cash-shift",
    tab: "cash",
    direction: "till-clearing",
    label: "Till",
    description: "Open, check or close the till.",
    searchTerms: "till drawer open close cash count",
    icon: Cash01Icon,
  },
  {
    id: "cash-movement",
    tab: "cash",
    direction: "till-clearing",
    label: "Cash in or out",
    description: "Record cash put into or taken out of the open till.",
    searchTerms: "cash in out till add remove",
    icon: MoneyAdd01Icon,
  },
  {
    id: "card-settlement",
    tab: "card",
    direction: "till-clearing",
    label: "Record card payout",
    description: "Record card payments that reached the bank.",
    searchTerms: "card payout bank terminal fee batch",
    icon: CardExchange01Icon,
    requiresBooks: true,
  },
]

export const LEGACY_INITIAL_ACTIONS: Record<MoneyLegacyTask, MoneyActionId> = {
  receipt: "customer-payment",
  payment: "supplier-payment",
  cash: "cash-shift",
}

export function initialActionFor(
  task: MoneyTask | undefined
): MoneyActionId | null {
  if (!task) return null
  if (task === "receipt" || task === "payment" || task === "cash") {
    return LEGACY_INITIAL_ACTIONS[task]
  }
  return task
}
