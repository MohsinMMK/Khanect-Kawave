import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  Folder01Icon,
  ReceiptDollarIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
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
  ExpenseRegisterRow,
  ExpenseSortKey,
  RegisterPaymentMethod,
  RegisterRecordStatus,
  RegisterSortDirection,
} from "@/lib/api-registers"

import {
  firstSort,
  passesServerRules,
  serverRules,
} from "@/components/database/database-server-rules"

import {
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
 * The Expenses register as a shared database (DESIGN.md "Database
 * views"): every saved expense with its category, account, payment and
 * note. A saved expense is a posted record, so every cell only shows; it
 * changes only when it is cancelled. Categories are the editable master
 * data, in the Expense categories task. Filters, search and sort go to the
 * server; a view keeps them in this browser.
 */

export const EXPENSE_VIEWS_STORAGE_KEY = "kawave.expenses.views.v1"

const SECONDARY_COLUMNS = ["account", "staff", "note"]
const CARD_HIDDEN = [...SECONDARY_COLUMNS, "number", "method", "status", "date"]

export const DEFAULT_EXPENSE_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All expenses",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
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

/** Columns the server sorts by, keyed by column id. */
const SORT_COLUMNS: Record<string, ExpenseSortKey> = {
  number: "number",
  date: "date",
  category: "category",
  amount: "amount",
}

export type ExpenseSort = `${ExpenseSortKey}_${RegisterSortDirection}`

export function expenseSortOf(sort: DatabaseSort | null): ExpenseSort {
  return moneySortOf(sort, SORT_COLUMNS, "date_desc")
}

/** What the register asks the server for. */
export type ExpenseQuery = {
  category?: string
  /** Any of these methods. */
  methods?: RegisterPaymentMethod[]
  status?: RegisterRecordStatus
  /** Inclusive shop business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  search: string
  sort: ExpenseSort
}

/**
 * The server query a view and the settled search ask for: its filters,
 * the Date, Paid by and Status rules the server can say (`serverFilter`)
 * and the first sort key. Category rules read the category's name, which
 * the server does not filter by, so they narrow the loaded rows.
 */
export function expenseQueryOf(
  view: DatabaseView,
  settledSearch: string,
  today?: string
): ExpenseQuery {
  return {
    category: view.filters.category?.[0] || undefined,
    ...moneyRecordQueryOf(view, serverRules(view, EXPENSE_COLUMNS), today),
    search: settledSearch,
    sort: expenseSortOf(firstSort(view)),
  }
}

/** Whether a sent row passes the view's server rules exactly. */
export function expensePassesRules(
  row: ExpenseRegisterRow,
  view: DatabaseView
): boolean {
  return passesServerRules(row, view, EXPENSE_COLUMNS)
}

/** The filters; `categories` are the shop's active expense categories. */
export function expenseFilters(
  categories: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "category",
      label: "Category",
      icon: Folder01Icon,
      anyLabel: "Any category",
      options: categories,
    },
    methodFilter(),
    statusFilter(),
    dateFilter(),
  ]
}

export function expenseGroups(): DatabaseGroup<ExpenseRegisterRow>[] {
  return [recordStatusGroup<ExpenseRegisterRow>()]
}

export function accountText(row: ExpenseRegisterRow) {
  return [row.account_code, row.account_name].filter(Boolean).join(" · ")
}

function expenseTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={ReceiptDollarIcon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** Every Expenses column; a saved expense never changes in place. */
export function expenseColumns(): DatabaseColumn<ExpenseRegisterRow>[] {
  return [
    {
      id: "number",
      label: "Expense",
      icon: ReceiptDollarIcon,
      width: 200,
      title: true,
      type: "identifier",
      sortable: true,
      value: (row) => row.doc_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {expenseTile()}
          <DatabaseTextCell
            title
            value={row.doc_number}
            label="Expense"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    recordDateColumn<ExpenseRegisterRow>(),
    {
      id: "category",
      label: "Category",
      icon: Folder01Icon,
      width: 200,
      // Choices come from the loaded rows' category names.
      type: "select",
      sortable: true,
      filter: "category",
      hint: "A saved expense keeps the category it was recorded with",
      value: (row) => row.category_name ?? "",
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.category_name}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "account",
      label: "Account",
      icon: BookOpen01Icon,
      width: 220,
      type: "text",
      value: (row) => accountText(row),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{accountText(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    // A cancelled expense is no spend: it stays out of Sum and Average.
    recordAmountColumn<ExpenseRegisterRow>({
      inCalc: (row) => row.status !== "cancelled",
    }),
    recordMethodColumn<ExpenseRegisterRow>(),
    ...recordNoteAndStaffColumns<ExpenseRegisterRow>(),
    recordStatusColumn<ExpenseRegisterRow>(),
  ]
}

/** The columns, made once for the rows' rule test. */
const EXPENSE_COLUMNS = expenseColumns()

/** How an expense reads on a card or a list row. */
export function expenseFace(row: ExpenseRegisterRow): DatabaseFace {
  return {
    title: row.doc_number,
    leading: expenseTile(),
    subtitle: row.category_name ?? undefined,
    muted: row.status === "cancelled",
  }
}

/** The name screen readers give a row ("Select EXP-0004, Rent"). */
export function expenseRowLabel(row: ExpenseRegisterRow) {
  return row.category_name
    ? `${row.doc_number}, ${row.category_name}`
    : row.doc_number
}
