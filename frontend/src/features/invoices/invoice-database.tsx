import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  ArrowTurnBackwardIcon,
  Calendar03Icon,
  CalendarCheckOut01Icon,
  Invoice01Icon,
  Money03Icon,
  MoneyReceive01Icon,
  Tag01Icon,
  UserIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
  OptionChip,
} from "@/components/database/database-cells"
import {
  customRulesToQuery,
  customSortOf,
} from "@/components/database/database-custom-properties"
import { recordKindColumns } from "@/components/database/database-kinds"
import { recordLink } from "@/components/database/database-links-model"
import { propertyColumn } from "@/components/database/database-property"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseRule,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import {
  documentStatusPresentation,
  paymentStatusPresentation,
} from "@/lib/document-status"
import { formatMoney } from "@/lib/money"
import { formatBusinessDate, shopToday } from "@/lib/shop-time"
import type {
  DocumentPaymentState,
  DocumentSummary,
  DocumentView,
  RegisterSort,
  RegisterSortKey,
} from "@/lib/types"

import {
  anyOfValues,
  columnServerRules,
  dayRangeOfRules,
  firstSort,
  intersectRanges,
  passesServerRules,
  serverRules,
} from "@/components/database/database-server-rules"

import { invoiceIsReversed } from "./invoice-actions"
import { payableFromRow, type PayableInvoice } from "./invoice-payment"
import { registerBusinessDay, registerCustomerName } from "./invoice-register"
import type { RegisterQuery } from "./invoice-register-query"
import {
  DEFAULT_INVOICE_SORT,
  INVOICE_PAYMENT_FILTERS,
  type InvoicePaymentFilter,
} from "./invoice-search"

/*
 * The Invoices register as a shared database (DESIGN.md "Database views"):
 * its columns, the Type, Payment and Date filters, the Payment board and
 * the views it starts with. A saved invoice or return is never edited in
 * the register: its status follows saving and cancelling, its payment
 * status follows payments, credits and the due date, so every cell only
 * shows. Filters and sort go to the server; a view keeps them in this
 * browser.
 */

type Row = DocumentSummary

export const INVOICE_VIEWS_STORAGE_KEY = "kawave.invoices.views.v1"

/** Returns have no due date, payment or amount owed. */
const INVOICE_ONLY_COLUMNS = ["due", "payment", "outstanding"]
// The card's subtitle already names the customer.
const CARD_HIDDEN = ["customer", "status", "due", "outstanding"]

export const DEFAULT_INVOICE_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All invoices", layout: "table" }),
  makeView({ id: "list", name: "List", layout: "list", hidden: CARD_HIDDEN }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "payment",
    hidden: [...CARD_HIDDEN, "payment"],
  }),
  makeView({
    id: "returns",
    name: "Returns",
    layout: "table",
    filters: { type: ["sale_return"] },
    hidden: INVOICE_ONLY_COLUMNS,
  }),
]

/** The payment filter's words, in `INVOICE_PAYMENT_FILTERS` order. */
const PAYMENT_FILTER_LABELS: Record<InvoicePaymentFilter, string> = {
  open: "Open",
  overdue: "Overdue",
  paid: "Paid",
}

/** "Open", "Overdue" or "Paid". */
export function invoicePaymentLabel(state: InvoicePaymentFilter): string {
  return PAYMENT_FILTER_LABELS[state]
}

/** Payment filter choices and board lanes, toned like the payment chip. */
const PAYMENT_GROUP_OPTIONS: readonly DatabaseOption[] = [
  { value: "open", label: "Open", tone: "secondary" },
  { value: "overdue", label: "Overdue", tone: "warning" },
  { value: "paid", label: "Paid", tone: "success" },
]

/** What an empty payment lane says. */
export const PAYMENT_LANE_EMPTY: Record<InvoicePaymentFilter, string> = {
  open: "No open invoices.",
  overdue: "Nothing overdue.",
  paid: "No paid invoices.",
}

function presented(
  value: string,
  presentation: { label: string; variant: DatabaseOption["tone"] }
): DatabaseOption {
  return { value, label: presentation.label, tone: presentation.variant }
}

const STATUS_OPTIONS: readonly DatabaseOption[] = (
  ["draft", "posted", "reversed"] as const
).map((state) => presented(state, documentStatusPresentation(state)))

/** Every payment state a chip shows, plus Cancelled for a cancelled sale. */
const PAYMENT_CELL_OPTIONS: readonly DatabaseOption[] = [
  ...(["paid", "partially_paid", "unpaid", "overdue"] as const).flatMap(
    (state) => {
      const presentation = paymentStatusPresentation(state)
      return presentation ? [presented(state, presentation)] : []
    }
  ),
  presented("cancelled", documentStatusPresentation("reversed")),
]

const STATUS_LOCKED = "Status changes through saving and cancelling"
const PAYMENT_LOCKED = "Payment status follows payments, credits and cancelling"

/** A cancelled document: a posted reversal references it. */
function cancelled(row: Pick<Row, "status" | "reversed">) {
  return row.reversed || row.status === "reversed"
}

function statusOf(row: Row): string {
  if (cancelled(row)) return "reversed"
  return row.status === "draft" ? "draft" : "posted"
}

/** The payment chip: Cancelled before the payment state; none for returns. */
function paymentOf(row: Row): string {
  if (row.doc_type !== "sale") return ""
  if (cancelled(row)) return "cancelled"
  return row.payment_state === "not_applicable" ? "" : row.payment_state
}

/** The board lane a sale sits in, or "" (a return or a cancelled sale). */
function paymentLaneOf(row: Row): string {
  if (row.doc_type !== "sale" || cancelled(row)) return ""
  if (row.payment_state === "paid") return "paid"
  if (row.payment_state === "overdue") return "overdue"
  if (row.payment_state === "unpaid" || row.payment_state === "partially_paid")
    return "open"
  return ""
}

/** Whether a row's figures enter Sum and Average: not cancelled, not a draft. */
function inTotals(row: Pick<Row, "status" | "reversed">) {
  return !cancelled(row) && row.status !== "draft"
}

/** What is still owed, or null when nothing can be (a return, cancelled). */
function owedOf(row: Row): string | null {
  return row.outstanding_amount === null || cancelled(row)
    ? null
    : row.outstanding_amount
}

export function invoiceFilters(): DatabaseFilter[] {
  return [
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      anyLabel: "Invoices",
      options: [{ value: "sale_return", label: "Returns" }],
    },
    {
      id: "payment",
      label: "Payment",
      icon: Wallet01Icon,
      multiple: true,
      options: PAYMENT_GROUP_OPTIONS,
    },
    {
      id: "date",
      label: "Date",
      icon: Calendar03Icon,
      anyLabel: "All dates",
      options: [{ value: "today", label: "Today" }],
    },
  ]
}

/**
 * The Payment board. With `onPay` (staff who take customer payments) an
 * owed card dropped on Paid opens Take payment; the other lanes refuse
 * with the reason, since overdue follows the due date and a payment is
 * never undone by moving a card. Without it the board only shows.
 */
export function invoiceGroups(
  onPay?: (invoice: PayableInvoice) => void
): DatabaseGroup<Row>[] {
  return [
    {
      id: "payment",
      label: "Payment",
      icon: Wallet01Icon,
      options: PAYMENT_GROUP_OPTIONS,
      of: paymentLaneOf,
      ...(onPay
        ? {
            move: (row: Row, to: string) => {
              if (to === "overdue")
                throw new Error(
                  "Invoices move to Overdue on their own once the due date passes."
                )
              if (paymentLaneOf(row) === "paid")
                throw new Error(
                  "A paid invoice stays paid. Open it to see its payments."
                )
              if (to !== "paid")
                throw new Error(
                  "An overdue invoice stays overdue until it is paid."
                )
              const payable = cancelled(row) ? null : payableFromRow(row)
              if (!payable)
                throw new Error(
                  "Nothing is owed by a customer on this invoice."
                )
              onPay(payable)
            },
          }
        : { locked: PAYMENT_LOCKED }),
    },
  ]
}

/** The column a server sort key belongs to. */
const SORT_KEYS: Record<string, RegisterSortKey> = {
  number: "number",
  customer: "customer",
  date: "date",
  due: "due",
  total: "total",
}

/** The view's server sort; due date and amount order exist for invoices only. */
export function invoiceSortOf(
  sort: DatabaseSort | null,
  scope: RegisterQuery["scope"]
): RegisterSort {
  const key = sort ? SORT_KEYS[sort.column] : undefined
  if (!key || !sort) return DEFAULT_INVOICE_SORT
  if (scope !== "sale" && (key === "due" || key === "total"))
    return DEFAULT_INVOICE_SORT
  return `${key}_${sort.dir}`
}

/** The server's payment filter a payment chip value falls under. */
const PAYMENT_STATE_FILTER: Record<string, InvoicePaymentFilter | undefined> = {
  paid: "paid",
  partially_paid: "open",
  unpaid: "open",
  overdue: "overdue",
}

/**
 * The payment states a view asks the server for; empty means all. The
 * Payment filter chip and the Payment column's "Is any of" rules both
 * narrow; the rules are then tested exactly on the rows (`invoiceInView`),
 * since the server's Open holds both Unpaid and Partly paid.
 */
export function invoicePaymentOf(
  view: DatabaseView,
  rules: readonly DatabaseRule[] = []
): InvoicePaymentFilter[] {
  const chosen = view.filters.payment ?? []
  const fromChip = INVOICE_PAYMENT_FILTERS.filter((state) =>
    chosen.includes(state)
  )
  const allowed = anyOfValues(columnServerRules(rules, "payment"))
  if (allowed === null) return fromChip
  const fromRules = INVOICE_PAYMENT_FILTERS.filter((state) =>
    allowed.some((value) => PAYMENT_STATE_FILTER[value] === state)
  )
  // Rules that allow no payment state (only Cancelled) ask for none here:
  // the rows' own test leaves the cancelled ones.
  if (!fromRules.length) return fromChip
  return fromChip.length
    ? fromChip.filter((state) => fromRules.includes(state))
    : fromRules
}

/** The documents a view lists: invoices, or returns. */
export function invoiceScopeOf(view: DatabaseView): RegisterQuery["scope"] {
  return view.filters.type?.[0] === "sale_return" ? "sale_return" : "sale"
}

/** Each scope's columns, made once for the rows' own rule test. */
const SCOPE_COLUMNS = {
  sale: invoiceColumns(false),
  sale_return: invoiceColumns(true),
}

/**
 * The server query a view asks for: the Type, Payment and Date chips, the
 * Date and Payment columns' rules (`serverFilter`), the rules on the
 * shop's own properties the server applies and the first sort key.
 */
export function invoiceQueryOf(
  view: DatabaseView,
  settledSearch: string,
  /** The view's columns with the shop's own; the built-ins by default. */
  columns: readonly DatabaseColumn<Row>[] = SCOPE_COLUMNS[invoiceScopeOf(view)]
): Omit<RegisterQuery, "limit"> {
  const scope = invoiceScopeOf(view)
  const today = shopToday()
  const rules = serverRules(view, columns)
  const range = intersectRanges(
    view.filters.date?.[0] === "today" ? { from: today, to: today } : {},
    dayRangeOfRules(columnServerRules(rules, "date"), today)
  )
  return {
    scope,
    settledSearch,
    dateFrom: range.from,
    dateTo: range.to,
    payment: scope === "sale" ? invoicePaymentOf(view, rules) : [],
    sort: invoiceSortOf(firstSort(view), scope),
    cpFilters: customRulesToQuery(rules, columns).filters,
    cpSort: customSortOf(view, columns),
  }
}

/** Whether a sent row passes the view's Date and Payment rules exactly. */
export function invoicePassesRules(row: Row, view: DatabaseView): boolean {
  return passesServerRules(row, view, SCOPE_COLUMNS[invoiceScopeOf(view)])
}

/** `hideOnPhones` gives a phone's narrow title column to the number. */
function invoiceTile(returns: boolean, hideOnPhones = false) {
  return (
    <IconTile size="xs" className={hideOnPhones ? "max-md:hidden" : undefined}>
      <HugeiconsIcon
        icon={returns ? ArrowTurnBackwardIcon : Invoice01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function moneyCell(value: string | null) {
  return (
    <DatabaseReadCell numeric>
      {value === null ? null : <MoneyText value={value} />}
    </DatabaseReadCell>
  )
}

function statusCell(row: Row, wrapped: boolean) {
  const option = STATUS_OPTIONS.find((item) => item.value === statusOf(row))
  if (!row.has_returns || !option)
    return (
      <DatabaseSelectCell
        readOnly
        value={statusOf(row)}
        label="Status"
        options={STATUS_OPTIONS}
        wrapped={wrapped}
      />
    )
  return (
    <DatabaseReadCell wrapped={wrapped}>
      <span className="flex min-w-0 items-center gap-2">
        <OptionChip option={option} />
        <span className="text-xs text-muted-foreground">Has returns</span>
      </span>
    </DatabaseReadCell>
  )
}

/**
 * Every Invoices column; each only shows. `returns` names the number
 * column for the Returns view.
 */
export function invoiceColumns(returns = false): DatabaseColumn<Row>[] {
  const noun = returns ? "Return" : "Invoice"
  return recordKindColumns("sale", [
    {
      id: "number",
      label: noun,
      icon: returns ? ArrowTurnBackwardIcon : Invoice01Icon,
      // Fits a full "KW-SI-00000022" on a phone, beside the fold and Open.
      width: 232,
      title: true,
      type: "identifier",
      sortable: true,
      value: (row) => row.doc_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {invoiceTile(row.doc_type === "sale_return", true)}
          <DatabaseTextCell
            title
            value={row.doc_number}
            label={noun}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    propertyColumn<Row>({
      type: "relation",
      id: "customer",
      label: "Customer",
      icon: UserIcon,
      width: 220,
      sortable: true,
      read: (row) =>
        recordLink("customer", row.party_id, registerCustomerName(row)),
    }),
    {
      id: "date",
      label: "Date",
      icon: Calendar03Icon,
      width: 140,
      type: "date",
      // The list endpoint takes a date range (`date_from`, `date_to`).
      serverFilter: true,
      sortable: true,
      filter: "date",
      value: (row) => registerBusinessDay(row) ?? "",
      preview: (row) => formatBusinessDate(registerBusinessDay(row), ""),
      cell: (row) => (
        <DatabaseReadCell>
          {formatBusinessDate(registerBusinessDay(row), "")}
        </DatabaseReadCell>
      ),
    },
    {
      id: "due",
      label: "Due",
      icon: CalendarCheckOut01Icon,
      width: 140,
      type: "date",
      sortable: true,
      value: (row) => row.due_on ?? "",
      preview: (row) => formatBusinessDate(row.due_on, ""),
      cell: (row) => (
        <DatabaseReadCell>
          {formatBusinessDate(row.due_on, "")}
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      label: "Status",
      icon: Activity01Icon,
      width: 180,
      type: "status",
      options: STATUS_OPTIONS,
      hint: STATUS_LOCKED,
      value: statusOf,
      preview: (row) =>
        documentStatusPresentation(
          statusOf(row) as "draft" | "posted" | "reversed"
        ).label,
      cell: (row, wrapped) => statusCell(row, wrapped),
    },
    {
      id: "payment",
      label: "Payment",
      icon: Wallet01Icon,
      width: 150,
      type: "status",
      options: PAYMENT_CELL_OPTIONS,
      // The list endpoint narrows by payment state (`payment_state`).
      serverFilter: true,
      filter: "payment",
      group: "payment",
      hint: PAYMENT_LOCKED,
      value: paymentOf,
      preview: (row) =>
        PAYMENT_CELL_OPTIONS.find((option) => option.value === paymentOf(row))
          ?.label ?? null,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={paymentOf(row)}
          label="Payment"
          options={PAYMENT_CELL_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "outstanding",
      label: "Still owed",
      icon: MoneyReceive01Icon,
      width: 140,
      type: "money",
      numeric: true,
      money: true,
      inCalc: inTotals,
      format: (value) => formatMoney(String(value)),
      value: (row) => {
        const owed = owedOf(row)
        return owed === null ? null : Number(owed)
      },
      preview: (row) => {
        const owed = owedOf(row)
        return owed === null ? null : <MoneyText value={owed} />
      },
      cell: (row) => moneyCell(owedOf(row)),
    },
    {
      id: "total",
      label: "Total",
      icon: Money03Icon,
      width: 140,
      type: "money",
      numeric: true,
      money: true,
      // A cancelled or draft sale or return moved no money: it stays out of
      // Sum and Average. A view lists invoices or returns, never both.
      inCalc: inTotals,
      sortable: !returns,
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.total),
      preview: (row) => <MoneyText value={row.total} />,
      cell: (row) => moneyCell(row.total),
    },
  ])
}

/** How an invoice reads on a card or a list row. */
export function invoiceFace(row: Row): DatabaseFace {
  return {
    title: row.doc_number,
    leading: invoiceTile(row.doc_type === "sale_return"),
    subtitle: registerCustomerName(row),
    muted: cancelled(row),
  }
}

/** The name screen readers give a row ("Select INV-0012, Walk-in customer"). */
export function invoiceRowLabel(row: Row) {
  return `${row.doc_number}, ${registerCustomerName(row)}`
}

/**
 * A loaded invoice or return as a register row, so its page shows the same
 * properties: the document's own figures and the live payment facts, with
 * the register row (`fallback`) for what the document does not carry.
 */
export function invoiceRowOf(
  view: DocumentView,
  payment: {
    state: DocumentPaymentState | undefined
    outstanding: string | null
    dueOn: string | null
  },
  fallback: Row | undefined
): Row {
  return {
    id: view.id,
    doc_type: view.doc_type,
    status: view.status,
    doc_number: view.doc_number,
    party_id: view.party_id,
    party_name:
      fallback?.party_name ?? view.render_document?.customer?.name ?? null,
    party_name_provenance: fallback?.party_name_provenance,
    originating_document_id: view.originating_document_id,
    total: view.render_document?.amounts.total ?? fallback?.total ?? "0.00",
    item_count: view.lines.length,
    posted_at: view.posted_at,
    transaction_date: view.transaction_date ?? fallback?.transaction_date,
    transaction_date_source:
      view.transaction_date_source ?? fallback?.transaction_date_source,
    transaction_sequence:
      view.transaction_sequence ?? fallback?.transaction_sequence,
    search_text: fallback?.search_text ?? "",
    outstanding_amount: payment.outstanding,
    due_on: payment.dueOn,
    payment_state: payment.state ?? fallback?.payment_state ?? "not_applicable",
    reversed: invoiceIsReversed(view, null, fallback),
    has_returns: fallback?.has_returns ?? false,
  }
}
