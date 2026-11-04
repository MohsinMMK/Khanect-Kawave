import { pageSearchPatch } from "@/lib/route-search"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  Cancel01Icon,
  CardExchange01Icon,
  LayoutTable01Icon,
  LeftToRightListBulletIcon,
  CheckmarkCircle02Icon,
  SmartPhone01Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { RegisterContent } from "@/components/register-content"
import { FilterChoice, FilterDateRange } from "@/components/filter-fields"
import { PermissionAlert } from "@/components/query-state"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import {
  RegisterViewTabs,
  type RegisterViewDefinition,
} from "@/components/register-view-tabs"
import { FieldGroup } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import {
  RECORD_STATUS_OPTIONS,
  dateRangeChips,
  recordStatusLabel,
} from "@/features/money/register-state"
import { RegisterEmpty } from "@/components/register-empty"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { collectRegisterRows, exportColumnsFromTable } from "@/lib/export-table"
import { RegisterRecords } from "@/components/register-records"
import {
  fetchTradeInRegister,
  type TradeInRegisterRow,
  type TradeInSortKey,
} from "@/lib/api-registers"
import { fetchParties } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { useRegisterTabs } from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import type { TradeInView as SavedTradeIn } from "@/lib/types"
import {
  readSort,
  useRegisterColumns,
  useRegisterPage,
  useTablePageSize,
} from "@/lib/register-state"
import { businessQueryKey } from "@/lib/session-runtime"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import {
  DEFAULT_HIDDEN_TRADE_IN_COLUMNS,
  DEFAULT_TRADE_IN_SORT,
  OPTIONAL_TRADE_IN_COLUMNS,
  TRADE_IN_COLUMN_IDS,
  TRADE_IN_SORT_KEYS,
  TRADE_IN_SORT_OPTIONS,
  tradeInColumns,
} from "./trade-in-register"
import type { TradeInView, TradeInsSearch } from "./trade-in-search"
import { TRADE_IN_LAYOUT_STORAGE_KEY, TradeInSheet } from "./trade-in-sheet"

/**
 * The Trade-ins register on the Customers standard: the shared header with
 * view tabs, server search, filters, Display, More (add a customer who
 * can trade in, devices in stock) and the "New trade-in" primary action,
 * the List with Load more, and one record sheet: the add form (`new=true`)
 * that turns into the saved trade-in, or a saved trade-in with its
 * purchase, sale and customer.
 */

const TRADE_IN_VIEWS: readonly RegisterViewDefinition<TradeInView>[] = [
  {
    value: "table",
    label: "Table",
    description: "Every trade-in in a table",
    icon: LayoutTable01Icon,
  },
  {
    value: "list",
    label: "List",
    description: "Every trade-in in short rows",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "cancelled",
    label: "Cancelled",
    description: "Trade-ins that were cancelled",
    icon: Cancel01Icon,
  },
]
const DEFAULT_TRADE_IN_TABS: readonly TradeInView[] = [
  "table",
  "list",
  "cancelled",
]

export function TradeInsPage({
  search,
  onSearchChange,
  onSearchPush,
  onCreate,
}: {
  search: TradeInsSearch
  onSearchChange: (patch: Partial<TradeInsSearch>) => void
  /** The same change as a new history entry (a trade-in's full page). */
  onSearchPush?: (patch: Partial<TradeInsSearch>) => void
  /** Opens the add form (`new=true`) as a new history entry. */
  onCreate: () => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  // A trade-in records a purchase, so starting one needs that permission too.
  const canWrite = books && can(user, "purchase_record")
  const canAddCustomer = books && can(user, "party_write")

  // Sidebar and command palette links ask with `create=true`; the open add
  // form lives at `new=true`.
  useEffect(() => {
    if (search.create)
      onSearchChange({ create: undefined, new: true, trade: undefined })
  }, [search.create, onSearchChange])
  const adding = canWrite && Boolean(search.new || search.create)
  // A just-saved trade-in shows at once, before the URL catches up.
  const [savedTradeId, setSavedTradeId] = useState<string | null>(null)
  if (savedTradeId && search.trade === savedTradeId) setSavedTradeId(null)
  const sheetTradeId = search.trade ?? savedTradeId ?? undefined
  // A trade-in opens as a drawer or a full page, the viewer's choice;
  // phones offer both, like customers. The page fills the workspace in
  // place of the register.
  const tradeLayout = useSheetLayout(TRADE_IN_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const tradePage = useInPlaceRecordPage(search.trade)
  const tradePageOpened = tradePage.opened
  const pageOpen = tradeLayout.fullPage && Boolean(sheetTradeId)

  const [customerSheet, setCustomerSheet] = useState({ open: false, key: 0 })
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: customerSheet.open,
  })
  const view: TradeInView = search.view ?? "table"
  const tabs = useRegisterTabs(
    "kawave.trade-ins.tabs.v2",
    TRADE_IN_VIEWS,
    DEFAULT_TRADE_IN_TABS
  )
  const shownTabs = tabs.tabs.includes(view)
    ? tabs.tabs
    : TRADE_IN_VIEWS.map((item) => item.value).filter(
        (value) => value === view || tabs.tabs.includes(value)
      )
  const openView = useCallback(
    (next: TradeInView) =>
      onSearchChange({
        view: next === "table" ? undefined : next,
        page: undefined,
        status: undefined,
        trade: undefined,
      }),
    [onSearchChange]
  )

  const [text, setText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const settledSearch = (search.q ?? "").trim()
  const sort = readSort(search.sort, TRADE_IN_SORT_KEYS, DEFAULT_TRADE_IN_SORT)
  const sortValue = `${sort.key}_${sort.direction}` as const
  function setSort(key: TradeInSortKey, next: "asc" | "desc") {
    const value = `${key}_${next}`
    onSearchChange({
      sort: value === DEFAULT_TRADE_IN_SORT ? undefined : value,
    })
  }
  const columnState = useRegisterColumns({
    storageKey: "kawave.trade-ins",
    ids: TRADE_IN_COLUMN_IDS,
    optional: OPTIONAL_TRADE_IN_COLUMNS,
    defaultHidden: DEFAULT_HIDDEN_TRADE_IN_COLUMNS,
    onSort: (key, next) =>
      next
        ? setSort(key as TradeInSortKey, next)
        : onSearchChange({ sort: undefined }),
  })
  const [openedRow, setOpenedRow] = useState<TradeInRegisterRow>()
  const sheetRow =
    openedRow && openedRow.id === search.trade ? openedRow : undefined
  const openRow = useCallback(
    (row: TradeInRegisterRow) => {
      setOpenedRow(row)
      // A full page gets its own history entry, so its Back returns here.
      if (tradeLayout.fullPage && onSearchPush) {
        tradePageOpened(row.id)
        onSearchPush({ trade: row.id })
      } else onSearchChange({ trade: row.id })
    },
    [onSearchChange, onSearchPush, tradeLayout.fullPage, tradePageOpened]
  )
  const columns = useMemo(() => {
    const byId = tradeInColumns(openRow)
    return columnState.shownIds.map((id) => byId[id])
  }, [openRow, columnState.shownIds])

  // The Cancelled view fixes the status; the Status filter is for List.
  const status = view === "cancelled" ? "cancelled" : search.status
  const query = {
    status,
    from: search.from,
    to: search.to,
    search: settledSearch,
    sort: sortValue,
  }
  const size = useTablePageSize("kawave.trade-ins.page-size")
  const register = useRegisterPage<TradeInRegisterRow>({
    page: search.page ?? 1,
    onPageChange: (page) => onSearchChange(pageSearchPatch(page)),
    size,
    label: "Trade-in pages",
    queryKey: businessQueryKey([
      "documents",
      "trade-in-register",
      JSON.stringify(query),
    ]),
    enabled: books,
    fetchPage: (offset, limit, signal) =>
      fetchTradeInRegister(
        {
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

  const exportColumns = useMemo(
    () => exportColumnsFromTable(columns),
    [columns]
  )
  const download = useRegisterDownload({
    name: "Trade-ins",
    columns: exportColumns,
    load: (limit) =>
      collectRegisterRows(
        (offset, pageSize) =>
          fetchTradeInRegister({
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
    disabled: !books,
  })

  if (!books) {
    return (
      <div className="flex flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title="Trade-ins"
          titleIcon={CardExchange01Icon}
        />
        <PermissionAlert action="view trade-ins" />
      </div>
    )
  }

  const statusFilter = view === "cancelled" ? undefined : search.status
  const appliedCount =
    (statusFilter ? 1 : 0) + (search.from ? 1 : 0) + (search.to ? 1 : 0)
  const filtered = Boolean(settledSearch || appliedCount)
  const clearFilters = { status: undefined, from: undefined, to: undefined }
  const chips = [
    ...(statusFilter
      ? [
          {
            key: "status",
            kind: "Status",
            label: recordStatusLabel(statusFilter),
            clearLabel: "Clear status filter",
            onClear: () => onSearchChange({ status: undefined }),
          },
        ]
      : []),
    ...dateRangeChips(search.from, search.to, onSearchChange),
  ]
  const cancelledView = view === "cancelled"

  function closeTrade() {
    setSavedTradeId(null)
    onSearchChange({ trade: undefined, new: undefined })
  }
  const tradeSheet = (
    <TradeInSheet
      sheetLayout={tradeLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => tradePage.back(closeTrade)}
      tradeId={sheetTradeId}
      row={sheetRow}
      adding={adding}
      onClose={closeTrade}
      onSaved={(saved: SavedTradeIn) => {
        // The sale's id opens the trade-in it belongs to.
        setSavedTradeId(saved.sale.id)
        onSearchChange({ new: undefined, trade: saved.sale.id })
        toast.success("Trade-in saved.")
      }}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {pageOpen ? tradeSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => openView(value as TradeInView)}
      >
        <WorkspaceToolbar
          title="Trade-ins"
          titleIcon={CardExchange01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Trade-in views"
              views={TRADE_IN_VIEWS}
              tabs={shownTabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "trade-in-search",
            label: "Search trade-ins",
            placeholder: "Find number, customer, item or note",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            <RegisterDisplayMenu<
              TradeInSortKey,
              (typeof OPTIONAL_TRADE_IN_COLUMNS)[number]["id"]
            >
              sortKey={sort.key}
              direction={sort.direction}
              options={TRADE_IN_SORT_OPTIONS}
              onSortChange={setSort}
              columns={view === "list" ? undefined : OPTIONAL_TRADE_IN_COLUMNS}
              layouts={cancelledView}
              hiddenColumns={columnState.hidden}
              onToggleColumn={columnState.toggle}
            />
          }
          filters={{
            appliedCount,
            onClear: () => onSearchChange(clearFilters),
            children: (
              <FieldGroup>
                {cancelledView ? null : (
                  <FilterChoice
                    id="trade-in-status-filter"
                    icon={CheckmarkCircle02Icon}
                    label="Status"
                    anyLabel="Any status"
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
                )}
                <FilterDateRange
                  idPrefix="trade-in-date"
                  from={search.from}
                  to={search.to}
                  onChange={onSearchChange}
                />
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More trade-in actions"
          moreActions={[
            download,
            ...(canAddCustomer
              ? [
                  {
                    label: "Add trade-in customer",
                    icon: UserAdd01Icon,
                    onSelect: () =>
                      setCustomerSheet((current) => ({
                        open: true,
                        key: current.key + 1,
                      })),
                  },
                ]
              : []),
            {
              label: "Devices in stock",
              icon: SmartPhone01Icon,
              render: <Link to="/devices" />,
            },
          ]}
          primaryAction={
            canWrite
              ? {
                  label: "New trade-in",
                  shortLabel: "New",
                  onClick: () => {
                    setSavedTradeId(null)
                    onCreate()
                  },
                }
              : null
          }
        />
        <RegisterContent
          layout={
            view === "list" ? "list" : view === "table" ? "table" : undefined
          }
          aria-label={cancelledView ? "Cancelled trade-ins" : "Trade-ins"}
          data-view={view}
        >
          <RegisterRecords
            register={register}
            columns={columns}
            caption={cancelledView ? "Cancelled trade-ins" : "Trade-ins"}
            empty={
              <RegisterEmpty
                icon={CardExchange01Icon}
                title={
                  filtered
                    ? "No matching trade-ins"
                    : cancelledView
                      ? "No cancelled trade-ins"
                      : "No trade-ins yet"
                }
                description={
                  filtered
                    ? "Try another number, customer, item or date."
                    : undefined
                }
                filtered={filtered}
                onClearFilters={() => {
                  setText("")
                  onSearchChange({ ...clearFilters, q: undefined })
                }}
              />
            }
            selectedId={search.trade}
            onOpen={openRow}
            sort={sort}
            columnMenu={columnState.menu}
            recovery="Trade-ins could not be loaded. Check the connection and try again."
          />
        </RegisterContent>
      </Tabs>
      {pageOpen ? null : tradeSheet}
      {canAddCustomer ? (
        <PartyCreateSheet
          key={customerSheet.key}
          open={customerSheet.open}
          onOpenChange={(open) =>
            setCustomerSheet((current) => ({ ...current, open }))
          }
          origin="trade_in"
          kind="both"
          existingParties={parties.data ?? []}
          onSelected={() => undefined}
        />
      ) : null}
    </div>
  )
}
