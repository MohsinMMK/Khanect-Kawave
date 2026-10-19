/**
 * Read-only registers for Payments, Expenses and Trade-ins: one page at a
 * time, filtered, ordered and paged by the server (`GET /api/payments`,
 * `/api/expenses`, `/api/trade-ins` and their `/{id}` detail routes).
 */
import { apiRequest } from "@/lib/http"

/** `cancelled` when the record (or a linked sale or purchase) was reversed. */
export type RegisterRecordStatus = "posted" | "cancelled"

export type RegisterPaymentMethod = "cash" | "card_terminal" | "bank_transfer"

export type RegisterSettlement = {
  method: RegisterPaymentMethod
  amount: string
  terminal_reference: string | null
}

export type PaymentKind =
  | "customer_receipt"
  | "customer_deposit"
  | "customer_deposit_refund"
  | "supplier_payment"
  | "supplier_advance"
  | "supplier_advance_refund"

export type AppliedDocument = {
  document_id: string
  doc_type: string
  doc_number: string
  amount: string
}

export type PaymentRegisterRow = {
  id: string
  doc_type: PaymentKind
  /** Money into the shop (`in`) or out of it (`out`). */
  direction: "in" | "out"
  doc_number: string
  /** Asia/Qatar business date, `YYYY-MM-DD`. */
  transaction_date: string
  posted_at: string | null
  party_id: string | null
  party_name: string | null
  amount: string
  methods: RegisterPaymentMethod[]
  settlements: RegisterSettlement[]
  memo: string
  staff_name: string | null
  status: RegisterRecordStatus
  applied_to: AppliedDocument[]
}

export type PaymentRegisterPage = {
  rows: PaymentRegisterRow[]
  has_more: boolean
  total: number
}

export type PaymentSortKey = "date" | "amount" | "number" | "party"
export type ExpenseSortKey = "date" | "amount" | "number" | "category"
export type TradeInSortKey = "date" | "value" | "number" | "party"
export type RegisterSortDirection = "asc" | "desc"

export type ExpenseRegisterRow = {
  id: string
  doc_number: string
  transaction_date: string
  posted_at: string | null
  category_id: string | null
  category_name: string | null
  account_code: string | null
  account_name: string | null
  amount: string
  methods: RegisterPaymentMethod[]
  settlements: RegisterSettlement[]
  memo: string
  staff_name: string | null
  status: RegisterRecordStatus
}

export type ExpenseRegisterPage = {
  rows: ExpenseRegisterRow[]
  has_more: boolean
  total: number
}

/** The sale or the buyback purchase of a trade-in. */
export type TradeInDocumentLink = {
  id: string
  doc_type: string
  doc_number: string
  total: string
  /** Item names on the document, in line order. */
  items: string[]
}

export type TradeInRegisterRow = {
  /** The trade-in offset document. */
  id: string
  doc_number: string
  transaction_date: string
  posted_at: string | null
  party_id: string | null
  party_name: string | null
  /** The trade-in value set against the sale. */
  value: string
  /** What the shop bought from the customer. */
  purchase: TradeInDocumentLink
  /** What the customer bought. */
  sale: TradeInDocumentLink
  memo: string
  staff_name: string | null
  status: RegisterRecordStatus
}

export type TradeInRegisterPage = {
  rows: TradeInRegisterRow[]
  has_more: boolean
  total: number
}

type QueryValue = string | number | readonly string[] | undefined

function registerQuery(filters: Record<string, QueryValue>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) continue
    const text = Array.isArray(value) ? value.join(",") : String(value)
    if (text !== "") params.set(key, text)
  }
  return params.toString()
}

/** One page of the Payments register (money received and paid). */
export function fetchPaymentRegister(
  filters: {
    kind?: readonly PaymentKind[]
    direction?: "in" | "out"
    method?: readonly RegisterPaymentMethod[]
    party_id?: string
    status?: RegisterRecordStatus
    date_from?: string
    date_to?: string
    search?: string
    sort?: `${PaymentSortKey}_${RegisterSortDirection}`
    offset?: number
    limit?: number
  },
  signal?: AbortSignal
) {
  return apiRequest<PaymentRegisterPage>(
    "GET",
    `/api/payments?${registerQuery(filters)}`,
    { signal }
  )
}

/** One payment as the register shows it. */
export function fetchPayment(id: string, signal?: AbortSignal) {
  return apiRequest<PaymentRegisterRow>(
    "GET",
    `/api/payments/${encodeURIComponent(id)}`,
    { signal }
  )
}

/** One page of the Expenses register (books roles). */
export function fetchExpenseRegister(
  filters: {
    category_id?: string
    method?: readonly RegisterPaymentMethod[]
    status?: RegisterRecordStatus
    date_from?: string
    date_to?: string
    search?: string
    sort?: `${ExpenseSortKey}_${RegisterSortDirection}`
    offset?: number
    limit?: number
  },
  signal?: AbortSignal
) {
  return apiRequest<ExpenseRegisterPage>(
    "GET",
    `/api/expenses?${registerQuery(filters)}`,
    { signal }
  )
}

/** One expense as the register shows it. */
export function fetchExpense(id: string, signal?: AbortSignal) {
  return apiRequest<ExpenseRegisterRow>(
    "GET",
    `/api/expenses/${encodeURIComponent(id)}`,
    { signal }
  )
}

/** One page of the Trade-ins register (books roles). */
export function fetchTradeInRegister(
  filters: {
    party_id?: string
    status?: RegisterRecordStatus
    date_from?: string
    date_to?: string
    search?: string
    sort?: `${TradeInSortKey}_${RegisterSortDirection}`
    offset?: number
    limit?: number
  },
  signal?: AbortSignal
) {
  return apiRequest<TradeInRegisterPage>(
    "GET",
    `/api/trade-ins?${registerQuery(filters)}`,
    { signal }
  )
}

/** One trade-in, by its own id or its sale or purchase id. */
export function fetchTradeIn(id: string, signal?: AbortSignal) {
  return apiRequest<TradeInRegisterRow>(
    "GET",
    `/api/trade-ins/${encodeURIComponent(id)}`,
    { signal }
  )
}
