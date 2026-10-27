import { pageSearchPatch } from "@/lib/route-search"
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Money01Icon,
  MoneyReceive01Icon,
  ReceiptDollarIcon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarMoreAction,
  type WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { fetchExpenseCategories } from "@/lib/api"
import {
  fetchExpenseRegister,
  fetchPaymentRegister,
  type ExpenseRegisterRow,
  type ExpenseSortKey,
  type PaymentKind,
  type PaymentRegisterRow,
  type PaymentSortKey,
} from "@/lib/api-registers"
import { keys } from "@/lib/query-keys"
import {
  readSort,
  useRegisterColumns,
  useRegisterPage,
  useTablePageSize,
} from "@/lib/register-state"
import { businessQueryKey } from "@/lib/session-runtime"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import {
  DEFAULT_EXPENSE_SORT,
  DEFAULT_HIDDEN_EXPENSE_COLUMNS,
  EXPENSE_COLUMN_IDS,
  EXPENSE_SORT_KEYS,
  EXPENSE_SORT_OPTIONS,
  OPTIONAL_EXPENSE_COLUMNS,
  expenseColumns,
} from "./expense-register"
import type { MoneyView, MoneySearch } from "./money-search"
import {
  CUSTOMER_PAYMENT_KIND_OPTIONS,
  DEFAULT_HIDDEN_PAYMENT_COLUMNS,
  DEFAULT_PAYMENT_SORT,
  OPTIONAL_PAYMENT_COLUMNS,
  PAYMENT_COLUMN_IDS,
  PAYMENT_KIND_OPTIONS,
  PAYMENT_SORT_KEYS,
  PAYMENT_SORT_OPTIONS,
  paymentColumns,
  paymentKindLabel,
} from "./payment-register"
import {
  PAYMENT_METHOD_OPTIONS,
  RECORD_STATUS_OPTIONS,
  dateRangeChips,
  paymentMethodLabel,
  recordStatusLabel,
} from "./register-state"
import { RegisterEmpty } from "@/components/register-empty"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { collectRegisterRows, exportColumnsFromTable } from "@/lib/export-table"
import { RegisterList } from "@/components/register-list"
import { DateRangeFields } from "./register-parts"
import { EXPENSE_LAYOUT_STORAGE_KEY, ExpenseSheet } from "./expense-sheet"
import { PAYMENT_LAYOUT_STORAGE_KEY, PaymentSheet } from "./payment-sheet"

/**
 * The Payments and Expenses registers on the Cash & payments page, on the
 * Customers standard: the shared header with the page's view tabs, server
 * search, filters and sort, the List with numbered pages, and a record sheet per
 * row. Taking a payment or recording an expense stays the existing Money
 * task, opened through `task` in the URL.
 */

type RegisterProps = {
  search: MoneySearch
  onSearchChange: (patch: Partial<MoneySearch>) => void
  /** The same change as a new history entry (a record's full page). */
  onSearchPush?: (patch: Partial<MoneySearch>) => void
  /** The page's view tabs, inside its `Tabs` root. */
  tabs: ReactNode
  primaryAction: WorkspaceToolbarPrimaryAction | null
  moreActions: readonly WorkspaceToolbarMoreAction[]
}

/** Money into the shop: customer payments and deposits, advance refunds. */
const MONEY_IN_KINDS: readonly PaymentKind[] = [
  "customer_receipt",
  "customer_deposit",
  "supplier_advance_refund",
]

function kindDirection(kind: PaymentKind): "in" | "out" {
  return MONEY_IN_KINDS.includes(kind) ? "in" : "out"
}

const PAYMENT_VIEW_WORDS: Record<
  Exclude<MoneyView, "expenses">,
  { caption: string; empty: string; filteredEmpty: string }
> = {
  payments: {
    caption: "Payments",
    empty: "No payments yet",
    filteredEmpty: "No matching payments",
  },
  received: {
    caption: "Money in",
    empty: "No money in yet",
    filteredEmpty: "No matching money in",
  },
  paid: {
    caption: "Money out",
    empty: "No money out yet",
    filteredEmpty: "No matching money out",
  },
}

export function PaymentsRegister({
  view,
  customerOnly,
  search,
  onSearchChange,
  onSearchPush,
  tabs,
  primaryAction,
  moreActions,
}: RegisterProps & {
  view: Exclude<MoneyView, "expenses">
  /** Cashiers see customer payments only. */
  customerOnly: boolean
}) {
  const words = PAYMENT_VIEW_WORDS[view]
  const direction: "in" | "out" | undefined =
    view === "received" ? "in" : view === "paid" ? "out" : undefined
  const kindOptions = (
    customerOnly ? CUSTOMER_PAYMENT_KIND_OPTIONS : PAYMENT_KIND_OPTIONS
  ).filter((option) => !direction || kindDirection(option.value) === direction)
  const kind = kindOptions.some((option) => option.value === search.kind)
    ? search.kind
    : undefined
  const [text, setText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const settledSearch = (search.q ?? "").trim()
  const sort = readSort(search.sort, PAYMENT_SORT_KEYS, DEFAULT_PAYMENT_SORT)
  const sortValue = `${sort.key}_${sort.direction}` as const
  function setSort(key: PaymentSortKey, next: "asc" | "desc") {
    const value = `${key}_${next}`
    onSearchChange({
      sort: value === DEFAULT_PAYMENT_SORT ? undefined : value,
    })
  }
  const columnState = useRegisterColumns({
    storageKey: "kawave.payments",
    ids: PAYMENT_COLUMN_IDS,
    optional: OPTIONAL_PAYMENT_COLUMNS,
    defaultHidden: DEFAULT_HIDDEN_PAYMENT_COLUMNS,
    onSort: (key, next) =>
      next
        ? setSort(key as PaymentSortKey, next)
        : onSearchChange({ sort: undefined }),
  })
  // The register row a view handed over, so the sheet shows it at once.
  const [openedRow, setOpenedRow] = useState<PaymentRegisterRow>()
  const sheetRow =
    openedRow && openedRow.id === search.payment ? openedRow : undefined
  // A payment opens as a drawer or a full page, the viewer's choice;
  // phones offer both, like customers. The page fills the workspace in
  // place of the register, which stays mounted beneath it.
  const sheetLayout = useSheetLayout(PAYMENT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const recordPage = useInPlaceRecordPage(search.payment)
  const recordPageOpened = recordPage.opened
  const pageOpen = sheetLayout.fullPage && Boolean(search.payment)
  const openRow = useCallback(
    (row: PaymentRegisterRow) => {
      setOpenedRow(row)
      // A full page gets its own history entry, so its Back returns here.
      if (sheetLayout.fullPage && onSearchPush) {
        recordPageOpened(row.id)
        onSearchPush({ payment: row.id })
      } else onSearchChange({ payment: row.id })
    },
    [onSearchChange, onSearchPush, sheetLayout.fullPage, recordPageOpened]
  )
  const columns = useMemo(() => {
    const byId = paymentColumns(openRow)
    return columnState.shownIds.map((id) => byId[id])
  }, [openRow, columnState.shownIds])

  const query = {
    direction,
    kind,
    method: search.method,
    status: search.status,
    from: search.from,
    to: search.to,
    search: settledSearch,
    sort: sortValue,
  }
  const exportColumns = useMemo(
    () => exportColumnsFromTable(columns),
    [columns]
  )
  const download = useRegisterDownload({
    name: "Payments",
    columns: exportColumns,
    load: (limit) =>
      collectRegisterRows(
        (offset, pageSize) =>
          fetchPaymentRegister({
            direction: query.direction,
            kind: query.kind ? [query.kind] : undefined,
            method: query.method ? [query.method] : undefined,
            status: query.status,
            date_from: query.from,
            date_to: query.to,
            search: query.search || undefined,
            sort: query.sort,
            offset,
            limit: pageSize,
          }),
        limit
      ),
  })
  const size = useTablePageSize("kawave.payments.page-size")
  const register = useRegisterPage<PaymentRegisterRow>({
    page: search.page ?? 1,
    onPageChange: (page) => onSearchChange(pageSearchPatch(page)),
    size,
    label: "Payments pages",
    queryKey: businessQueryKey([
      "documents",
      "payment-register",
      JSON.stringify(query),
    ]),
    fetchPage: (offset, limit, signal) =>
      fetchPaymentRegister(
        {
          direction: query.direction,
          kind: query.kind ? [query.kind] : undefined,
          method: query.method ? [query.method] : undefined,
          status: query.status,
          date_from: query.from,
          date_to: query.to,
          search: query.search || undefined,
          sort: query.sort,
          offset,
          limit,
        },
        signal
      ),
  })

  const appliedCount =
    (kind ? 1 : 0) +
    (search.method ? 1 : 0) +
    (search.status ? 1 : 0) +
    (search.from ? 1 : 0) +
    (search.to ? 1 : 0)
  const filtered = Boolean(settledSearch || appliedCount)
  const clearFilters = {
    kind: undefined,
    method: undefined,
    status: undefined,
    from: undefined,
    to: undefined,
  }
  const chips = [
    ...(kind
      ? [
          {
            key: "kind",
            kind: "Type",
            label: paymentKindLabel(kind),
            clearLabel: "Clear type filter",
            onClear: () => onSearchChange({ kind: undefined }),
          },
        ]
      : []),
    ...(search.method
      ? [
          {
            key: "method",
            kind: "Paid by",
            label: paymentMethodLabel(search.method),
            clearLabel: "Clear paid by filter",
            onClear: () => onSearchChange({ method: undefined }),
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            kind: "Status",
            label: recordStatusLabel(search.status),
            clearLabel: "Clear status filter",
            onClear: () => onSearchChange({ status: undefined }),
          },
        ]
      : []),
    ...dateRangeChips(search.from, search.to, onSearchChange),
  ]

  const sheet = (
    <PaymentSheet
      paymentId={search.payment}
      row={sheetRow}
      onClose={() => onSearchChange({ payment: undefined })}
      sheetLayout={sheetLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() =>
        recordPage.back(() => onSearchChange({ payment: undefined }))
      }
    />
  )

  return (
    <>
      {pageOpen ? sheet : null}
      <div className="contents" hidden={pageOpen}>
        <WorkspaceToolbar
          title="Cash & payments"
          phoneTitle="Money"
          titleIcon={Money01Icon}
          viewRow
          view={tabs}
          search={{
            id: "payment-search",
            label: "Search payments",
            placeholder: "Find number, customer, supplier or note",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            <RegisterDisplayMenu<
              PaymentSortKey,
              (typeof OPTIONAL_PAYMENT_COLUMNS)[number]["id"]
            >
              sortKey={sort.key}
              direction={sort.direction}
              options={PAYMENT_SORT_OPTIONS}
              onSortChange={setSort}
              columns={OPTIONAL_PAYMENT_COLUMNS}
              hiddenColumns={columnState.hidden}
              onToggleColumn={columnState.toggle}
            />
          }
          filters={{
            appliedCount,
            onClear: () => onSearchChange(clearFilters),
            children: (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="payment-kind-filter">Type</FieldLabel>
                  <AppSelect
                    id="payment-kind-filter"
                    placeholder="Any type"
                    clearLabel="Any type"
                    value={kind ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        kind: kindOptions.find(
                          (option) => option.value === value
                        )?.value,
                      })
                    }
                    options={kindOptions}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="payment-method-filter">
                    Paid by
                  </FieldLabel>
                  <AppSelect
                    id="payment-method-filter"
                    placeholder="Any method"
                    clearLabel="Any method"
                    value={search.method ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        method: PAYMENT_METHOD_OPTIONS.find(
                          (option) => option.value === value
                        )?.value,
                      })
                    }
                    options={PAYMENT_METHOD_OPTIONS}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="payment-status-filter">
                    Status
                  </FieldLabel>
                  <AppSelect
                    id="payment-status-filter"
                    placeholder="Any status"
                    clearLabel="Any status"
                    value={search.status ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        status: RECORD_STATUS_OPTIONS.find(
                          (option) => option.value === value
                        )?.value,
                      })
                    }
                    options={RECORD_STATUS_OPTIONS}
                  />
                </Field>
                <DateRangeFields
                  idPrefix="payment-date"
                  from={search.from}
                  to={search.to}
                  onChange={onSearchChange}
                />
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More money actions"
          moreActions={[download, ...moreActions]}
          primaryAction={primaryAction}
        />
        <section
          aria-label={words.caption}
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view={view}
        >
          <RegisterList
            register={register}
            columns={columns}
            caption={words.caption}
            empty={
              <RegisterEmpty
                icon={MoneyReceive01Icon}
                title={filtered ? words.filteredEmpty : words.empty}
                description={
                  filtered
                    ? "Try another number, name, type, method or date."
                    : undefined
                }
                filtered={filtered}
                onClearFilters={() => {
                  setText("")
                  onSearchChange({ ...clearFilters, q: undefined })
                }}
              />
            }
            selectedId={search.payment}
            onOpen={openRow}
            sort={sort}
            columnMenu={columnState.menu}
            recovery="Payments could not be loaded. Check the connection and try again."
          />
        </section>
      </div>
      {pageOpen ? null : sheet}
    </>
  )
}

export function ExpensesRegister({
  search,
  onSearchChange,
  onSearchPush,
  tabs,
  primaryAction,
  moreActions,
}: RegisterProps) {
  const categories = useQuery({
    queryKey: keys.expenseCategories,
    queryFn: () => fetchExpenseCategories(true),
  })
  const categoryOptions = useMemo(
    () =>
      (categories.data ?? [])
        .filter((item) => item.is_active || item.id === search.category)
        .map((item) => ({ value: item.id, label: item.name })),
    [categories.data, search.category]
  )
  const categoryName =
    categories.data?.find((item) => item.id === search.category)?.name ??
    "Chosen category"
  const [text, setText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const settledSearch = (search.q ?? "").trim()
  const sort = readSort(search.sort, EXPENSE_SORT_KEYS, DEFAULT_EXPENSE_SORT)
  const sortValue = `${sort.key}_${sort.direction}` as const
  function setSort(key: ExpenseSortKey, next: "asc" | "desc") {
    const value = `${key}_${next}`
    onSearchChange({
      sort: value === DEFAULT_EXPENSE_SORT ? undefined : value,
    })
  }
  const columnState = useRegisterColumns({
    storageKey: "kawave.expenses",
    ids: EXPENSE_COLUMN_IDS,
    optional: OPTIONAL_EXPENSE_COLUMNS,
    defaultHidden: DEFAULT_HIDDEN_EXPENSE_COLUMNS,
    onSort: (key, next) =>
      next
        ? setSort(key as ExpenseSortKey, next)
        : onSearchChange({ sort: undefined }),
  })
  const [openedRow, setOpenedRow] = useState<ExpenseRegisterRow>()
  const sheetRow =
    openedRow && openedRow.id === search.expense ? openedRow : undefined
  // A expense opens as a drawer or a full page, the viewer's choice;
  // phones offer both, like customers. The page fills the workspace in
  // place of the register, which stays mounted beneath it.
  const sheetLayout = useSheetLayout(EXPENSE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const recordPage = useInPlaceRecordPage(search.expense)
  const recordPageOpened = recordPage.opened
  const pageOpen = sheetLayout.fullPage && Boolean(search.expense)
  const openRow = useCallback(
    (row: ExpenseRegisterRow) => {
      setOpenedRow(row)
      // A full page gets its own history entry, so its Back returns here.
      if (sheetLayout.fullPage && onSearchPush) {
        recordPageOpened(row.id)
        onSearchPush({ expense: row.id })
      } else onSearchChange({ expense: row.id })
    },
    [onSearchChange, onSearchPush, sheetLayout.fullPage, recordPageOpened]
  )
  const columns = useMemo(() => {
    const byId = expenseColumns(openRow)
    return columnState.shownIds.map((id) => byId[id])
  }, [openRow, columnState.shownIds])

  const query = {
    category: search.category,
    method: search.method,
    status: search.status,
    from: search.from,
    to: search.to,
    search: settledSearch,
    sort: sortValue,
  }
  const exportColumns = useMemo(
    () => exportColumnsFromTable(columns),
    [columns]
  )
  const download = useRegisterDownload({
    name: "Expenses",
    columns: exportColumns,
    load: (limit) =>
      collectRegisterRows(
        (offset, pageSize) =>
          fetchExpenseRegister({
            category_id: query.category,
            method: query.method ? [query.method] : undefined,
            status: query.status,
            date_from: query.from,
            date_to: query.to,
            search: query.search || undefined,
            sort: query.sort,
            offset,
            limit: pageSize,
          }),
        limit
      ),
  })
  const size = useTablePageSize("kawave.expenses.page-size")
  const register = useRegisterPage<ExpenseRegisterRow>({
    page: search.page ?? 1,
    onPageChange: (page) => onSearchChange(pageSearchPatch(page)),
    size,
    label: "Expenses pages",
    queryKey: businessQueryKey([
      "documents",
      "expense-register",
      JSON.stringify(query),
    ]),
    fetchPage: (offset, limit, signal) =>
      fetchExpenseRegister(
        {
          category_id: query.category,
          method: query.method ? [query.method] : undefined,
          status: query.status,
          date_from: query.from,
          date_to: query.to,
          search: query.search || undefined,
          sort: query.sort,
          offset,
          limit,
        },
        signal
      ),
  })

  const appliedCount =
    (search.category ? 1 : 0) +
    (search.method ? 1 : 0) +
    (search.status ? 1 : 0) +
    (search.from ? 1 : 0) +
    (search.to ? 1 : 0)
  const filtered = Boolean(settledSearch || appliedCount)
  const clearFilters = {
    category: undefined,
    method: undefined,
    status: undefined,
    from: undefined,
    to: undefined,
  }
  const chips = [
    ...(search.category
      ? [
          {
            key: "category",
            kind: "Category",
            label: categoryName,
            clearLabel: "Clear category filter",
            onClear: () => onSearchChange({ category: undefined }),
          },
        ]
      : []),
    ...(search.method
      ? [
          {
            key: "method",
            kind: "Paid by",
            label: paymentMethodLabel(search.method),
            clearLabel: "Clear paid by filter",
            onClear: () => onSearchChange({ method: undefined }),
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            kind: "Status",
            label: recordStatusLabel(search.status),
            clearLabel: "Clear status filter",
            onClear: () => onSearchChange({ status: undefined }),
          },
        ]
      : []),
    ...dateRangeChips(search.from, search.to, onSearchChange),
  ]

  const sheet = (
    <ExpenseSheet
      expenseId={search.expense}
      row={sheetRow}
      onClose={() => onSearchChange({ expense: undefined })}
      sheetLayout={sheetLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() =>
        recordPage.back(() => onSearchChange({ expense: undefined }))
      }
    />
  )

  return (
    <>
      {pageOpen ? sheet : null}
      <div className="contents" hidden={pageOpen}>
        <WorkspaceToolbar
          title="Cash & payments"
          phoneTitle="Money"
          titleIcon={Money01Icon}
          viewRow
          view={tabs}
          search={{
            id: "expense-search",
            label: "Search expenses",
            placeholder: "Find number, category or note",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            <RegisterDisplayMenu<
              ExpenseSortKey,
              (typeof OPTIONAL_EXPENSE_COLUMNS)[number]["id"]
            >
              sortKey={sort.key}
              direction={sort.direction}
              options={EXPENSE_SORT_OPTIONS}
              onSortChange={setSort}
              columns={OPTIONAL_EXPENSE_COLUMNS}
              hiddenColumns={columnState.hidden}
              onToggleColumn={columnState.toggle}
            />
          }
          filters={{
            appliedCount,
            onClear: () => onSearchChange(clearFilters),
            children: (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="expense-category-filter">
                    Category
                  </FieldLabel>
                  <AppSelect
                    id="expense-category-filter"
                    placeholder="Any category"
                    clearLabel="Any category"
                    value={search.category ?? ""}
                    onChange={(value) =>
                      onSearchChange({ category: value || undefined })
                    }
                    options={categoryOptions}
                    disabled={!categoryOptions.length}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="expense-method-filter">
                    Paid by
                  </FieldLabel>
                  <AppSelect
                    id="expense-method-filter"
                    placeholder="Any method"
                    clearLabel="Any method"
                    value={search.method ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        method: PAYMENT_METHOD_OPTIONS.find(
                          (option) => option.value === value
                        )?.value,
                      })
                    }
                    options={PAYMENT_METHOD_OPTIONS}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="expense-status-filter">
                    Status
                  </FieldLabel>
                  <AppSelect
                    id="expense-status-filter"
                    placeholder="Any status"
                    clearLabel="Any status"
                    value={search.status ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        status: RECORD_STATUS_OPTIONS.find(
                          (option) => option.value === value
                        )?.value,
                      })
                    }
                    options={RECORD_STATUS_OPTIONS}
                  />
                </Field>
                <DateRangeFields
                  idPrefix="expense-date"
                  from={search.from}
                  to={search.to}
                  onChange={onSearchChange}
                />
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More money actions"
          moreActions={[download, ...moreActions]}
          primaryAction={primaryAction}
        />
        <section
          aria-label="Expenses"
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view="expenses"
        >
          <RegisterList
            register={register}
            columns={columns}
            caption="Expenses"
            empty={
              <RegisterEmpty
                icon={ReceiptDollarIcon}
                title={filtered ? "No matching expenses" : "No expenses yet"}
                description={
                  filtered
                    ? "Try another number, category, method or date."
                    : undefined
                }
                filtered={filtered}
                onClearFilters={() => {
                  setText("")
                  onSearchChange({ ...clearFilters, q: undefined })
                }}
              />
            }
            selectedId={search.expense}
            onOpen={openRow}
            sort={sort}
            columnMenu={columnState.menu}
            recovery="Expenses could not be loaded. Check the connection and try again."
          />
        </section>
      </div>
      {pageOpen ? null : sheet}
    </>
  )
}
