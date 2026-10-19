import { useCallback, useMemo } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Task01Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { announceHiddenColumn } from "@/components/records-table-notices"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { StatusDot, TextCell } from "@/components/register-cells"
import {
  RegisterDisplayMenu,
  type RegisterColumnOption,
  type RegisterSortOption,
} from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/features/money/register-parts"
import { moneyAtLeast, moneyEqual } from "@/lib/money"
import { formatPostedOn } from "@/lib/posted-on"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import type { PurchaseOrderSummary } from "@/lib/types"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import {
  DEFAULT_ORDER_TABS,
  ORDER_TABS_STORAGE_KEY,
  ORDER_VIEWS,
  type OrderRegisterView,
  type OrderStatusFilter,
  type OrderSortKey,
  type OrderSort,
  DEFAULT_ORDER_SORT,
  type PurchaseOrdersSearch,
  tableSort,
  orderStatusLabel,
  orderStatusTone,
  receivingLabel,
  receivingTone,
} from "./purchase-order-search"

function matchesStatus(
  order: PurchaseOrderSummary,
  status: OrderStatusFilter | undefined
): boolean {
  if (!status) return true
  if (status === "partial") return order.receipt_status === "partially_received"
  if (status === "received") return order.receipt_status === "fully_received"
  return order.status === status
}

function compareMoney(left: string, right: string): number {
  if (moneyEqual(left, right)) return 0
  return moneyAtLeast(left, right) ? 1 : -1
}

function compareOrders(sort: OrderSort) {
  const { key, direction } = tableSort(sort)
  const sign = direction === "asc" ? 1 : -1
  return (a: PurchaseOrderSummary, b: PurchaseOrderSummary) =>
    sign *
    (key === "total"
      ? compareMoney(a.total, b.total)
      : key === "number"
        ? a.order_number.localeCompare(b.order_number, undefined, {
            numeric: true,
          })
        : key === "supplier"
          ? a.supplier_name.localeCompare(b.supplier_name, undefined, {
              sensitivity: "base",
            })
          : a.updated_at.localeCompare(b.updated_at))
}

/* ------------------------------------------------------------------------ */
/* Sort and columns                                                          */
/* ------------------------------------------------------------------------ */

const ORDER_SORT_OPTIONS: readonly RegisterSortOption<OrderSortKey>[] = [
  {
    key: "updated",
    label: "Last changed",
    directions: ["Oldest first", "Newest first"],
    initial: "desc",
  },
  {
    key: "number",
    label: "Order number",
    directions: ["Lowest first", "Highest first"],
    initial: "desc",
  },
  {
    key: "supplier",
    label: "Supplier",
    directions: ["A to Z", "Z to A"],
    initial: "asc",
  },
  {
    key: "total",
    label: "Total",
    directions: ["Lowest first", "Highest first"],
    initial: "desc",
  },
]

const ORDER_COLUMN_IDS = [
  "order",
  "supplier",
  "status",
  "receiving",
  "lines",
  "reference",
  "updated",
  "total",
] as const
type OrderColumn = (typeof ORDER_COLUMN_IDS)[number]
type OptionalOrderColumn = Exclude<OrderColumn, "order">

const OPTIONAL_ORDER_COLUMNS: readonly RegisterColumnOption<OptionalOrderColumn>[] =
  [
    { id: "supplier", label: "Supplier" },
    { id: "status", label: "Status" },
    { id: "receiving", label: "Receiving" },
    { id: "lines", label: "Lines" },
    { id: "reference", label: "Supplier reference" },
    { id: "updated", label: "Last changed" },
    { id: "total", label: "Total" },
  ]
const OPTIONAL_ORDER_COLUMN_IDS = OPTIONAL_ORDER_COLUMNS.map(
  (column) => column.id
)
const DEFAULT_HIDDEN_ORDER_COLUMNS: readonly OptionalOrderColumn[] = [
  "reference",
]

const COLUMNS_STORAGE_KEY = "kawave.purchase-orders.hidden-columns"
const COLUMN_ORDER_STORAGE_KEY = "kawave.purchase-orders.column-order"

/* ------------------------------------------------------------------------ */
/* Register                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * The purchase order register, laid out like Customers and Purchases: the
 * page header with one view per status, search, a supplier filter, sort and
 * columns, then one table row per order. A row opens the order's record
 * sheet (`order=<id>`); orders are loaded whole, so the table has no Load
 * more.
 */
export function PurchaseOrderRegister({
  orders,
  search,
  onSearchChange,
  onOpenOrder,
  onNew,
  onPlanning,
  pending,
  error,
  onRetry,
  retrying,
}: {
  orders: PurchaseOrderSummary[] | undefined
  search: PurchaseOrdersSearch
  onSearchChange: (patch: Partial<PurchaseOrdersSearch>) => void
  /** Opens an order: its sheet, or its full page when the viewer chose it. */
  onOpenOrder: (id: string) => void
  /** Absent when the person may not record purchases. */
  onNew?: () => void
  onPlanning: () => void
  pending: boolean
  error: unknown
  onRetry: () => void
  retrying: boolean
}) {
  const view: OrderRegisterView = search.status ?? "all"
  const tabs = useRegisterTabs(
    ORDER_TABS_STORAGE_KEY,
    ORDER_VIEWS,
    DEFAULT_ORDER_TABS
  )
  const columnsState = useStoredHiddenColumns(
    COLUMNS_STORAGE_KEY,
    OPTIONAL_ORDER_COLUMN_IDS,
    DEFAULT_HIDDEN_ORDER_COLUMNS
  )
  const columnOrder = useStoredColumnOrder(
    COLUMN_ORDER_STORAGE_KEY,
    ORDER_COLUMN_IDS
  )

  const urlQuery = search.q ?? ""
  const [text, setText] = useUrlSearchText(urlQuery, (q) =>
    onSearchChange({ q })
  )

  const sort = search.sort ?? DEFAULT_ORDER_SORT
  const { key: sortKey, direction } = tableSort(sort)
  const rows = useMemo(() => {
    const term = urlQuery.trim().toLocaleLowerCase()
    return (orders ?? [])
      .filter(
        (order) =>
          matchesStatus(order, search.status) &&
          (!search.supplier || order.supplier_id === search.supplier) &&
          (!term ||
            [
              order.order_number,
              order.supplier_name,
              order.supplier_reference,
            ].some((value) => value.toLocaleLowerCase().includes(term)))
      )
      .sort(compareOrders(sort))
  }, [orders, urlQuery, search.status, search.supplier, sort])
  // The status view is a tab, not a filter: Clear filters keeps it.
  const filtered = Boolean(urlQuery.trim() || search.supplier)
  // Suppliers named on the loaded orders, for the Supplier filter.
  const suppliers = useMemo(() => {
    const byId = new Map<string, string>()
    for (const order of orders ?? [])
      byId.set(order.supplier_id, order.supplier_name)
    return Array.from(byId, ([value, label]) => ({ value, label })).sort(
      (left, right) =>
        left.label.localeCompare(right.label, undefined, {
          sensitivity: "base",
        })
    )
  }, [orders])
  const supplierLabel = search.supplier
    ? (suppliers.find((option) => option.value === search.supplier)?.label ??
      "Unknown supplier")
    : null

  const openRow = useCallback(
    (row: PurchaseOrderSummary) => onOpenOrder(row.id),
    [onOpenOrder]
  )

  function setSort(next: OrderSort) {
    onSearchChange({ sort: next === DEFAULT_ORDER_SORT ? undefined : next })
  }

  function openView(next: OrderRegisterView) {
    onSearchChange({ status: next === "all" ? undefined : next })
  }

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, supplier: undefined })
  }

  const { hidden, toggle: toggleColumn } = columnsState
  const { order: columnIds, move: moveColumn } = columnOrder
  const shownIds = useMemo(
    () => columnIds.filter((id) => !hidden.includes(id as OptionalOrderColumn)),
    [columnIds, hidden]
  )
  const columns = useMemo(() => {
    const byId = orderColumns(openRow)
    return shownIds.map((id) => byId[id])
  }, [openRow, shownIds])
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(
        next
          ? (`${key as OrderSortKey}_${next}` as OrderSort)
          : DEFAULT_ORDER_SORT
      ),
    onMove: (id, offset) => moveColumn(id as OrderColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalOrderColumn
      toggleColumn(column, false)
      const label =
        OPTIONAL_ORDER_COLUMNS.find((item) => item.id === column)?.label ??
        "Column"
      announceHiddenColumn(label, () => toggleColumn(column, true))
    },
  }

  const table =
    rows.length === 0 ? (
      <OrdersEmpty
        view={view}
        filtered={filtered}
        onClearFilters={clearFilters}
      />
    ) : (
      <RecordsTable
        density="register"
        dividers={false}
        rows={rows}
        columns={columns}
        caption="Purchase orders"
        emptyTitle="No purchase orders"
        emptyDescription=""
        onRowClick={openRow}
        selectedRowId={search.order}
        sort={{ key: sortKey, direction }}
        columnMenu={columnMenu}
        columnFit
        pinFirstColumn
        footer={`Total: ${rows.length.toLocaleString("en")} ${rows.length === 1 ? "order" : "orders"}`}
      />
    )

  return (
    <Tabs
      value={view}
      onValueChange={(value) => openView(value as OrderRegisterView)}
    >
      <WorkspaceToolbar
        title="Purchase orders"
        titleIcon={Task01Icon}
        viewRow
        view={
          <RegisterViewTabs
            label="Purchase order views"
            views={ORDER_VIEWS}
            tabs={tabs.tabs}
            active={view}
            onOpen={openView}
            onAdd={tabs.add}
            onRemove={tabs.remove}
          />
        }
        search={{
          id: "purchase-order-search",
          label: "Search purchase orders",
          placeholder: "Find order, supplier or reference",
          shortPlaceholder: "Search",
          value: text,
          onValueChange: setText,
        }}
        actions={
          <RegisterDisplayMenu<OrderSortKey, OptionalOrderColumn>
            sortKey={sortKey}
            direction={direction}
            options={ORDER_SORT_OPTIONS}
            onSortChange={(key, next) => setSort(`${key}_${next}` as OrderSort)}
            columns={OPTIONAL_ORDER_COLUMNS}
            hiddenColumns={hidden}
            onToggleColumn={toggleColumn}
          />
        }
        filters={{
          appliedCount: search.supplier ? 1 : 0,
          onClear: () => onSearchChange({ supplier: undefined }),
          children: (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="purchase-order-supplier">
                  Supplier
                </FieldLabel>
                <AppSelect
                  id="purchase-order-supplier"
                  placeholder="All suppliers"
                  clearLabel="All suppliers"
                  value={search.supplier ?? ""}
                  onChange={(value) =>
                    onSearchChange({ supplier: value || undefined })
                  }
                  options={suppliers}
                />
              </Field>
            </FieldGroup>
          ),
        }}
        chips={
          supplierLabel
            ? [
                {
                  key: "supplier",
                  kind: "Supplier",
                  label: supplierLabel,
                  clearLabel: "Clear supplier filter",
                  onClear: () => onSearchChange({ supplier: undefined }),
                },
              ]
            : []
        }
        moreLabel="More purchase order actions"
        moreActions={[{ label: "Reorder planning", onSelect: onPlanning }]}
        primaryAction={
          onNew
            ? { label: "New purchase order", shortLabel: "New", onClick: onNew }
            : null
        }
      />
      <section
        aria-label="Purchase orders"
        className="flex min-w-0 flex-col gap-4 pt-4"
      >
        <QueryGate
          isPending={pending}
          error={error}
          onRetry={onRetry}
          isRetrying={retrying}
          errorTitle="Could not load purchase orders"
        >
          {table}
        </QueryGate>
      </section>
    </Tabs>
  )
}

/** Each view's own empty words, so an empty tab never reads as a search miss. */
const EMPTY_VIEW_WORDS: Record<
  OrderRegisterView,
  { title: string; description: string }
> = {
  all: {
    title: "No purchase orders yet",
    description: "Create a draft to plan an order from a supplier.",
  },
  draft: {
    title: "No drafts",
    description: "Orders still being prepared appear here.",
  },
  confirmed: {
    title: "No open orders",
    description: "Confirmed orders waiting for stock appear here.",
  },
  partial: {
    title: "No partly received orders",
    description: "Orders with some stock received appear here.",
  },
  received: {
    title: "No received orders",
    description: "Orders with all stock received appear here.",
  },
  cancelled: {
    title: "No cancelled orders",
    description: "Cancelled orders appear here.",
  },
}

function OrdersEmpty({
  view,
  filtered,
  onClearFilters,
}: {
  view: OrderRegisterView
  filtered: boolean
  onClearFilters: () => void
}) {
  const words = filtered
    ? {
        title: "No matching orders",
        description: "Try another search or supplier.",
      }
    : EMPTY_VIEW_WORDS[view]
  // New purchase order stays the header's one primary action.
  return (
    <RegisterEmpty
      icon={Task01Icon}
      title={words.title}
      description={words.description}
      filtered={filtered}
      onClearFilters={onClearFilters}
    />
  )
}

/** Every column by id; the viewer's order and hidden set pick from it. */
function orderColumns(
  onOpen: (row: PurchaseOrderSummary) => void
): Record<OrderColumn, RecordsTableColumn<PurchaseOrderSummary>> {
  return {
    order: {
      id: "order",
      header: "Order",
      sortKey: "number",
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <IconTile size="sm" className="size-6">
            <HugeiconsIcon
              icon={Task01Icon}
              aria-hidden="true"
              className="size-4"
            />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="whitespace-nowrap"
            aria-label={`Show ${row.order_number}`}
            onClick={() => onOpen(row)}
          >
            <bdi>{row.order_number}</bdi>
          </Button>
        </span>
      ),
    },
    supplier: {
      id: "supplier",
      header: "Supplier",
      sortKey: "supplier",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.supplier_name} />,
    },
    // The one fact a phone keeps beside the number.
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      cell: (row) => (
        <StatusDot tone={orderStatusTone(row.status)}>
          {orderStatusLabel(row.status)}
        </StatusDot>
      ),
    },
    receiving: {
      id: "receiving",
      header: "Receiving",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.status === "confirmed" || row.receipt_status !== "not_received" ? (
          <StatusDot tone={receivingTone(row.receipt_status)}>
            {receivingLabel(row.receipt_status)}
          </StatusDot>
        ) : (
          "—"
        ),
    },
    lines: {
      id: "lines",
      header: "Lines",
      hideable: true,
      hideOnMobile: true,
      numeric: true,
      cell: (row) => row.line_count.toLocaleString("en"),
    },
    reference: {
      id: "reference",
      header: "Supplier reference",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.supplier_reference} />,
    },
    updated: {
      id: "updated",
      header: "Last changed",
      sortKey: "updated",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatPostedOn(row.updated_at),
    },
    total: {
      id: "total",
      header: "Total",
      sortKey: "total",
      hideable: true,
      hideOnMobile: true,
      numeric: true,
      cell: (row) => <MoneyText value={row.total} />,
    },
  }
}
