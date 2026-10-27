import { useCallback, useMemo } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  LeftToRightListBulletIcon,
  PackageReceiveIcon,
  PencilEdit02Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { exportColumnsFromTable, type CollectedRows } from "@/lib/export-table"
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
import {
  RegisterViewTabs,
  type RegisterViewDefinition,
} from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { SettlingRows } from "@/components/settling-rows"
import { TablePager, type TablePagerProps } from "@/components/table-pager"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/components/register-empty"
import { formatPostedOn } from "@/lib/posted-on"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import type { Party, PurchaseOrderSummary } from "@/lib/types"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import {
  type OrderRegisterView,
  type OrderSortKey,
  type OrderSort,
  DEFAULT_ORDER_SORT,
  type PurchaseOrdersSearch,
  orderStatusLabel,
  receivingLabel,
} from "./purchase-order-search"
import { splitSort } from "@/lib/register-state"
import { statusTone } from "@/lib/status-tones"

/* ------------------------------------------------------------------------ */
/* Views                                                                     */
/* ------------------------------------------------------------------------ */

const ORDER_VIEWS: readonly RegisterViewDefinition<OrderRegisterView>[] = [
  {
    value: "all",
    label: "All orders",
    description: "Every purchase order",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "draft",
    label: "Drafts",
    description: "Orders still being prepared",
    icon: PencilEdit02Icon,
  },
  {
    value: "confirmed",
    label: "Confirmed",
    description: "Confirmed with the supplier, received or not",
    icon: Clock01Icon,
  },
  {
    value: "partial",
    label: "Partly received",
    description: "Some of the stock has arrived",
    icon: PackageReceiveIcon,
  },
  {
    value: "received",
    label: "Received",
    description: "All of the stock has arrived",
    icon: CheckmarkCircle02Icon,
  },
  {
    value: "cancelled",
    label: "Cancelled",
    description: "Orders that will not be received",
    icon: CancelCircleIcon,
  },
]

const DEFAULT_ORDER_TABS: readonly OrderRegisterView[] = [
  "all",
  "draft",
  "confirmed",
  "received",
]

const ORDER_TABS_STORAGE_KEY = "kawave.purchase-orders.view-tabs"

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
 * sheet (`order=<id>`). The server filters, searches, sorts and counts;
 * the table shows one numbered page at a time under the pager.
 */
export function PurchaseOrderRegister({
  orders,
  parties,
  search,
  onSearchChange,
  onOpenOrder,
  onNew,
  onPlanning,
  pending,
  error,
  onRetry,
  retrying,
  settling,
  pager,
  tableArea,
  loadAll,
}: {
  /** Collects every order the filters match (up to `limit`) for a download. */
  loadAll: (limit: number) => Promise<CollectedRows<PurchaseOrderSummary>>
  /** The rows of the page shown. */
  orders: PurchaseOrderSummary[]
  /** Suppliers for the Supplier filter, inactive ones included. */
  parties: Party[]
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
  /** The previous page's rows are still shown while the next arrives. */
  settling: boolean
  pager: TablePagerProps
  /** Goes on the box holding the table; it measures the rows that fit. */
  tableArea: (element: HTMLElement | null) => void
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
  const { key: sortKey, direction } = splitSort(sort)
  // The server already searches, filters and sorts.
  const rows = orders
  // The status view is a tab, not a filter: Clear filters keeps it.
  const filtered = Boolean(urlQuery.trim() || search.supplier)
  // Every supplier, inactive ones too, plus any supplier named on a loaded
  // order, for the Supplier filter.
  const suppliers = useMemo(() => {
    const byId = new Map<string, string>()
    for (const party of parties)
      if (party.is_supplier) byId.set(party.id, party.display_name)
    for (const order of orders)
      if (!byId.has(order.supplier_id))
        byId.set(order.supplier_id, order.supplier_name)
    return Array.from(byId, ([value, label]) => ({ value, label })).sort(
      (left, right) =>
        left.label.localeCompare(right.label, undefined, {
          sensitivity: "base",
        })
    )
  }, [orders, parties])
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
  const exportColumns = useMemo(
    () => exportColumnsFromTable(columns),
    [columns]
  )
  const download = useRegisterDownload({
    name: "Purchase orders",
    columns: exportColumns,
    load: loadAll,
    disabled: rows.length === 0,
  })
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
        rows={rows}
        columns={columns}
        caption="Purchase orders"
        onRowClick={openRow}
        selectedRowId={search.order}
        sort={{ key: sortKey, direction }}
        columnMenu={columnMenu}
        columnFit
        pinFirstColumn
        pager={<TablePager {...pager} />}
      />
    )

  return (
    <Tabs
      value={view}
      onValueChange={(value) => openView(value as OrderRegisterView)}
    >
      <WorkspaceToolbar
        title="Purchase orders"
        phoneTitle="Orders"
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
        moreActions={[
          download,
          { label: "Reorder planning", onSelect: onPlanning },
        ]}
        primaryAction={
          onNew
            ? { label: "New purchase order", shortLabel: "New", onClick: onNew }
            : null
        }
      />
      <section
        ref={tableArea}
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
          <SettlingRows settling={settling}>{table}</SettlingRows>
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
    title: "No confirmed orders",
    description: "Orders confirmed with the supplier appear here.",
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
        <StatusDot tone={statusTone("order", row.status)}>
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
          <StatusDot tone={statusTone("receiving", row.receipt_status)}>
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
