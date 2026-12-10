import {
  CardExchange01Icon,
  Cash01Icon,
  Invoice01Icon,
  MoneyAdd01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
} from "@hugeicons/core-free-icons"
import { can, type PermissionKey } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type { AuthUser, DocumentView } from "@/lib/types"

type MoneyLegacyTask = "receipt" | "payment" | "cash"
export type MoneyActionId =
  | "customer-payment"
  | "customer-deposit"
  | "customer-deposit-refund"
  | "supplier-payment"
  | "supplier-advance"
  | "supplier-advance-refund"
  | "customer-credit-apply"
  | "supplier-advance-apply"
  | "cash-shift"
  | "cash-movement"
  | "expense"
  | "expense-categories"
  | "due-queue"
  | "card-settlement"
export type MoneyTask = MoneyLegacyTask | MoneyActionId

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
  /** The till that closed, for its Z report. Present only when `shift` is closed. */
  sessionId?: string
}

type MoneyAction = {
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
  label: string
  icon: typeof MoneyReceive01Icon
  requiresBooks?: boolean
  /** The per-person permission the action also needs, when it has one. */
  permission?: PermissionKey
}

export const MONEY_ACTIONS: MoneyAction[] = [
  {
    id: "customer-payment",
    tab: "receipt",
    label: "Take customer payment",
    icon: MoneyReceive01Icon,
    permission: "customer_payment_record",
  },
  {
    id: "customer-deposit",
    tab: "deposit",
    label: "Take customer deposit",
    icon: MoneyAdd01Icon,
    permission: "customer_payment_record",
  },
  {
    id: "supplier-advance-refund",
    tab: "advance",
    label: "Receive supplier advance refund",
    icon: MoneyReceive01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "customer-credit-apply",
    tab: "deposit",
    label: "Use customer credit",
    icon: MoneyReceive01Icon,
    permission: "customer_payment_record",
  },
  {
    id: "customer-deposit-refund",
    tab: "deposit",
    label: "Refund customer deposit",
    icon: MoneySend01Icon,
    // `POST /api/deposits/refunds` is owner/accountant only.
    permission: "customer_payment_record",
    requiresBooks: true,
  },
  {
    id: "supplier-payment",
    tab: "payment",
    label: "Pay supplier",
    icon: MoneySend01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "supplier-advance",
    tab: "advance",
    label: "Send supplier advance",
    icon: MoneySend01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "supplier-advance-apply",
    tab: "advance",
    label: "Use supplier advance",
    icon: MoneySend01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "due-queue",
    tab: "dues",
    label: "Review due payments",
    icon: Invoice01Icon,
  },
  {
    id: "expense",
    tab: "expense",
    label: "Record expense",
    icon: Invoice01Icon,
    permission: "supplier_payment_record",
    requiresBooks: true,
  },
  {
    id: "expense-categories",
    tab: "categories",
    label: "Manage expense categories",
    icon: Invoice01Icon,
    requiresBooks: true,
  },
  {
    id: "cash-shift",
    tab: "cash",
    label: "Till",
    icon: Cash01Icon,
    permission: "sales_document_issue",
  },
  {
    id: "cash-movement",
    tab: "cash",
    label: "Bank deposit or withdrawal",
    icon: MoneyAdd01Icon,
    permission: "sales_document_issue",
  },
  {
    id: "card-settlement",
    tab: "card",
    label: "Record card payout",
    icon: CardExchange01Icon,
    requiresBooks: true,
  },
]

/**
 * The Money tasks this person may start: books tasks need a books role, and
 * a task with a per-person permission needs it too. The server still checks.
 */
export function availableMoneyActions(
  user: Pick<AuthUser, "role" | "capabilities"> | null | undefined
): MoneyAction[] {
  const books = user ? isBooksRole(user.role) : false
  return MONEY_ACTIONS.filter(
    (action) =>
      (!action.requiresBooks || books) &&
      (!action.permission || can(user, action.permission))
  )
}

/** Old task ids kept for bookmarks; new links use the action ids. */
const LEGACY_INITIAL_ACTIONS: Record<MoneyLegacyTask, MoneyActionId> = {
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
