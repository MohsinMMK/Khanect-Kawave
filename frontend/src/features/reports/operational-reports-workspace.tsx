import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Analytics01Icon, Calendar03Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterPagination } from "@/components/register-pagination"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  fetchInventoryLocations,
  fetchOperationalReport,
  fetchOperationalReportCsv,
  type OperationalReportFilters,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { downloadCsv } from "@/lib/csv-download"
import { locationLabel } from "@/lib/location-label"
import { sumMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import type { OperationalReport, OperationalReportKind } from "@/lib/types"
import { RegisterEmpty } from "@/components/register-empty"

import { reportTableColumns } from "./report-columns"
import {
  OPTIONAL_REPORT_COLUMN_IDS,
  REPORT_COLUMN_IDS,
  REPORT_COLUMN_ORDER_STORAGE_KEY,
  REPORT_COLUMNS_STORAGE_KEY,
  REPORT_TABS_STORAGE_KEY,
  REPORT_VIEWS,
  reportColumnSpecs,
  reportView,
} from "./report-model"
import {
  REPORT_PERIODS,
  periodLabel,
  presetDates,
  type ReportDates,
  type ReportPeriod,
  type ReportPeriodPreset,
} from "./report-period"
import { isReportKind, type ReportSearch } from "./report-search"

const BALANCE_OPTIONS = [
  { value: "receivable", label: "Customers owe you" },
  { value: "payable", label: "You owe suppliers" },
]

/**
 * `/reports`: one view tab per report this person may see, a period menu
 * and Filters (location, the balance side of Money owed, exact dates) in
 * the view row, and the results in a register table. The tab and filters
 * live in the URL (`report-search.ts`); every choice updates the results
 * at once, and each scope is its own cached query, so going back to one is
 * instant. Export CSV (in More) exports the full result for the scope on
 * screen, not just the page.
 */
export function OperationalReportsWorkspace({
  search,
  onSearchChange,
}: {
  search: ReportSearch
  onSearchChange: (patch: Partial<ReportSearch>) => void
}) {
  const { user } = useAuth()
  const books = Boolean(user && isBooksRole(user.role))
  const views = useMemo(
    () => REPORT_VIEWS.filter((view) => books || !view.booksOnly),
    [books]
  )
  const defaultTabs = useMemo(() => views.map((view) => view.value), [views])
  const tabs = useRegisterTabs(REPORT_TABS_STORAGE_KEY, views, defaultTabs)
  const requestedKind = search.kind ?? "sales"
  const kind: OperationalReportKind = views.some(
    (view) => view.value === requestedKind
  )
    ? requestedKind
    : "sales"
  const period: ReportPeriod =
    search.from || search.to ? "custom" : (search.period ?? "all")
  const dates = useMemo<ReportDates>(
    () =>
      period === "custom"
        ? { from: search.from ?? "", to: search.to ?? "" }
        : presetDates(period),
    [period, search.from, search.to]
  )
  const location = search.location ?? ""
  // Only the books see suppliers' side; others get the server's default.
  const entryKind = books && search.balance === "payable" ? "payable" : null
  const [cursor, setCursor] = useState("")
  const [cursorHistory, setCursorHistory] = useState<string[]>([])
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<unknown>(null)

  const { hidden, toggle: toggleColumn } = useStoredHiddenColumns(
    REPORT_COLUMNS_STORAGE_KEY,
    OPTIONAL_REPORT_COLUMN_IDS
  )
  const { order, move: moveColumn } = useStoredColumnOrder(
    REPORT_COLUMN_ORDER_STORAGE_KEY,
    REPORT_COLUMN_IDS
  )

  function openKind(next: OperationalReportKind) {
    onSearchChange({
      kind: next === "sales" ? undefined : next,
      balance: next === "dues" ? search.balance : undefined,
    })
  }

  function choosePeriod(next: ReportPeriodPreset) {
    onSearchChange({
      period: next === "all" ? undefined : next,
      from: undefined,
      to: undefined,
    })
  }

  function chooseDates(next: ReportDates) {
    onSearchChange({
      period: undefined,
      from: next.from || undefined,
      to: next.to || undefined,
    })
  }

  function chooseLocation(next: string) {
    onSearchChange({ location: next || undefined })
  }

  function chooseBalance(next: string) {
    onSearchChange({ balance: next === "payable" ? "payable" : undefined })
  }

  // The scope on screen; Export CSV uses the same scope without paging.
  const scope = useMemo<OperationalReportFilters>(
    () => ({
      ...(dates.from ? { from_date: dates.from } : {}),
      ...(dates.to ? { to_date: dates.to } : {}),
      ...(location ? { location_id: location } : {}),
      ...(kind === "dues" && books
        ? { entry_kind: entryKind ?? "receivable" }
        : {}),
    }),
    [dates, location, kind, books, entryKind]
  )
  // Any change of scope, from here or from Back, starts at the first page
  // and drops an export failure that belonged to the old scope.
  const scopeKey = `${kind}:${JSON.stringify(scope)}`
  const [pagedScope, setPagedScope] = useState(scopeKey)
  if (pagedScope !== scopeKey) {
    setPagedScope(scopeKey)
    setCursor("")
    setCursorHistory([])
    setExportError(null)
  }
  const filters = useMemo<OperationalReportFilters>(
    () => ({ ...scope, ...(cursor ? { cursor } : {}), limit: 50 }),
    [scope, cursor]
  )
  const report = useQuery({
    queryKey: keys.operationalReport(
      kind,
      Object.fromEntries(
        Object.entries(filters).map(([key, value]) => [key, String(value)])
      )
    ),
    queryFn: () => fetchOperationalReport(kind, filters),
    // Keep the last page of the same report on screen while the next
    // scope loads, so the table does not flash; another report's rows
    // never stand in under the wrong columns.
    placeholderData: (previous: OperationalReport | undefined) =>
      previous?.kind === kind ? previous : undefined,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
  })

  async function exportReport() {
    setExporting(true)
    setExportError(null)
    try {
      const csv = await fetchOperationalReportCsv(kind, scope)
      downloadCsv(`${kind.replaceAll("_", "-")}.csv`, csv)
    } catch (error) {
      setExportError(error)
    } finally {
      setExporting(false)
    }
  }

  const specs = useMemo(() => reportColumnSpecs(kind, books), [kind, books])
  const firstId = specs[0].id
  const shownSpecs = useMemo(() => {
    const own = specs.map((spec) => spec.id)
    return order
      .filter((id) => own.includes(id) && !hidden.includes(id))
      .map((id) => specs.find((spec) => spec.id === id)!)
  }, [specs, order, hidden])
  const shownIds = shownSpecs.map((spec) => spec.id)
  const columns = useMemo(
    () => reportTableColumns(shownSpecs, firstId),
    [shownSpecs, firstId]
  )
  const columnMenu: RecordsTableColumnMenu = {
    // Reports keep the server's order; no column offers sorting.
    onSort: () => undefined,
    onMove: (id, offset) => moveColumn(id, offset, shownIds),
    onHide: (id) => {
      toggleColumn(id, false)
      const label = specs.find((spec) => spec.id === id)?.label ?? "Column"
      toast(`${label} hidden.`, {
        description: "Show it again from Display.",
        action: { label: "Show again", onClick: () => toggleColumn(id, true) },
      })
    },
  }

  const locationName = (id: string | null | undefined) => {
    if (!id) return "All locations"
    const selected = locations.data?.find((item) => item.id === id)
    return selected ? locationLabel(selected) : "Chosen location"
  }

  const payable = kind === "dues" && entryKind === "payable"
  const filtered = period !== "all" || Boolean(location) || payable
  function clearFilters() {
    onSearchChange({
      period: undefined,
      from: undefined,
      to: undefined,
      location: undefined,
      balance: undefined,
    })
  }
  const chips = [
    ...(period === "custom"
      ? [
          {
            key: "dates",
            kind: "Dates",
            label: periodLabel(period, dates),
            clearLabel: "Clear date filter",
            onClear: () => chooseDates({ from: "", to: "" }),
          },
        ]
      : []),
    ...(location
      ? [
          {
            key: "location",
            kind: "Location",
            label: locationName(location),
            clearLabel: "Clear location filter",
            onClear: () => chooseLocation(""),
          },
        ]
      : []),
    ...(payable
      ? [
          {
            key: "balance",
            kind: "Balance",
            label: "You owe suppliers",
            clearLabel: "Clear balance filter",
            onClear: () => chooseBalance(""),
          },
        ]
      : []),
  ]

  const view = reportView(kind)
  const data = report.data
  // The rows on screen are the whole result only on a single page; a
  // paged result shows its page count instead of a misleading sum.
  const whole = Boolean(
    data &&
    !data.next_cursor &&
    cursorHistory.length === 0 &&
    !report.isPlaceholderData
  )
  const totalField = view.total
  const footer = data?.rows.length ? (
    whole ? (
      <>
        Total: {data.rows.length} {view.unit}
        {totalField ? (
          <>
            {" · "}
            <MoneyText
              value={sumMoney(
                data.rows.map((row) => {
                  const value = row[totalField]
                  return typeof value === "string" ? value : "0"
                })
              )}
            />
          </>
        ) : null}
      </>
    ) : (
      `${data.rows.length} ${view.unit} on this page`
    )
  ) : undefined

  const rowLink =
    kind === "sales" ||
    kind === "purchases" ||
    kind === "returns" ||
    kind === "dues"
      ? (row: OperationalReport["rows"][number]) =>
          // A sale line's own id is not a document's, so a row without
          // its document has no link.
          row.document_id
            ? {
                to: "/documents/$documentId" as const,
                params: { documentId: row.document_id },
              }
            : null
      : kind === "stock_age"
        ? (row: OperationalReport["rows"][number]) =>
            row.device_id
              ? {
                  to: "/devices/$deviceId" as const,
                  params: { deviceId: row.device_id },
                }
              : null
        : undefined

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={kind}
        onValueChange={(value) => {
          if (isReportKind(value)) openKind(value)
        }}
      >
        <WorkspaceToolbar
          title="Reports"
          titleIcon={Analytics01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Reports"
              views={views}
              tabs={tabs.tabs}
              active={kind}
              onOpen={openKind}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          filters={{
            appliedCount:
              (period === "custom" ? 1 : 0) +
              (location ? 1 : 0) +
              (payable ? 1 : 0),
            onClear: clearFilters,
            children: (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="operational-location">
                    Location
                  </FieldLabel>
                  <AppSelect
                    id="operational-location"
                    value={location}
                    onChange={chooseLocation}
                    placeholder="All locations"
                    clearLabel="All locations"
                    options={(locations.data ?? []).map((item) => ({
                      value: item.id,
                      label: locationLabel(item),
                    }))}
                  />
                </Field>
                {kind === "dues" && books ? (
                  <Field>
                    <FieldLabel htmlFor="operational-entry-kind">
                      Balance
                    </FieldLabel>
                    <AppSelect
                      id="operational-entry-kind"
                      value={entryKind ?? "receivable"}
                      onChange={chooseBalance}
                      placeholder="Balance"
                      options={BALANCE_OPTIONS}
                    />
                  </Field>
                ) : null}
                <DatePickerField
                  id="operational-from"
                  label="From"
                  value={dates.from}
                  maxDate={dates.to || undefined}
                  onChange={(from) => chooseDates({ ...dates, from })}
                />
                <DatePickerField
                  id="operational-to"
                  label="To"
                  value={dates.to}
                  minDate={dates.from || undefined}
                  onChange={(to) => chooseDates({ ...dates, to })}
                />
              </FieldGroup>
            ),
          }}
          chips={chips}
          actions={
            <>
              <ReportPeriodMenu
                period={period}
                label={periodLabel(period, dates)}
                onChoose={choosePeriod}
              />
              <RegisterDisplayMenu<never, string>
                columns={specs.slice(1)}
                hiddenColumns={hidden}
                onToggleColumn={toggleColumn}
              />
            </>
          }
          moreLabel="More report actions"
          moreActions={[
            {
              label: exporting ? "Exporting…" : "Export CSV",
              onSelect: () => void exportReport(),
              disabled: exporting || report.isPending,
            },
          ]}
        />
        <section
          aria-label={view.label}
          aria-busy={report.isFetching}
          className="flex min-w-0 flex-col gap-4 pt-4"
        >
          {exportError ? (
            <ErrorAlert error={exportError} title="Could not export report" />
          ) : null}
          {report.isPending ? (
            <LoadingBlock label="Loading report" />
          ) : report.error ? (
            <ErrorAlert
              error={report.error}
              onRetry={() => void report.refetch()}
              isRetrying={report.isFetching}
            />
          ) : data ? (
            <>
              {data.rows.length === 0 ? (
                <RegisterEmpty
                  icon={view.icon}
                  title={
                    data.availability === "unavailable"
                      ? "Report unavailable"
                      : filtered
                        ? "Nothing matches these filters"
                        : `No ${view.unit} yet`
                  }
                  description={
                    data.availability === "unavailable"
                      ? data.definition
                      : filtered
                        ? "Try another period or location."
                        : undefined
                  }
                  filtered={filtered && data.availability !== "unavailable"}
                  onClearFilters={clearFilters}
                />
              ) : (
                <RecordsTable
                  density="register"
                  dividers={false}
                  columnFit
                  pinFirstColumn
                  scrollHint
                  rows={data.rows}
                  columns={columns}
                  columnMenu={columnMenu}
                  caption={view.label}
                  rowLink={rowLink}
                  rowLinkColumn={
                    kind === "stock_age"
                      ? { header: "Details", label: () => "View device" }
                      : {
                          header: "Document",
                          label: (row) => row.doc_number || "View document",
                        }
                  }
                  footer={footer}
                />
              )}
              <RegisterPagination
                label="Report pages"
                canPrevious={cursorHistory.length > 0}
                canNext={Boolean(data.next_cursor)}
                pending={report.isFetching}
                onPrevious={() => {
                  const history = [...cursorHistory]
                  setCursor(history.pop() ?? "")
                  setCursorHistory(history)
                }}
                onNext={() => {
                  if (!data.next_cursor) return
                  setCursorHistory((history) => [...history, cursor])
                  setCursor(data.next_cursor)
                }}
              />
            </>
          ) : null}
        </section>
      </Tabs>
    </div>
  )
}

/**
 * The period presets as one compact view-row control, styled like Display:
 * a calendar mark and the period's name. Exact dates live in Filters.
 */
function ReportPeriodMenu({
  period,
  label,
  onChoose,
}: {
  period: ReportPeriod
  label: string
  onChoose: (period: ReportPeriodPreset) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="fit-label"
            aria-label={`Period: ${label}`}
          />
        }
      >
        <HugeiconsIcon icon={Calendar03Icon} aria-hidden="true" />
        <span aria-hidden="true" className="in-data-[labels=icons]:hidden">
          {label}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Period</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={period}
            onValueChange={(next: ReportPeriodPreset) => onChoose(next)}
          >
            {REPORT_PERIODS.map((item) => (
              <DropdownMenuRadioItem key={item.value} value={item.value}>
                {item.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
