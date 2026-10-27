import { useCallback, useMemo } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DeliveryReturn01Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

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
import { useRegisterDownload } from "@/hooks/use-register-download"
import type { CollectedRows } from "@/lib/export-table"
import { formatQatarPostedOn } from "@/lib/posted-on"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { staffLabel } from "@/lib/staff-labels"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import type { DocumentListRow, Party } from "@/lib/types"

import { purchaseExportColumns } from "./purchase-bill-csv"
import {
  type PurchaseView,
  PURCHASE_TYPES,
  type PurchaseTypeFilter,
  PURCHASE_DATE_RANGES,
  type PurchaseDateRange,
  type PurchasesSearch,
  purchaseView,
  partyName,
  billTypeLabel,
  isPurchaseBill,
  documentTotal,
} from "./purchase-bill-search"
import { statusTone } from "@/lib/status-tones"
import { formatShopDay } from "@/lib/qatar"

function itemCount(document: DocumentListRow) {
  return (
    document.item_count ??
    document.lines?.filter((line) => line.line_kind !== "account").length
  )
}

/* ------------------------------------------------------------------------ */
/* Views, filters, sort and columns                                          */
/* ------------------------------------------------------------------------ */

const PURCHASE_VIEWS: readonly RegisterViewDefinition<PurchaseView>[] = [
  {
    value: "purchases",
    label: "Purchases",
    description: "Stock bought from suppliers and customers",
    icon: ShoppingBag01Icon,
  },
  {
    value: "returns",
    label: "Returns",
    description: "Stock sent back to suppliers",
    icon: DeliveryReturn01Icon,
  },
]
const DEFAULT_PURCHASE_TABS: readonly PurchaseView[] = ["purchases", "returns"]

const TYPE_OPTIONS: { value: PurchaseTypeFilter; label: string }[] = [
  { value: "supplier_purchase", label: "From suppliers" },
  { value: "customer_purchase", label: "Bought from customers" },
]
const DATE_OPTIONS: { value: PurchaseDateRange; label: string }[] = [
  { value: "today", label: "Today (Qatar time)" },
  { value: "last-7", label: "Last 7 days" },
  { value: "last-30", label: "Last 30 days" },
]

/** The server sorts by date only, so date is the one sort. */
type BillSortKey = "date"
const BILL_SORT_OPTIONS: readonly RegisterSortOption<BillSortKey>[] = [
  {
    key: "date",
    label: "Date",
    directions: ["Oldest first", "Newest first"],
    initial: "desc",
  },
]

const BILL_COLUMN_IDS = [
  "number",
  "party",
  "type",
  "items",
  "date",
  "status",
  "total",
] as const
type BillColumn = (typeof BILL_COLUMN_IDS)[number]
type OptionalBillColumn = Exclude<BillColumn, "number">

const OPTIONAL_BILL_COLUMNS: readonly RegisterColumnOption<OptionalBillColumn>[] =
  [
    { id: "party", label: "Supplier or customer" },
    { id: "type", label: "Type" },
    { id: "items", label: "Items" },
    { id: "date", label: "Date" },
    { id: "status", label: "Status" },
    { id: "total", label: "Total" },
  ]
const OPTIONAL_BILL_COLUMN_IDS = OPTIONAL_BILL_COLUMNS.map(
  (column) => column.id
)

const TABS_STORAGE_KEY = "kawave.purchases.view-tabs"
const COLUMNS_STORAGE_KEY = "kawave.purchases.hidden-columns"
const COLUMN_ORDER_STORAGE_KEY = "kawave.purchases.column-order"

/* ------------------------------------------------------------------------ */
/* Register                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * The purchases register, laid out like Customers: the page header with
 * the Purchases and Returns views, search, type and date filters, sort and
 * columns, then one table row per saved purchase or return. A row opens
 * the record sheet (`bill=<id>`); the server pages the list, so the table
 * ends with Load more.
 */
export function PurchaseBillRegister({
  bills,
  parties,
  search,
  onSearchChange,
  onNew,
  pending,
  error,
  onRetry,
  retrying,
  settling,
  pager,
  tableArea,
  loadAll,
}: {
  bills: DocumentListRow[]
  parties: Party[]
  search: PurchasesSearch
  onSearchChange: (patch: Partial<PurchasesSearch>) => void
  /** Absent when the person may not record purchases. */
  onNew?: () => void
  pending: boolean
  error: unknown
  onRetry: () => void
  retrying: boolean
  /** The previous page's rows are still shown while the next arrives. */
  settling: boolean
  pager: TablePagerProps
  /** Goes on the box holding the table; it measures the rows that fit. */
  tableArea: (element: HTMLElement | null) => void
  /** Collects every purchase the filters match (up to `limit`) for a download. */
  loadAll?: (limit: number) => Promise<CollectedRows<DocumentListRow>>
}) {
  const view = purchaseView(search)
  const tabs = useRegisterTabs(
    TABS_STORAGE_KEY,
    PURCHASE_VIEWS,
    DEFAULT_PURCHASE_TABS
  )
  const columnsState = useStoredHiddenColumns(
    COLUMNS_STORAGE_KEY,
    OPTIONAL_BILL_COLUMN_IDS
  )
  const columnOrder = useStoredColumnOrder(
    COLUMN_ORDER_STORAGE_KEY,
    BILL_COLUMN_IDS
  )

  const urlQuery = search.q ?? ""
  const [text, setText] = useUrlSearchText(urlQuery, (q) =>
    onSearchChange({ q })
  )

  // The server already searches, filters by date and sorts; this only keeps
  // rows from a page fetched under another view or type out while the new
  // one loads.
  const rows = useMemo(
    () =>
      bills.filter(
        (bill) =>
          (view === "returns"
            ? bill.doc_type === "purchase_return"
            : isPurchaseBill(bill.doc_type)) &&
          (!search.type || bill.doc_type === search.type)
      ),
    [bills, search.type, view]
  )
  const filtered = Boolean(urlQuery.trim() || search.type || search.date)

  const openRow = useCallback(
    (row: DocumentListRow) => onSearchChange({ bill: row.id }),
    [onSearchChange]
  )

  function openView(next: PurchaseView) {
    if (next === view) return
    onSearchChange({
      view: next === "returns" ? "returns" : undefined,
      type: undefined,
      bill: undefined,
    })
  }

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, type: undefined, date: undefined })
  }

  const exportColumns = useMemo(
    () => purchaseExportColumns(parties, formatQatarPostedOn),
    [parties]
  )
  const download = useRegisterDownload({
    name: view === "returns" ? "Purchase returns" : "Purchases",
    columns: exportColumns,
    rows,
    // Paged by the server: the download collects every matching page.
    load: loadAll
      ? async (limit) => {
          const collected = await loadAll(limit)
          return {
            ...collected,
            rows: collected.rows.filter(
              (bill) =>
                (view === "returns"
                  ? bill.doc_type === "purchase_return"
                  : isPurchaseBill(bill.doc_type)) &&
                (!search.type || bill.doc_type === search.type)
            ),
          }
        }
      : undefined,
    disabled: rows.length === 0,
  })

  const direction = search.sort === "oldest" ? "asc" : "desc"
  function setSort(next: "asc" | "desc") {
    onSearchChange({ sort: next === "asc" ? "oldest" : undefined })
  }

  const { hidden, toggle: toggleColumn } = columnsState
  const { order: columnIds, move: moveColumn } = columnOrder
  const shownIds = useMemo(
    () => columnIds.filter((id) => !hidden.includes(id as OptionalBillColumn)),
    [columnIds, hidden]
  )
  const columns = useMemo(() => {
    const byId = billColumns(openRow, parties, view)
    return shownIds.map((id) => byId[id])
  }, [openRow, parties, shownIds, view])
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (_key, next) => setSort(next ?? "desc"),
    onMove: (id, offset) => moveColumn(id as BillColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalBillColumn
      toggleColumn(column, false)
      const label =
        OPTIONAL_BILL_COLUMNS.find((item) => item.id === column)?.label ??
        "Column"
      announceHiddenColumn(label, () => toggleColumn(column, true))
    },
  }

  const typeLabel = search.type
    ? TYPE_OPTIONS.find((option) => option.value === search.type)?.label
    : undefined
  const dateLabel = search.date
    ? DATE_OPTIONS.find((option) => option.value === search.date)?.label
    : undefined

  return (
    <Tabs
      value={view}
      onValueChange={(value) => openView(value as PurchaseView)}
    >
      <WorkspaceToolbar
        title="Purchases"
        titleIcon={ShoppingBag01Icon}
        viewRow
        view={
          <RegisterViewTabs
            label="Purchase views"
            views={PURCHASE_VIEWS}
            tabs={tabs.tabs}
            active={view}
            onOpen={openView}
            onAdd={tabs.add}
            onRemove={tabs.remove}
          />
        }
        search={{
          id: "purchase-search",
          label: "Search purchase, supplier, IMEI or serial",
          placeholder: "Search purchase, supplier, product or IMEI",
          shortPlaceholder: "Search",
          value: text,
          onValueChange: setText,
        }}
        actions={
          <RegisterDisplayMenu<BillSortKey, OptionalBillColumn>
            sortKey="date"
            direction={direction}
            options={BILL_SORT_OPTIONS}
            onSortChange={(_key, next) => setSort(next)}
            columns={OPTIONAL_BILL_COLUMNS}
            hiddenColumns={hidden}
            onToggleColumn={toggleColumn}
          />
        }
        filters={{
          appliedCount: (search.type ? 1 : 0) + (search.date ? 1 : 0),
          onClear: () => onSearchChange({ type: undefined, date: undefined }),
          children: (
            <FieldGroup>
              {view === "purchases" ? (
                <Field>
                  <FieldLabel htmlFor="purchase-type-filter">
                    Purchase type
                  </FieldLabel>
                  <AppSelect
                    id="purchase-type-filter"
                    placeholder="All types"
                    clearLabel="All types"
                    value={search.type ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        type: PURCHASE_TYPES.find((type) => type === value),
                      })
                    }
                    options={TYPE_OPTIONS}
                  />
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor="purchase-date-filter">
                  Date (Qatar time)
                </FieldLabel>
                <AppSelect
                  id="purchase-date-filter"
                  placeholder="All dates"
                  clearLabel="All dates"
                  value={search.date ?? ""}
                  onChange={(value) =>
                    onSearchChange({
                      date: PURCHASE_DATE_RANGES.find(
                        (range) => range === value
                      ),
                    })
                  }
                  options={DATE_OPTIONS}
                />
              </Field>
            </FieldGroup>
          ),
        }}
        chips={[
          ...(typeLabel
            ? [
                {
                  key: "type",
                  kind: "Type",
                  label: typeLabel,
                  clearLabel: "Clear type filter",
                  onClear: () => onSearchChange({ type: undefined }),
                },
              ]
            : []),
          ...(dateLabel
            ? [
                {
                  key: "date",
                  kind: "Date",
                  label: dateLabel,
                  clearLabel: "Clear date filter",
                  onClear: () => onSearchChange({ date: undefined }),
                },
              ]
            : []),
        ]}
        moreLabel="More purchase actions"
        moreActions={[
          download,
          {
            label: "Purchase orders",
            render: <Link to="/purchase-orders" />,
          },
        ]}
        primaryAction={
          onNew
            ? { label: "New purchase", shortLabel: "New", onClick: onNew }
            : null
        }
      />
      <section
        ref={tableArea}
        aria-label={view === "returns" ? "Returns" : "Purchases"}
        className="no-print flex min-w-0 flex-col gap-4 pt-4"
      >
        <QueryGate
          isPending={pending}
          error={error}
          onRetry={onRetry}
          isRetrying={retrying}
          errorTitle="Could not load purchases"
        >
          {rows.length === 0 ? (
            <BillsEmpty
              view={view}
              filtered={filtered}
              onClearFilters={clearFilters}
            />
          ) : (
            <SettlingRows settling={settling}>
              <RecordsTable
                density="register"
                rows={rows}
                columns={columns}
                caption={view === "returns" ? "Returns" : "Purchases"}
                onRowClick={openRow}
                selectedRowId={search.bill}
                sort={{ key: "date", direction }}
                columnMenu={columnMenu}
                columnFit
                pinFirstColumn
                pager={<TablePager {...pager} />}
              />
            </SettlingRows>
          )}
        </QueryGate>
      </section>
    </Tabs>
  )
}

function BillsEmpty({
  view,
  filtered,
  onClearFilters,
}: {
  view: PurchaseView
  filtered: boolean
  onClearFilters: () => void
}) {
  // New purchase stays the header's one primary action.
  return (
    <RegisterEmpty
      icon={view === "returns" ? DeliveryReturn01Icon : ShoppingBag01Icon}
      title={
        filtered
          ? view === "returns"
            ? "No matching returns"
            : "No matching purchases"
          : view === "purchases"
            ? "No purchases yet"
            : "No returns yet"
      }
      description={
        filtered
          ? "Try another purchase number, supplier, IMEI or serial number, type or date."
          : view === "purchases"
            ? "Your first purchase from a supplier or customer will appear here."
            : "Start a return from a saved purchase."
      }
      filtered={filtered}
      onClearFilters={onClearFilters}
    />
  )
}

/** Every column by id; the viewer's order and hidden set pick from it. */
function billColumns(
  onOpen: (row: DocumentListRow) => void,
  parties: Party[],
  view: PurchaseView
): Record<BillColumn, RecordsTableColumn<DocumentListRow>> {
  return {
    number: {
      id: "number",
      header: view === "returns" ? "Return" : "Purchase",
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <IconTile size="sm" className="size-6">
            <HugeiconsIcon
              icon={
                row.doc_type === "purchase_return"
                  ? DeliveryReturn01Icon
                  : ShoppingBag01Icon
              }
              aria-hidden="true"
              className="size-4"
            />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="whitespace-nowrap"
            aria-label={`Show ${row.doc_number}`}
            onClick={() => onOpen(row)}
          >
            <bdi>{row.doc_number}</bdi>
          </Button>
        </span>
      ),
    },
    party: {
      id: "party",
      header: view === "returns" ? "Supplier" : "Supplier or customer",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={partyName(row, parties)} />,
    },
    type: {
      id: "type",
      header: "Type",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => billTypeLabel(row.doc_type),
    },
    items: {
      id: "items",
      header: "Items",
      hideable: true,
      hideOnMobile: true,
      numeric: true,
      cell: (row) => itemCount(row)?.toLocaleString("en") ?? "—",
    },
    date: {
      id: "date",
      header: "Date",
      sortKey: "date",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatShopDay(row.posted_at),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <StatusDot tone={statusTone("bill", row.status)}>
          {staffLabel(row.status)}
        </StatusDot>
      ),
    },
    // The one fact a phone keeps beside the number.
    total: {
      id: "total",
      header: "Total",
      hideable: true,
      numeric: true,
      cell: (row) => <MoneyText value={documentTotal(row)} />,
    },
  }
}
