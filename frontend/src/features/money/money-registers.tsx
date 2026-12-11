import { useMemo, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Money01Icon,
  MoneyReceive01Icon,
  ReceiptDollarIcon,
} from "@hugeicons/core-free-icons"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import {
  viewRules,
  type DatabaseOption,
} from "@/components/database/database-model"
import type {
  DatabaseLegacyLink,
  DatabaseRegisterDefinition,
  DatabaseRegisterPlace,
} from "@/components/database/use-database-register-page"
import type {
  WorkspaceToolbarMoreAction,
  WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { fetchExpenseCategories } from "@/lib/api"
import {
  fetchExpenseRegister,
  fetchPaymentRegister,
  type ExpenseRegisterRow,
  type PaymentRegisterRow,
  type RegisterRecordStatus,
} from "@/lib/api-registers"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"

import {
  DEFAULT_EXPENSE_VIEWS,
  EXPENSE_VIEWS_STORAGE_KEY,
  expenseColumns,
  expenseFace,
  expenseFilters,
  expenseGroups,
  expensePassesRules,
  expenseQueryOf,
  expenseRowLabel,
  type ExpenseQuery,
} from "./expense-database"
import { EXPENSE_LAYOUT_STORAGE_KEY, ExpenseSheet } from "./expense-sheet"
import type { MoneySearch } from "./money-search"
import {
  CASHIER_PAYMENT_VIEWS_STORAGE_KEY,
  PAYMENT_VIEWS_STORAGE_KEY,
  defaultPaymentViews,
  paymentColumns,
  paymentFace,
  paymentFilters,
  paymentGroups,
  paymentPassesRules,
  paymentQueryOf,
  paymentRowLabel,
  type PaymentQuery,
} from "./payment-database"
import { PAYMENT_LAYOUT_STORAGE_KEY, PaymentSheet } from "./payment-sheet"

/**
 * The Payments and Expenses registers on the Cash & payments page, each one
 * `DatabaseRegisterPage` definition (DESIGN.md "Register page"): the page's
 * register switch in the title band, then the saved views with server
 * search, filters and sort, Load more, a status board whose lanes load
 * their own pages, and a record in the side peek or on its full page. A
 * saved payment or expense is a posted record, so its cells only show.
 * Taking a payment or recording an expense stays the existing Money task,
 * opened through `task` in the URL; New starts it.
 */

type RegisterProps = {
  search: MoneySearch
  onSearchChange: (patch: Partial<MoneySearch>) => void
  /** The same change as a new history entry (a record's full page). */
  onSearchPush?: (patch: Partial<MoneySearch>) => void
  /** The page's register switch, inside its `Tabs` root. */
  titleBand: { view?: ReactNode; actions?: ReactNode }
  /** The page's main task for this register, started by New. */
  primaryAction: WorkspaceToolbarPrimaryAction | null
  moreActions: readonly WorkspaceToolbarMoreAction[]
}

/** What an old link carried that the saved views now hold. */
const LEGACY_CLEAR = {
  view: undefined,
  kind: undefined,
  method: undefined,
  status: undefined,
  category: undefined,
  from: undefined,
  to: undefined,
  sort: undefined,
  page: undefined,
} satisfies Partial<MoneySearch>

const paymentId = (row: PaymentRegisterRow) => row.id
const expenseId = (row: ExpenseRegisterRow) => row.id

function fetchPayments(
  query: PaymentQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  return fetchPaymentRegister(
    {
      direction: query.direction,
      kind: query.kinds,
      method: query.methods,
      status: query.status,
      date_from: query.from,
      date_to: query.to,
      search: query.search || undefined,
      sort: query.sort,
      offset,
      limit,
    },
    signal
  )
}

function paymentRegisterKey(query: PaymentQuery, limit: number) {
  return businessQueryKey([
    "documents",
    "payment-register",
    JSON.stringify(query),
    limit,
  ])
}

function fetchExpenses(
  query: ExpenseQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  return fetchExpenseRegister(
    {
      category_id: query.category,
      method: query.methods,
      status: query.status,
      date_from: query.from,
      date_to: query.to,
      search: query.search || undefined,
      sort: query.sort,
      offset,
      limit,
    },
    signal
  )
}

function expenseRegisterKey(query: ExpenseQuery, limit: number) {
  return businessQueryKey([
    "documents",
    "expense-register",
    JSON.stringify(query),
    limit,
  ])
}

/**
 * A status board's lane: the view's query narrowed to one status, or no
 * lane when the view already keeps another status. A payment's or an
 * expense's status changes only when it is cancelled, so cards do not move
 * between lanes.
 */
function statusLane<Q extends { status?: RegisterRecordStatus }>(
  query: Q,
  option: DatabaseOption
): Q | null {
  if (query.status && query.status !== option.value) return null
  return { ...query, status: option.value as RegisterRecordStatus }
}

const PAYMENT_VIEW_WORDS = {
  payments: {
    empty: "No payments yet",
    filteredEmpty: "No matching payments",
  },
  in: { empty: "No money in yet", filteredEmpty: "No matching money in" },
  out: { empty: "No money out yet", filteredEmpty: "No matching money out" },
} as const

/** Old `/money` links: `view=received` or `view=paid`, and the filters. */
const PAYMENT_LEGACY: readonly DatabaseLegacyLink<MoneySearch>[] = [
  {
    when: (search) =>
      Boolean(
        search.view === "received" ||
        search.view === "paid" ||
        search.kind ||
        search.method ||
        search.status ||
        search.from ||
        search.to ||
        search.sort ||
        search.page
      ),
    view: (view, search) =>
      (search.view === "received" && view.id === "in") ||
      (search.view === "paid" && view.id === "out"),
    filters: (search) => ({
      ...(search.kind ? { kind: [search.kind] } : {}),
      ...(search.method ? { method: [search.method] } : {}),
      ...(search.status ? { status: [search.status] } : {}),
    }),
    drop: LEGACY_CLEAR,
  },
]

/** Old links carried the filters; the URL's `view` is the page's own tab. */
const EXPENSE_LEGACY: readonly DatabaseLegacyLink<MoneySearch>[] = [
  {
    when: (search) =>
      Boolean(
        search.category ||
        search.method ||
        search.status ||
        search.from ||
        search.to ||
        search.sort ||
        search.page
      ),
    filters: (search) => ({
      ...(search.category ? { category: [search.category] } : {}),
      ...(search.method ? { method: [search.method] } : {}),
      ...(search.status ? { status: [search.status] } : {}),
    }),
    drop: { ...LEGACY_CLEAR, view: "expenses" },
  },
]

function paymentDefinition(
  customerOnly: boolean
): DatabaseRegisterDefinition<PaymentRegisterRow, PaymentQuery> {
  return {
    title: "Cash & payments",
    icon: Money01Icon,
    moreLabel: "More money actions",
    noun: ["payment", "payments"],
    label: () => "Payments",
    views: {
      storageKey: customerOnly
        ? CASHIER_PAYMENT_VIEWS_STORAGE_KEY
        : PAYMENT_VIEWS_STORAGE_KEY,
      defaults: defaultPaymentViews(customerOnly),
      firstGroup: "status",
    },
    columns: paymentColumns(customerOnly),
    filters: paymentFilters(customerOnly),
    groups: paymentGroups(customerOnly),
    rowId: paymentId,
    rowLabel: paymentRowLabel,
    face: paymentFace,
    rowMuted: (row) => row.status === "cancelled",
    // The server's range and choices, then every server rule exactly.
    rowInView: (row, view) => paymentPassesRules(row, view, customerOnly),
    search: {
      label: "Search payments",
      placeholder: "Find number, customer, supplier or note",
    },
    source: {
      kind: "paged",
      queryOf: (view, search) => paymentQueryOf(view, search, customerOnly),
      queryKey: paymentRegisterKey,
      fetchPage: fetchPayments,
      lanes: { status: statusLane },
    },
    empty: {
      icon: MoneyReceive01Icon,
      words: ({ searched, view }) => {
        // A view's own filters are the view; the search narrows it.
        const filtered =
          searched ||
          Object.entries(view.filters).some(
            ([id, values]) => id !== "direction" && values.length > 0
          ) ||
          viewRules(view).length > 0
        const direction = paymentQueryOf(view, "", customerOnly).direction
        const words =
          PAYMENT_VIEW_WORDS[
            direction === "in" ? "in" : direction === "out" ? "out" : "payments"
          ]
        return {
          title: filtered ? words.filteredEmpty : words.empty,
          description: filtered
            ? "Try another number, name, type, method or date."
            : undefined,
          filtered,
        }
      },
      // Money in and Money out keep their direction.
      keepFilters: (view) =>
        view.filters.direction ? { direction: view.filters.direction } : {},
    },
    loadError: {
      title: "Could not load payments",
      recovery:
        "Payments could not be loaded. Check the connection and try again.",
    },
  }
}

export function PaymentsRegister({
  customerOnly,
  search,
  onSearchChange,
  onSearchPush,
  titleBand,
  primaryAction,
  moreActions,
}: RegisterProps & {
  /** Cashiers see customer payments only. */
  customerOnly: boolean
}) {
  const definition = useMemo(
    () => paymentDefinition(customerOnly),
    [customerOnly]
  )
  return (
    <DatabaseRegisterPage
      definition={definition}
      url={{ search, onChange: onSearchChange, onPush: onSearchPush, pin: {} }}
      legacy={PAYMENT_LEGACY}
      titleBand={titleBand}
      moreActions={moreActions}
      newRecord={{
        allowed: Boolean(primaryAction),
        label: "New payment",
        start: primaryAction?.onClick,
        inLanes: false,
        saved: "Payment saved.",
      }}
      record={{
        key: "payment",
        layoutStorageKey: PAYMENT_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <PaymentSheet
            paymentId={slot.id}
            row={slot.row}
            customerOnly={customerOnly}
            onClose={slot.onClose}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
    />
  )
}

function expenseDefinition(
  categoryOptions: readonly DatabaseOption[],
  place: DatabaseRegisterPlace | undefined
): DatabaseRegisterDefinition<ExpenseRegisterRow, ExpenseQuery> {
  return {
    title: place?.title ?? "Cash & payments",
    icon: place?.icon ?? Money01Icon,
    moreLabel: "More money actions",
    noun: ["expense", "expenses"],
    label: () => "Expenses",
    views: {
      storageKey: EXPENSE_VIEWS_STORAGE_KEY,
      defaults: DEFAULT_EXPENSE_VIEWS,
      ...place?.views,
      firstGroup: "status",
    },
    columns: expenseColumns(),
    filters: expenseFilters(categoryOptions),
    groups: expenseGroups(),
    rowId: expenseId,
    rowLabel: expenseRowLabel,
    face: expenseFace,
    rowMuted: (row) => row.status === "cancelled",
    rowInView: expensePassesRules,
    search: {
      label: "Search expenses",
      placeholder: "Find number, category or note",
    },
    source: {
      kind: "paged",
      queryOf: expenseQueryOf,
      queryKey: expenseRegisterKey,
      fetchPage: fetchExpenses,
      lanes: { status: statusLane },
    },
    empty: {
      icon: ReceiptDollarIcon,
      words: ({ searched, view }) => {
        const filtered =
          searched ||
          Object.values(view.filters).some((values) => values.length > 0) ||
          viewRules(view).length > 0
        return {
          title: filtered ? "No matching expenses" : "No expenses yet",
          description: filtered
            ? "Try another number, category, method or date."
            : undefined,
          filtered,
        }
      },
      keepFilters: () => ({}),
    },
    loadError: {
      title: "Could not load expenses",
      recovery:
        "Expenses could not be loaded. Check the connection and try again.",
    },
  }
}

export function ExpensesRegister({
  search,
  onSearchChange,
  onSearchPush,
  titleBand,
  primaryAction,
  moreActions,
  place,
}: RegisterProps & {
  /** Shown as one of another page's tabs (the Till). */
  place?: DatabaseRegisterPlace
}) {
  const categories = useQuery({
    queryKey: keys.expenseCategories,
    queryFn: () => fetchExpenseCategories(true),
  })
  const categoryOptions = useMemo<DatabaseOption[]>(
    () =>
      (categories.data ?? [])
        .filter((item) => item.is_active)
        .map((item) => ({ value: item.id, label: item.name })),
    [categories.data]
  )
  const definition = useMemo(
    () => expenseDefinition(categoryOptions, place),
    [categoryOptions, place]
  )
  return (
    <DatabaseRegisterPage
      definition={definition}
      url={{
        search,
        onChange: onSearchChange,
        onPush: onSearchPush,
        pin: place?.pin ?? { view: "expenses" },
      }}
      legacy={EXPENSE_LEGACY}
      titleBand={titleBand}
      moreActions={moreActions}
      newRecord={{
        allowed: Boolean(primaryAction),
        label: "New expense",
        start: primaryAction?.onClick,
        inLanes: false,
        saved: "Expense saved.",
      }}
      record={{
        key: "expense",
        layoutStorageKey: EXPENSE_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <ExpenseSheet
            expenseId={slot.id}
            row={slot.row}
            onClose={slot.onClose}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
    />
  )
}
