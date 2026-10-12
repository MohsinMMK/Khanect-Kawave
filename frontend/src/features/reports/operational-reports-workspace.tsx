import { RegisterPagination } from "@/components/register-pagination"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { MoneyText } from "@/components/money-text"
import { SimpleWorkspaceHeader } from "@/components/simple-workspace-header"
import { SectionTitle } from "@/components/workspace-heading"
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@/components/ui/collapsible"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  fetchInventoryLocations,
  fetchOperationalReport,
  fetchOperationalReportCsv,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { locationLabel } from "@/lib/location-label"
import { isBooksRole } from "@/lib/roles"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import type { OperationalReportKind, OperationalReportRow } from "@/lib/types"
import { download } from "@/features/accounting/accounting-model"

const REPORT_OPTIONS: {
  value: OperationalReportKind
  label: string
  booksOnly?: boolean
}[] = [
  { value: "sales", label: "Sales by item" },
  { value: "purchases", label: "Purchases", booksOnly: true },
  { value: "returns", label: "Returns" },
  { value: "dues", label: "Money owed" },
  { value: "shifts", label: "Till history" },
  { value: "audit", label: "Activity log", booksOnly: true },
  { value: "stock_age", label: "Stock age & expiry" },
]

function text(value: unknown, fallback = "Unavailable") {
  return typeof value === "string" && value ? value : fallback
}

function money(value: unknown) {
  return typeof value === "string" ? <MoneyText value={value} /> : "Unavailable"
}

function reportLocation(row: OperationalReportRow) {
  if (!row.location_name && !row.location_code) return "Unavailable"
  return locationLabel({
    id: row.location_id,
    code: row.location_code,
    name: row.location_name,
  })
}

function quantity(row: OperationalReportRow) {
  const recorded =
    typeof row.quantity === "string" ? displayQuantity(row.quantity) : undefined
  const stock = `${text(recorded)}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
  return row.transaction_quantity && row.pack_symbol
    ? `${displayQuantity(row.transaction_quantity)} ${row.pack_symbol} → ${stock}`
    : stock
}

function columnsFor(
  kind: OperationalReportKind,
  books: boolean
): RecordsTableColumn<OperationalReportRow>[] {
  if (kind === "sales") {
    return [
      {
        id: "item",
        header: "Item",
        width: "identity",
        cell: (row) => text(row.item_name),
      },
      {
        id: "category",
        header: "Category",
        hideOnMobile: true,
        cell: (row) =>
          text(
            row.category_name,
            row.category_snapshot_source === "legacy_unknown"
              ? "Historical category unavailable"
              : "Uncategorized"
          ),
      },
      {
        id: "location",
        header: "Location",
        hideOnMobile: true,
        cell: (row) => reportLocation(row),
      },
      {
        id: "quantity",
        header: "Quantity",
        numeric: true,
        cell: (row) => quantity(row),
      },
      {
        id: "net",
        header: "Net sales",
        width: "money",
        cell: (row) => money(row.net_sales),
      },
      ...(books
        ? [
            {
              id: "margin",
              header: "Margin",
              width: "money" as const,
              cell: (row: OperationalReportRow) => money(row.margin),
            },
          ]
        : []),
    ]
  }
  if (kind === "purchases") {
    return [
      {
        id: "supplier",
        header: "Supplier",
        cell: (row) => text(row.supplier_name),
      },
      {
        id: "item",
        header: "Item",
        width: "identity",
        cell: (row) => text(row.item_name),
      },
      {
        id: "location",
        header: "Location",
        hideOnMobile: true,
        cell: (row) => reportLocation(row),
      },
      {
        id: "quantity",
        header: "Quantity",
        numeric: true,
        cell: (row) => quantity(row),
      },
      {
        id: "value",
        header: "Purchase value",
        width: "money",
        cell: (row) => money(row.purchase_value),
      },
    ]
  }
  if (kind === "returns") {
    return [
      { id: "kind", header: "Return", cell: (row) => text(row.doc_type) },
      {
        id: "item",
        header: "Item",
        width: "identity",
        cell: (row) => text(row.item_name),
      },
      {
        id: "location",
        header: "Location",
        hideOnMobile: true,
        cell: (row) => reportLocation(row),
      },
      {
        id: "quantity",
        header: "Quantity",
        numeric: true,
        cell: (row) => quantity(row),
      },
      {
        id: "net",
        header: "Net return",
        width: "money",
        cell: (row) => money(row.net_return),
      },
    ]
  }
  if (kind === "dues") {
    return [
      {
        id: "party",
        header: "Customer or supplier",
        width: "identity",
        cell: (row) => text(row.party_name),
      },
      {
        id: "status",
        header: "Status",
        kind: "status",
        cell: (row) => <Badge variant="outline">{text(row.due_status)}</Badge>,
      },
      {
        id: "due",
        header: "Due",
        hideOnMobile: true,
        cell: (row) => text(row.due_on),
      },
      {
        id: "open",
        header: "Still owed",
        width: "money",
        cell: (row) => money(row.open_amount),
      },
    ]
  }
  if (kind === "shifts") {
    return [
      {
        id: "staff",
        header: "Staff member",
        cell: (row) => text(row.opened_by),
      },
      {
        id: "status",
        header: "Status",
        kind: "status",
        cell: (row) => <Badge variant="outline">{text(row.status)}</Badge>,
      },
      {
        id: "opening",
        header: "Start cash",
        width: "money",
        cell: (row) => money(row.opening_cash),
      },
      {
        id: "expected",
        header: "Should be",
        width: "money",
        cell: (row) => money(row.expected_cash),
      },
      {
        id: "variance",
        header: "Difference",
        hideOnMobile: true,
        width: "money",
        cell: (row) => money(row.variance),
      },
    ]
  }
  if (kind === "audit") {
    return [
      {
        id: "action",
        header: "What changed",
        width: "identity",
        cell: (row) => text(row.action),
      },
      { id: "actor", header: "Who", cell: (row) => text(row.actor) },
      {
        id: "entity",
        header: "Record",
        hideOnMobile: true,
        cell: (row) => `${text(row.entity_type)} · ${text(row.entity_id)}`,
      },
      {
        id: "occurred",
        header: "When",
        hideOnMobile: true,
        cell: (row) => text(row.occurred_at),
      },
    ]
  }
  return [
    {
      id: "item",
      header: "Device",
      width: "identity",
      cell: (row) => `${text(row.product_name)} · ${text(row.variant_name)}`,
    },
    {
      id: "location",
      header: "Location",
      cell: (row) => reportLocation(row),
    },
    {
      id: "age",
      header: "Age",
      numeric: true,
      cell: (row) =>
        row.age_days === null || row.age_days === undefined
          ? "Unavailable"
          : `${row.age_days} days`,
    },
    {
      id: "expiry",
      header: "Expiry",
      cell: () => "Unavailable — no expiry saved",
    },
    ...(books
      ? [
          {
            id: "cost",
            header: "Current cost",
            width: "money" as const,
            cell: (row: OperationalReportRow) => money(row.current_cost),
          },
        ]
      : []),
  ]
}

export function OperationalReportsWorkspace() {
  const { user } = useAuth()
  const books = Boolean(user && isBooksRole(user.role))
  const options = REPORT_OPTIONS.filter((option) => books || !option.booksOnly)
  const [kind, setKind] = useState<OperationalReportKind>(() => {
    const requested = new URLSearchParams(window.location.search).get("kind")
    return REPORT_OPTIONS.some((option) => option.value === requested)
      ? (requested as OperationalReportKind)
      : "sales"
  })
  const [draftFrom, setDraftFrom] = useState("")
  const [draftTo, setDraftTo] = useState("")
  const [draftLocation, setDraftLocation] = useState("")
  const [draftEntryKind, setDraftEntryKind] = useState("receivable")
  const [applied, setApplied] = useState({
    from: "",
    to: "",
    location: "",
    entryKind: "receivable",
  })
  const [cursor, setCursor] = useState("")
  const [cursorHistory, setCursorHistory] = useState<string[]>([])
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<unknown>(null)
  const rangeInvalid = Boolean(draftFrom && draftTo && draftFrom > draftTo)
  const filters = useMemo(
    () => ({
      ...(applied.from ? { from_date: applied.from } : {}),
      ...(applied.to ? { to_date: applied.to } : {}),
      ...(applied.location ? { location_id: applied.location } : {}),
      ...(kind === "dues" ? { entry_kind: applied.entryKind } : {}),
      ...(cursor ? { cursor } : {}),
      limit: 50,
    }),
    [applied, cursor, kind]
  )
  const report = useQuery({
    queryKey: keys.operationalReport(
      kind,
      Object.fromEntries(
        Object.entries(filters).map(([key, value]) => [key, String(value)])
      )
    ),
    queryFn: () => fetchOperationalReport(kind, filters),
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
  })

  function applyFilters() {
    if (rangeInvalid) return
    setApplied({
      from: draftFrom,
      to: draftTo,
      location: draftLocation,
      entryKind: draftEntryKind,
    })
    setCursor("")
    setCursorHistory([])
  }

  async function exportReport() {
    setExporting(true)
    setExportError(null)
    try {
      const csv = await fetchOperationalReportCsv(kind, {
        ...(applied.from ? { from_date: applied.from } : {}),
        ...(applied.to ? { to_date: applied.to } : {}),
        ...(applied.location ? { location_id: applied.location } : {}),
        ...(kind === "dues" ? { entry_kind: applied.entryKind } : {}),
      })
      download(`${kind.replaceAll("_", "-")}.csv`, csv)
    } catch (error) {
      setExportError(error)
    } finally {
      setExporting(false)
    }
  }

  const data = report.data
  const columns = columnsFor(kind, books)
  const rowLink =
    kind === "sales" ||
    kind === "purchases" ||
    kind === "returns" ||
    kind === "dues"
      ? (row: OperationalReportRow) => ({
          to: "/documents/$documentId" as const,
          params: { documentId: row.document_id ?? row.id },
        })
      : kind === "stock_age"
        ? (row: OperationalReportRow) => ({
            to: "/devices/$deviceId" as const,
            params: { deviceId: row.device_id ?? row.id },
          })
        : undefined
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SimpleWorkspaceHeader title="Reports" />
      <div
        role="group"
        aria-label="Report filters"
        className="grid min-w-0 grid-cols-2 items-end gap-3 lg:grid-cols-4 xl:flex xl:flex-wrap xl:[&>[data-slot=field]]:min-w-32 xl:[&>[data-slot=field]]:flex-1"
      >
        <Field className="col-span-2 min-w-0 lg:col-span-1">
          <FieldLabel htmlFor="operational-report-kind">Report</FieldLabel>
          <AppSelect
            id="operational-report-kind"
            value={kind}
            onChange={(value) => {
              setKind(value as OperationalReportKind)
              setCursor("")
              setCursorHistory([])
            }}
            placeholder="Choose report"
            options={options}
          />
        </Field>
        <DatePickerField
          id="operational-from"
          label="From"
          value={draftFrom}
          onChange={setDraftFrom}
          aria-invalid={rangeInvalid}
        />
        <DatePickerField
          id="operational-to"
          label="To"
          value={draftTo}
          onChange={setDraftTo}
          aria-invalid={rangeInvalid}
        />
        <Field className="col-span-2 min-w-0 lg:col-span-1">
          <FieldLabel htmlFor="operational-location">Location</FieldLabel>
          <AppSelect
            id="operational-location"
            value={draftLocation}
            onChange={setDraftLocation}
            placeholder="All locations"
            clearLabel="All locations"
            options={(locations.data ?? []).map((location) => ({
              value: location.id,
              label: locationLabel(location),
            }))}
          />
        </Field>
        {kind === "dues" ? (
          <Field className="col-span-2 min-w-0 lg:col-span-1">
            <FieldLabel htmlFor="operational-entry-kind">Balance</FieldLabel>
            <AppSelect
              id="operational-entry-kind"
              value={draftEntryKind}
              onChange={setDraftEntryKind}
              placeholder="Balance kind"
              options={[
                { value: "receivable", label: "Customers owe you" },
                ...(books
                  ? [{ value: "payable", label: "You owe suppliers" }]
                  : []),
              ]}
            />
          </Field>
        ) : null}
        <div className="col-span-2 flex shrink-0 items-center justify-end gap-2 lg:col-span-4">
          <Button type="button" onClick={applyFilters} disabled={rangeInvalid}>
            Apply filters
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-describedby="operational-export-scope"
            onClick={() => void exportReport()}
            disabled={exporting || report.isPending}
          >
            {exporting ? "Exporting" : "Export CSV"}
          </Button>
        </div>
        <p
          id="operational-export-scope"
          className="col-span-2 text-xs text-muted-foreground lg:col-span-4"
        >
          Export CSV uses applied filters and covers the full filtered result,
          not just the current page. Apply filters first; unsaved changes are
          not exported.
        </p>
        {rangeInvalid ? (
          <p
            role="alert"
            className="col-span-2 text-sm text-destructive lg:col-span-4 xl:w-full"
          >
            From date must not be after to date.
          </p>
        ) : null}
      </div>
      {exportError ? (
        <ErrorAlert error={exportError} title="Could not export report" />
      ) : null}
      {report.isPending ? (
        <LoadingBlock label="Loading operational report" />
      ) : report.error ? (
        <ErrorAlert
          error={report.error}
          onRetry={() => void report.refetch()}
          isRetrying={report.isFetching}
        />
      ) : data ? (
        <section
          className="flex min-w-0 flex-col gap-4"
          aria-label="Operational report results"
        >
          <div className="flex flex-col gap-1">
            <SectionTitle>
              {REPORT_OPTIONS.find((option) => option.value === kind)?.label}
            </SectionTitle>
            <p className="text-sm text-muted-foreground">
              {kind === "dues" ? (
                <>
                  {applied.entryKind === "payable"
                    ? "You owe suppliers"
                    : "Customers owe you"}
                  {" · "}
                </>
              ) : null}
              {applied.from || applied.to
                ? `${applied.from || "Beginning"} – ${applied.to || "No end date"}`
                : "All dates"}
              {" · "}
              {applied.location
                ? (() => {
                    const selected = locations.data?.find(
                      (location) => location.id === applied.location
                    )
                    return selected
                      ? locationLabel(selected)
                      : "Selected location"
                  })()
                : "All locations"}
            </p>
          </div>
          <Collapsible>
            <CollapsibleTrigger
              render={<Button variant="ghost" size="sm" className="group" />}
            >
              About this report
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                aria-hidden="true"
                className="group-aria-expanded:rotate-180"
              />
            </CollapsibleTrigger>
            <CollapsibleContent
              variant="supporting-text"
              className="max-w-prose"
            >
              {data.definition}
              {data.unavailable_fields.length
                ? ` Unavailable fields: ${data.unavailable_fields.join(", ")}.`
                : ""}
            </CollapsibleContent>
          </Collapsible>
          {data.rows.length === 0 ? (
            <Empty kind="no-results">
              <EmptyHeader>
                <EmptyTitle>
                  {data.availability === "unavailable"
                    ? "Report unavailable"
                    : "No matching records"}
                </EmptyTitle>
                <EmptyDescription>
                  {data.availability === "unavailable"
                    ? data.definition
                    : "Try a different date range or location."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <RecordsTable
              rows={data.rows}
              emptyKind="no-results"
              columns={columns}
              caption={
                REPORT_OPTIONS.find((option) => option.value === kind)?.label
              }
              emptyTitle={
                data.availability === "unavailable"
                  ? "Report unavailable"
                  : "No matching records"
              }
              emptyDescription={
                data.availability === "unavailable"
                  ? data.definition
                  : "Try a different date range or location."
              }
              rowLink={rowLink}
              scrollHint
              rowLinkColumn={
                kind === "stock_age"
                  ? { header: "Details", label: () => "View device" }
                  : {
                      header: "Document",
                      label: (row) => row.doc_number || "View document",
                    }
              }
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
        </section>
      ) : null}
    </div>
  )
}
