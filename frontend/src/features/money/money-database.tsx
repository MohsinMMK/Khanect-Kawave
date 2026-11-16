import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  CreditCardIcon,
  Money03Icon,
  Note01Icon,
  UserAccountIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
} from "@/components/database/database-cells"
import type {
  DatabaseColumn,
  DatabaseFilter,
  DatabaseGroup,
  DatabaseOption,
  DatabaseRule,
  DatabaseSort,
  DatabaseView,
} from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import type {
  RegisterPaymentMethod,
  RegisterRecordStatus,
  RegisterSortDirection,
} from "@/lib/api-registers"
import { formatBusinessDate, shopToday } from "@/lib/shop-time"
import { dateRange } from "@/features/trade-in/trade-in-database"
import {
  anyOfValues,
  columnServerRules,
  dayRangeOfRules,
  intersectRanges,
} from "@/components/database/database-server-rules"

import { PAYMENT_METHOD_OPTIONS, methodsText } from "./money-words"

/*
 * What the Payments and Expenses databases share (DESIGN.md "Database
 * views"): the Saved or Cancelled status, the Paid by choices, the Date
 * ranges counted in the shop's own days, the server query parts and the
 * columns both registers show. A saved payment or expense is a posted
 * record, so none of it edits in place.
 */

/** The fields every saved payment and expense row carries. */
type MoneyRecordRow = {
  amount: string
  transaction_date: string
  methods: RegisterPaymentMethod[]
  memo: string
  staff_name: string | null
  status: RegisterRecordStatus
}

export const RECORD_STATUS_CHOICES: readonly DatabaseOption[] = [
  { value: "posted", label: "Saved", tone: "success" },
  { value: "cancelled", label: "Cancelled", tone: "destructive" },
]

export const STATUS_LOCKED =
  "A record's status changes only when it is cancelled"

const RECORD_STATUSES: readonly RegisterRecordStatus[] = ["posted", "cancelled"]

/** The server sort for a view's first sort key, or `fallback`. */
export function moneySortOf<K extends string>(
  sort: DatabaseSort | null,
  keys: Record<string, K>,
  fallback: `${K}_${RegisterSortDirection}`
): `${K}_${RegisterSortDirection}` {
  const key = sort ? keys[sort.column] : undefined
  return key && sort ? `${key}_${sort.dir}` : fallback
}

/**
 * The choices the server is asked for (any of them): the filter's `chip`
 * and a column's "Is any of" rules, together, out of the `known` values.
 * When they leave none, nothing is sent and the rows' own rule test
 * (`passesServerRules`) shows nothing.
 */
export function allowedChoices<V extends string>(
  known: readonly V[],
  chip: string | undefined,
  rules: readonly DatabaseRule[],
  column: string
): V[] | undefined {
  const allowed = anyOfValues(columnServerRules(rules, column))
  const chosen = known.find((value) => value === chip)
  const values = chosen
    ? allowed && !allowed.includes(chosen)
      ? []
      : [chosen]
    : allowed
      ? known.filter((value) => allowed.includes(value))
      : []
  return values.length ? values : undefined
}

/**
 * The status the server is asked for: the Status filter, else a Status
 * rule that allows one status (`rules` are the view's server rules).
 */
export function recordStatusOf(
  view: DatabaseView,
  rules: readonly DatabaseRule[] = []
): RegisterRecordStatus | undefined {
  const allowed = anyOfValues(columnServerRules(rules, "status"))
  const wanted =
    view.filters.status?.[0] ?? (allowed?.length === 1 ? allowed[0] : undefined)
  return RECORD_STATUSES.find((status) => status === wanted)
}

export const METHOD_CHOICES: readonly DatabaseOption[] =
  PAYMENT_METHOD_OPTIONS.map(({ value, label }) => ({ value, label }))

const PAYMENT_METHODS = PAYMENT_METHOD_OPTIONS.map((option) => option.value)

/** The methods the server is asked for: the Paid by filter and rules. */
export function paymentMethodsOf(
  view: DatabaseView,
  rules: readonly DatabaseRule[] = []
): RegisterPaymentMethod[] | undefined {
  return allowedChoices(
    PAYMENT_METHODS,
    view.filters.method?.[0],
    rules,
    "method"
  )
}

type DatePreset = Parameters<typeof dateRange>[0]

const DATE_CHOICES: readonly (DatabaseOption & { value: DatePreset })[] = [
  { value: "today", label: "Today" },
  { value: "last-7-days", label: "Last 7 days" },
  { value: "last-30-days", label: "Last 30 days" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "this-year", label: "This year" },
]

/**
 * The view's Date filter and Date rules as inclusive business dates; either
 * end may be open. Rules the range cannot say (Is empty) are tested on the
 * rows the server sends.
 */
export function viewDateRange(
  view: DatabaseView,
  today: string = shopToday(),
  rules: readonly DatabaseRule[] = []
): { from?: string; to?: string } {
  const preset = DATE_CHOICES.find(
    (option) => option.value === view.filters.date?.[0]
  )
  const chip = preset ? dateRange(preset.value, today) : {}
  const ruled = dayRangeOfRules(columnServerRules(rules, "date"), today)
  const { from, to } = intersectRanges(chip, ruled)
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) }
}

/**
 * The query parts Payments and Expenses share: the Paid by, Status and
 * Date filters and the rules the server can say on them.
 */
export function moneyRecordQueryOf(
  view: DatabaseView,
  rules: readonly DatabaseRule[],
  today?: string
): {
  methods?: RegisterPaymentMethod[]
  status?: RegisterRecordStatus
  from?: string
  to?: string
} {
  return {
    methods: paymentMethodsOf(view, rules),
    status: recordStatusOf(view, rules),
    ...viewDateRange(view, today, rules),
  }
}

export function statusFilter(): DatabaseFilter {
  return {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    anyLabel: "Any status",
    options: RECORD_STATUS_CHOICES,
  }
}

export function methodFilter(): DatabaseFilter {
  return {
    id: "method",
    label: "Paid by",
    icon: CreditCardIcon,
    anyLabel: "Any method",
    options: METHOD_CHOICES,
  }
}

export function dateFilter(): DatabaseFilter {
  return {
    id: "date",
    label: "Date",
    icon: Calendar03Icon,
    anyLabel: "Any date",
    options: DATE_CHOICES,
  }
}

/** The Status board: Saved and Cancelled, moved only by cancelling. */
export function recordStatusGroup<
  R extends MoneyRecordRow,
>(): DatabaseGroup<R> {
  return {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    options: RECORD_STATUS_CHOICES,
    of: (row) => row.status,
    locked: STATUS_LOCKED,
  }
}

/** The business date a payment or expense was saved for. */
export function recordDateColumn<
  R extends MoneyRecordRow,
>(): DatabaseColumn<R> {
  return {
    id: "date",
    label: "Date",
    icon: Calendar03Icon,
    width: 150,
    type: "date",
    // The list endpoint narrows by `date_from` and `date_to`.
    serverFilter: true,
    sortable: true,
    filter: "date",
    value: (row) => row.transaction_date,
    preview: (row) => formatBusinessDate(row.transaction_date),
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {formatBusinessDate(row.transaction_date)}
      </DatabaseReadCell>
    ),
  }
}

/**
 * A read-only money column over a decimal amount; a null amount is blank.
 * `totals` says which rows enter Sum and Average (`inCalc`), or keeps them
 * off the column menu (`noSum`) for figures that add up to nothing real.
 */
export function moneyColumn<R>(
  id: string,
  label: string,
  amount: (row: R) => string | null,
  totals: Pick<DatabaseColumn<R>, "inCalc" | "noSum"> = {}
): DatabaseColumn<R> {
  return {
    id,
    label,
    icon: Money03Icon,
    width: 150,
    type: "money",
    numeric: true,
    money: true,
    ...totals,
    sortable: true,
    value: (row) => {
      const value = amount(row)
      return value === null ? null : Number(value)
    },
    preview: (row) => {
      const value = amount(row)
      return value === null ? null : <MoneyText value={value} />
    },
    cell: (row) => {
      const value = amount(row)
      return (
        <DatabaseReadCell numeric>
          {value === null ? null : <MoneyText value={value} />}
        </DatabaseReadCell>
      )
    },
  }
}

/** The record's amount; `totals` as for `moneyColumn`. */
export function recordAmountColumn<R extends MoneyRecordRow>(
  totals: Pick<DatabaseColumn<R>, "inCalc" | "noSum">
): DatabaseColumn<R> {
  return moneyColumn<R>("amount", "Amount", (row) => row.amount, totals)
}

/** How a payment or expense was paid ("Cash, Card"). */
export function recordMethodColumn<
  R extends MoneyRecordRow,
>(): DatabaseColumn<R> {
  return {
    id: "method",
    label: "Paid by",
    icon: CreditCardIcon,
    width: 160,
    type: "tags",
    options: METHOD_CHOICES,
    // The list endpoint takes any of several methods (`method`).
    serverFilter: true,
    filter: "method",
    value: (row) => methodsText(row.methods),
    filterValue: (row) => row.methods,
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {methodsText(row.methods)}
      </DatabaseReadCell>
    ),
  }
}

/** The note and the staff member who saved the record. */
export function recordNoteAndStaffColumns<
  R extends MoneyRecordRow,
>(): DatabaseColumn<R>[] {
  return [
    {
      id: "note",
      label: "Note",
      icon: Note01Icon,
      width: 240,
      type: "text",
      value: (row) => row.memo,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.memo}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "staff",
      label: "Saved by",
      icon: UserAccountIcon,
      width: 170,
      type: "text",
      value: (row) => row.staff_name ?? "",
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.staff_name}</bdi>
        </DatabaseReadCell>
      ),
    },
  ]
}

/** Saved or Cancelled; it changes only when the record is cancelled. */
export function recordStatusColumn<
  R extends MoneyRecordRow,
>(): DatabaseColumn<R> {
  return {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    width: 150,
    type: "status",
    options: RECORD_STATUS_CHOICES,
    // The list endpoint narrows to one status (`status`).
    serverFilter: true,
    filter: "status",
    group: "status",
    hint: STATUS_LOCKED,
    value: (row) => row.status,
    preview: (row) => (row.status === "cancelled" ? "Cancelled" : "Saved"),
    cell: (row, wrapped) => (
      <DatabaseSelectCell
        readOnly
        value={row.status}
        label="Status"
        options={RECORD_STATUS_CHOICES}
        wrapped={wrapped}
      />
    ),
  }
}
