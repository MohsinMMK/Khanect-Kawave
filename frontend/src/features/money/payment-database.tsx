import { HugeiconsIcon } from "@hugeicons/react"
import {
  Invoice01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  Tag01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { recordLink } from "@/components/database/database-links-model"
import { propertyColumn } from "@/components/database/database-property"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import type {
  PaymentKind,
  PaymentRegisterRow,
  PaymentSortKey,
  RegisterRecordStatus,
  RegisterSortDirection,
  RegisterPaymentMethod,
} from "@/lib/api-registers"
import { staffLabel } from "@/lib/staff-labels"

import {
  firstSort,
  passesServerRules,
  serverRules,
} from "@/components/database/database-server-rules"

import {
  allowedChoices,
  dateFilter,
  methodFilter,
  moneyRecordQueryOf,
  moneySortOf,
  recordAmountColumn,
  recordDateColumn,
  recordMethodColumn,
  recordNoteAndStaffColumns,
  recordStatusColumn,
  recordStatusGroup,
  statusFilter,
} from "./money-database"

/*
 * The Payments register as a shared database (DESIGN.md "Database
 * views"): every customer payment, deposit and refund, and every supplier
 * payment, advance and refund, as saved. A saved payment is a posted
 * record, so every cell only shows; it changes only when it is cancelled.
 * Filters, search and sort go to the server; a view keeps them in this
 * browser. Money in and Money out are views of the Direction filter.
 */

export const PAYMENT_VIEWS_STORAGE_KEY = "kawave.payments.views.v1"
export const CASHIER_PAYMENT_VIEWS_STORAGE_KEY =
  "kawave.payments.cashier-views.v1"

const KIND_LABELS: Record<PaymentKind, string> = {
  customer_receipt: "Customer payment",
  customer_deposit: "Customer deposit",
  customer_deposit_refund: "Deposit refund",
  supplier_payment: "Supplier payment",
  supplier_advance: "Supplier advance",
  supplier_advance_refund: "Advance refund",
}

export function paymentKindLabel(kind: PaymentKind) {
  return KIND_LABELS[kind] ?? staffLabel(kind)
}

export function isCustomerPayment(kind: PaymentKind) {
  return kind.startsWith("customer_")
}

const KIND_ORDER = Object.keys(KIND_LABELS) as PaymentKind[]

/** The types a viewer sees: cashiers see customer payments only. */
function kindsFor(customerOnly: boolean): readonly PaymentKind[] {
  return customerOnly ? CUSTOMER_KINDS : KIND_ORDER
}

const CUSTOMER_KINDS = KIND_ORDER.filter(isCustomerPayment)

function kindChoices(customerOnly: boolean): DatabaseOption[] {
  return kindsFor(customerOnly).map((kind) => ({
    value: kind,
    label: KIND_LABELS[kind],
  }))
}

const DIRECTION_CHOICES: readonly DatabaseOption[] = [
  { value: "in", label: "Money in" },
  { value: "out", label: "Money out" },
]

const SECONDARY_COLUMNS = ["staff", "note", "covers"]
const CARD_HIDDEN = [...SECONDARY_COLUMNS, "number", "method", "status", "date"]

export function defaultPaymentViews(
  customerOnly: boolean
): readonly DatabaseView[] {
  return [
    makeView({
      id: "all",
      name: "All payments",
      layout: "table",
      hidden: SECONDARY_COLUMNS,
    }),
    ...(customerOnly
      ? []
      : [
          makeView({
            id: "in",
            name: "Money in",
            layout: "table",
            filters: { direction: ["in"] },
            hidden: SECONDARY_COLUMNS,
          }),
          makeView({
            id: "out",
            name: "Money out",
            layout: "table",
            filters: { direction: ["out"] },
            hidden: SECONDARY_COLUMNS,
          }),
        ]),
    makeView({
      id: "list",
      name: "List",
      layout: "list",
      hidden: CARD_HIDDEN,
    }),
    makeView({
      id: "board",
      name: "Board",
      layout: "board",
      group: "status",
      hidden: CARD_HIDDEN,
    }),
  ]
}

/** Columns the server sorts by, keyed by column id. */
const SORT_COLUMNS: Record<string, PaymentSortKey> = {
  number: "number",
  date: "date",
  party: "party",
  amount: "amount",
}

export type PaymentSort = `${PaymentSortKey}_${RegisterSortDirection}`

export function paymentSortOf(sort: DatabaseSort | null): PaymentSort {
  return moneySortOf(sort, SORT_COLUMNS, "date_desc")
}

/** What the register asks the server for. */
export type PaymentQuery = {
  direction?: "in" | "out"
  /** Any of these types. */
  kinds?: PaymentKind[]
  /** Any of these methods. */
  methods?: RegisterPaymentMethod[]
  status?: RegisterRecordStatus
  /** Inclusive shop business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  search: string
  sort: PaymentSort
}

/** The columns for everyone and for cashiers, made once for the rules. */
function columnsFor(customerOnly: boolean) {
  return customerOnly ? PAYMENT_COLUMNS.customerOnly : PAYMENT_COLUMNS.all
}

/**
 * The server query a view and the settled search ask for: its filters,
 * the Date, Type, Paid by and Status rules the server can say
 * (`serverFilter`) and the first sort key.
 */
export function paymentQueryOf(
  view: DatabaseView,
  settledSearch: string,
  customerOnly: boolean,
  today?: string
): PaymentQuery {
  const direction = view.filters.direction?.[0]
  const rules = serverRules(view, columnsFor(customerOnly))
  return {
    direction:
      direction === "in" || direction === "out" ? direction : undefined,
    // The Type filter and the Type rules' "Is any of", together.
    kinds: allowedChoices(
      kindsFor(customerOnly),
      view.filters.kind?.[0],
      rules,
      "type"
    ),
    ...moneyRecordQueryOf(view, rules, today),
    search: settledSearch,
    sort: paymentSortOf(firstSort(view)),
  }
}

/** Whether a sent row passes the view's server rules exactly. */
export function paymentPassesRules(
  row: PaymentRegisterRow,
  view: DatabaseView,
  customerOnly: boolean
): boolean {
  return passesServerRules(row, view, columnsFor(customerOnly))
}

export function paymentFilters(customerOnly: boolean): DatabaseFilter[] {
  return [
    ...(customerOnly
      ? []
      : [
          {
            id: "direction",
            label: "Direction",
            icon: MoneyReceive01Icon,
            anyLabel: "Money in and out",
            options: DIRECTION_CHOICES,
          },
        ]),
    {
      id: "kind",
      label: "Type",
      icon: Tag01Icon,
      anyLabel: "Any type",
      options: kindChoices(customerOnly),
    },
    methodFilter(),
    statusFilter(),
    dateFilter(),
  ]
}

export function paymentGroups(
  customerOnly: boolean
): DatabaseGroup<PaymentRegisterRow>[] {
  return [
    recordStatusGroup<PaymentRegisterRow>(),
    {
      id: "kind",
      label: "Type",
      icon: Tag01Icon,
      options: kindChoices(customerOnly),
      of: (row) => row.doc_type,
      locked: "A payment's type is set when it is saved",
    },
  ]
}

export function partyText(row: PaymentRegisterRow) {
  if (row.party_name) return row.party_name
  return row.party_id
    ? isCustomerPayment(row.doc_type)
      ? "Customer unavailable"
      : "Supplier unavailable"
    : "—"
}

export function coversText(row: PaymentRegisterRow) {
  return row.applied_to.map((applied) => applied.doc_number).join(", ")
}

function paymentTile(row: PaymentRegisterRow) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={row.direction === "in" ? MoneyReceive01Icon : MoneySend01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** Every Payments column; a saved payment never changes in place. */
export function paymentColumns(
  customerOnly: boolean
): DatabaseColumn<PaymentRegisterRow>[] {
  const kinds = kindChoices(customerOnly)
  return [
    {
      id: "number",
      label: "Payment",
      icon: MoneyReceive01Icon,
      width: 200,
      title: true,
      type: "identifier",
      sortable: true,
      value: (row) => row.doc_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {paymentTile(row)}
          <DatabaseTextCell
            title
            value={row.doc_number}
            label="Payment"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    recordDateColumn<PaymentRegisterRow>(),
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      width: 190,
      type: "select",
      options: kinds,
      // The list endpoint takes any of several types (`kind`).
      serverFilter: true,
      filter: "kind",
      group: "kind",
      hint: "A payment's type is set when it is saved",
      value: (row) => row.doc_type,
      preview: (row) => paymentKindLabel(row.doc_type),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.doc_type}
          label="Type"
          options={kinds}
          wrapped={wrapped}
        />
      ),
    },
    propertyColumn<PaymentRegisterRow>({
      type: "relation",
      id: "party",
      label: "Customer or supplier",
      icon: UserCircleIcon,
      width: 220,
      sortable: true,
      read: (row) =>
        recordLink(
          isCustomerPayment(row.doc_type) ? "customer" : "supplier",
          row.party_id,
          partyText(row)
        ),
    }),
    // Money in, money out and cancelled payments share this column, so
    // no Sum or Average: any one figure would read as a false total.
    recordAmountColumn<PaymentRegisterRow>({ noSum: true }),
    recordMethodColumn<PaymentRegisterRow>(),
    {
      id: "covers",
      label: "Paid for",
      icon: Invoice01Icon,
      width: 220,
      type: "text",
      value: (row) => coversText(row),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{coversText(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    ...recordNoteAndStaffColumns<PaymentRegisterRow>(),
    recordStatusColumn<PaymentRegisterRow>(),
  ]
}

const PAYMENT_COLUMNS = {
  all: paymentColumns(false),
  customerOnly: paymentColumns(true),
}

/** How a payment reads on a card or a list row. */
export function paymentFace(row: PaymentRegisterRow): DatabaseFace {
  return {
    title: row.doc_number,
    leading: paymentTile(row),
    subtitle: partyText(row),
    muted: row.status === "cancelled",
  }
}

/** The name screen readers give a row ("Select PAY-0004, Sara Ali"). */
export function paymentRowLabel(row: PaymentRegisterRow) {
  return `${row.doc_number}, ${partyText(row)}`
}
