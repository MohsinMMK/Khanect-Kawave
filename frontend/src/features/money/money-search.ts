import {
  optionalSearchChoice,
  optionalSearchDate,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"
import type {
  PaymentKind,
  RegisterPaymentMethod,
  RegisterRecordStatus,
} from "@/lib/api-registers"
import type { MoneyTask } from "./money-model"

/**
 * `/money` search params: the task to open (`task`, `party`) as before, and
 * the Payments and Expenses registers' view (Payments when left out),
 * search, filters, sort and the record shown in the sheet. Defaults stay
 * out of the URL.
 */

export type MoneyView = "payments" | "received" | "paid" | "expenses"

const MONEY_TASKS: readonly MoneyTask[] = [
  "receipt",
  "payment",
  "cash",
  "customer-payment",
  "customer-deposit",
  "customer-deposit-refund",
  "supplier-payment",
  "supplier-advance",
  "supplier-advance-refund",
  "customer-credit-apply",
  "supplier-advance-apply",
  "cash-shift",
  "cash-movement",
  "expense",
  "expense-categories",
  "card-settlement",
  "due-queue",
]

const REGISTER_VIEWS: readonly MoneyView[] = [
  "payments",
  "received",
  "paid",
  "expenses",
]

const PAYMENT_KINDS: readonly PaymentKind[] = [
  "customer_receipt",
  "customer_deposit",
  "customer_deposit_refund",
  "supplier_payment",
  "supplier_advance",
  "supplier_advance_refund",
]

export type MoneySearch = {
  task?: MoneyTask
  party?: string
  view?: MoneyView
  q?: string
  status?: RegisterRecordStatus
  method?: RegisterPaymentMethod
  /** Payments only: one payment type. */
  kind?: PaymentKind
  /** Expenses only: one expense category id. */
  category?: string
  /** Inclusive shop business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  /** `<key>_<asc|desc>`; each register checks its own keys. */
  sort?: string
  /** The register page from 2; page 1 stays out of the URL. */
  page?: number
  /** Opens that payment's sheet. */
  payment?: string
  /** Opens that expense's sheet. */
  expense?: string
}

export const RECORD_STATUSES: readonly RegisterRecordStatus[] = [
  "posted",
  "cancelled",
]

export const PAYMENT_METHODS: readonly RegisterPaymentMethod[] = [
  "cash",
  "card_terminal",
  "bank_transfer",
]

export function validateMoneySearch(
  search: Record<string, unknown>
): MoneySearch {
  return {
    task: optionalSearchChoice(search.task, MONEY_TASKS),
    party: optionalSearchText(search.party),
    view: optionalSearchChoice(search.view, REGISTER_VIEWS),
    q: optionalSearchText(search.q),
    status: optionalSearchChoice(search.status, RECORD_STATUSES),
    method: optionalSearchChoice(search.method, PAYMENT_METHODS),
    kind: optionalSearchChoice(search.kind, PAYMENT_KINDS),
    category: optionalSearchText(search.category),
    from: optionalSearchDate(search.from),
    to: optionalSearchDate(search.to),
    sort: optionalSearchText(search.sort),
    page: optionalSearchPage(search.page),
    payment: optionalSearchText(search.payment),
    expense: optionalSearchText(search.expense),
  }
}
