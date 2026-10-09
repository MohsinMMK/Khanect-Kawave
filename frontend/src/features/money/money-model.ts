import {
  CardExchange01Icon,
  Cash01Icon,
  Invoice01Icon,
  MoneyAdd01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
} from "@hugeicons/core-free-icons"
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
}

export const MONEY_DIRECTIONS: {
  value: MoneyDirection
  label: string
  heading: string
  description: string
}[] = [
  {
    value: "money-in",
    label: "Money in",
    heading: "Receive money",
    description: "Choose a task to record money coming into the shop.",
  },
  {
    value: "money-out",
    label: "Money out",
    heading: "Send money",
    description: "Choose a task to record money leaving the shop.",
  },
  {
    value: "till-clearing",
    label: "Till & clearing",
    heading: "Till and clearing",
    description: "Open or close the till, move cash, or settle card receipts.",
  },
]

export const MONEY_ACTIONS: MoneyAction[] = [
  {
    id: "customer-payment",
    tab: "receipt",
    direction: "money-in",
    label: "Receive customer payment",
    description: "Receive payment against a customer's outstanding invoices.",
    searchTerms: "customer receipt receivable invoice",
    icon: MoneyReceive01Icon,
  },
  {
    id: "customer-deposit",
    tab: "deposit",
    direction: "money-in",
    label: "Take customer deposit",
    description: "Record money received before a sale.",
    searchTerms: "customer deposit receive advance",
    icon: MoneyAdd01Icon,
  },
  {
    id: "supplier-advance-refund",
    tab: "advance",
    direction: "money-in",
    label: "Receive supplier advance refund",
    description: "Record an unused advance returned by a supplier.",
    searchTerms: "supplier advance refund returned",
    icon: MoneyReceive01Icon,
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
  },
  {
    id: "supplier-payment",
    tab: "payment",
    direction: "money-out",
    label: "Pay supplier",
    description: "Pay a supplier and optionally settle outstanding bills.",
    searchTerms: "supplier payment payable bill",
    icon: MoneySend01Icon,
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
    requiresBooks: true,
  },
  {
    id: "due-queue",
    tab: "dues",
    direction: "money-in",
    label: "Review due payments",
    description:
      "Investigate current customer and supplier balances by due date.",
    searchTerms: "due overdue receivable payable invoice bill queue",
    icon: Invoice01Icon,
  },
  {
    id: "expense",
    tab: "expense",
    direction: "money-out",
    label: "Record expense",
    description: "Record a business expense and how it was paid.",
    searchTerms: "expense cost payment operating",
    icon: Invoice01Icon,
    requiresBooks: true,
  },
  {
    id: "expense-categories",
    tab: "categories",
    direction: "money-out",
    label: "Manage expense categories",
    description: "Name and map operating-expense categories.",
    searchTerms: "expense category categories account mapping",
    icon: Invoice01Icon,
    requiresBooks: true,
  },
  {
    id: "cash-shift",
    tab: "cash",
    direction: "till-clearing",
    label: "Cash shift",
    description: "Open, review, or close the till.",
    searchTerms: "cash shift till open close current session",
    icon: Cash01Icon,
  },
  {
    id: "cash-movement",
    tab: "cash",
    direction: "till-clearing",
    label: "Cash movement",
    description: "Record cash put into or taken out of the open till.",
    searchTerms: "cash movement till in out",
    icon: MoneyAdd01Icon,
  },
  {
    id: "card-settlement",
    tab: "card",
    direction: "till-clearing",
    label: "Settle card receipts",
    description: "Move card receipts from clearing to bank.",
    searchTerms: "card settlement clearing bank terminal fee",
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
