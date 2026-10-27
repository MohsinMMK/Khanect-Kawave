import { HugeiconsIcon } from "@hugeicons/react"
import { ReceiptDollarIcon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { numberCell } from "@/lib/export-table"
import type { RecordsTableColumn } from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import { Button } from "@/components/ui/button"
import { formatBusinessDate } from "@/lib/qatar"
import type { ExpenseRegisterRow, ExpenseSortKey } from "@/lib/api-registers"
import type { RegisterSort } from "@/lib/register-state"
import { methodsText } from "./register-state"
import { RecordStatusDot } from "./register-parts"

/**
 * The Expenses register's columns (the record sheet is in expense-sheet): every saved
 * expense with its category, account, payment and note. A saved expense
 * never changes here; the sheet opens its document.
 */

export const EXPENSE_SORT_KEYS: readonly ExpenseSortKey[] = [
  "date",
  "amount",
  "number",
  "category",
]
export const DEFAULT_EXPENSE_SORT: RegisterSort<ExpenseSortKey> = "date_desc"
export const EXPENSE_SORT_OPTIONS: readonly RegisterSortOption<ExpenseSortKey>[] =
  [
    {
      key: "date",
      label: "Date",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "amount",
      label: "Amount",
      directions: ["Lowest first", "Highest first"],
      initial: "desc",
    },
    {
      key: "number",
      label: "Number",
      directions: ["First to last", "Last to first"],
      initial: "desc",
    },
    {
      key: "category",
      label: "Category",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
  ]

type ExpenseColumn =
  | "number"
  | "date"
  | "category"
  | "account"
  | "amount"
  | "method"
  | "note"
  | "staff"
  | "status"
type OptionalExpenseColumn = Exclude<ExpenseColumn, "number">
export const EXPENSE_COLUMN_IDS: readonly ExpenseColumn[] = [
  "number",
  "date",
  "category",
  "account",
  "amount",
  "method",
  "note",
  "staff",
  "status",
]
export const OPTIONAL_EXPENSE_COLUMNS: readonly RegisterColumnOption<OptionalExpenseColumn>[] =
  [
    { id: "date", label: "Date" },
    { id: "category", label: "Category" },
    { id: "account", label: "Account" },
    { id: "amount", label: "Amount" },
    { id: "method", label: "Paid by" },
    { id: "note", label: "Note" },
    { id: "staff", label: "Saved by" },
    { id: "status", label: "Status" },
  ]
export const DEFAULT_HIDDEN_EXPENSE_COLUMNS: readonly OptionalExpenseColumn[] =
  ["account", "staff"]

export function accountText(row: ExpenseRegisterRow) {
  return [row.account_code, row.account_name].filter(Boolean).join(" · ")
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
export function expenseColumns(
  onOpen: (row: ExpenseRegisterRow) => void
): Record<ExpenseColumn, RecordsTableColumn<ExpenseRegisterRow>> {
  return {
    number: {
      id: "number",
      header: "Expense",
      sortKey: "number",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <IconTile size="sm">
            <HugeiconsIcon icon={ReceiptDollarIcon} aria-hidden="true" />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="max-w-full min-w-0 shrink whitespace-nowrap"
            aria-label={`Show expense ${row.doc_number}`}
            title={row.doc_number}
            onClick={() => onOpen(row)}
          >
            <bdi className="min-w-0 truncate">{row.doc_number}</bdi>
          </Button>
        </span>
      ),
    },
    date: {
      id: "date",
      header: "Date",
      sortKey: "date",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatBusinessDate(row.transaction_date),
    },
    category: {
      id: "category",
      header: "Category",
      sortKey: "category",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.category_name} />,
    },
    account: {
      id: "account",
      header: "Account",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={accountText(row)} />,
    },
    amount: {
      id: "amount",
      header: "Amount",
      sortKey: "amount",
      numeric: true,
      width: "money",
      hideable: true,
      cell: (row) => <MoneyText value={row.amount} />,
      exportValue: (row) => numberCell(row.amount),
    },
    method: {
      id: "method",
      header: "Paid by",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => methodsText(row.methods),
    },
    note: {
      id: "note",
      header: "Note",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.memo} />,
    },
    staff: {
      id: "staff",
      header: "Saved by",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.staff_name} />,
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      cell: (row) => <RecordStatusDot status={row.status} />,
    },
  }
}
