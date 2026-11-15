/**
 * Read-only registers for Payments, Expenses and Trade-ins: one page at a
 * time, filtered, ordered and paged by the server (`GET /api/payments`,
 * `/api/expenses`, `/api/trade-ins` and their `/{id}` detail routes), and
 * the Catalog tree's brand and model pages (`GET /api/catalog/brands/register`,
 * `/api/catalog/models/register`).
 */
import {
  appendCustomPropertyQuery,
  type CustomPropertyQuery,
} from "@/lib/custom-properties"
import { apiRequest } from "@/lib/http"
import type { Product } from "@/lib/types"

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

function registerQuery(
  filters: Record<string, QueryValue>,
  custom: CustomPropertyQuery = {}
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) continue
    const text = Array.isArray(value) ? value.join(",") : String(value)
    if (text !== "") params.set(key, text)
  }
  appendCustomPropertyQuery(params, custom.cp_filters, custom.cp_sort)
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

/** A brand on the Catalog tree's first level. */
export type CatalogBrandRegisterRow = {
  id: string
  name: string
  has_logo: boolean
  is_active: boolean
  /** Models under the brand (matching the search, when there is one). */
  model_count: number
  /** Items under those models (matching the search, when there is one). */
  item_count: number
}

export type CatalogBrandRegisterPage = {
  rows: CatalogBrandRegisterRow[]
  has_more: boolean
  total: number
  /** Matching models with no brand record: the "No brand" branch. */
  unbranded_model_count: number
}

/** A model (product) under a brand, with its counts and price range. */
export type CatalogModelRegisterRow = Product & {
  created_at: string
  /** Items of the model (matching the search, when there is one). */
  item_count: number
  /** Editions of the model (matching the search, when there is one). */
  trim_count: number
  /** Lowest and highest item selling price; `null` when none is priced. */
  price_min: string | null
  price_max: string | null
}

export type CatalogModelRegisterPage = {
  rows: CatalogModelRegisterRow[]
  has_more: boolean
  total: number
}

export type CatalogModelSortKey = "name" | "items" | "price" | "created"

export type CatalogBrandSortKey = "name" | "models" | "items"

/**
 * One page of brands. A search keeps a brand whose name, or any model,
 * edition or item under it (name, SKU, barcode), has every word; the
 * shop's own brand properties filter and order them (`cp_filters`,
 * `cp_sort`) before `sort`. `status` keeps active or archived brands.
 */
export function fetchCatalogBrandRegister(
  filters: {
    search?: string
    sort?: `${CatalogBrandSortKey}_${RegisterSortDirection}`
    status?: "active" | "archived"
    offset?: number
    limit?: number
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  const { cp_filters, cp_sort, ...rest } = filters
  return apiRequest<CatalogBrandRegisterPage>(
    "GET",
    `/api/catalog/brands/register?${registerQuery(rest, { cp_filters, cp_sort })}`,
    { signal }
  )
}

/**
 * One page of models: of one brand (`brand_id`), with no brand
 * (`unbranded`), or every model (neither); the shop's own model properties
 * filter and order them (`cp_filters`, `cp_sort`).
 */
export function fetchCatalogModelRegister(
  filters: {
    brand_id?: string
    unbranded?: boolean
    search?: string
    sort?: `${CatalogModelSortKey}_${RegisterSortDirection}`
    offset?: number
    limit?: number
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  const { unbranded, cp_filters, cp_sort, ...rest } = filters
  return apiRequest<CatalogModelRegisterPage>(
    "GET",
    `/api/catalog/models/register?${registerQuery(
      { ...rest, unbranded: unbranded ? "true" : undefined },
      { cp_filters, cp_sort }
    )}`,
    { signal }
  )
}
