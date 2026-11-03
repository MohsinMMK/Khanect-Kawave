import { RecordPanel } from "@/components/ui/record-panel"
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { AccountField } from "@/components/account-field"
import { DatePickerField } from "@/components/date-picker-field"
import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { StatusDot } from "@/components/register-cells"
import { staffLabel } from "@/lib/staff-labels"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Table, TableCell, TableFooter, TableRow } from "@/components/ui/table"
import {
  fetchAp,
  fetchApCsv,
  fetchAr,
  fetchArCsv,
  fetchBalanceSheet,
  fetchBalanceSheetCsv,
  fetchGeneralLedger,
  fetchProfitAndLoss,
  fetchProfitAndLossCsv,
  fetchStockValuation,
  fetchStockValuationCsv,
  fetchTrialBalance,
  fetchTrialBalanceCsv,
} from "@/lib/api"
import { useRegisterDownload } from "@/hooks/use-register-download"
import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import type { ExportColumn } from "@/lib/export-table"
import { keys } from "@/lib/query-keys"
import { moneyEqual } from "@/lib/money"
import { formatBusinessDate } from "@/lib/qatar"
import {
  REPORTS,
  isBalanceSheet,
  isLedgerLines,
  isPartyBalances,
  isProfitAndLoss,
  isStockValuation,
  isTrialBalance,
  type ReportKind,
} from "./accounting-model"
import { InvalidReport, StatementTable } from "./accounting-ui"
import {
  accountingReportSheet,
  reportCellText,
  reportCellValue,
  type ReportCell,
} from "./accounting-report-export"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

type PartyBalanceRow = {
  id: string
  display_name: string
  entry_kind: string
  open_amount: string
}

/** Open receivables or payables as a fitted register with numbered pages. */
function PartyBalancesTable({
  rows,
  searched,
  report,
  resetKey,
}: {
  rows: PartyBalanceRow[]
  searched: boolean
  report: "receivables" | "payables"
  resetKey: string
}) {
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.accounting.party-balances",
    resetKey,
  })
  const { area: pagingArea } = paging
  return (
    <div ref={pagingArea} className="flex flex-col">
      <RecordsTable
        density="register"
        columnFit
        rows={paging.rows}
        pager={<TablePager {...paging.pager} />}
        emptyTitle={
          searched ? "No matching customers or suppliers" : "Nothing open"
        }
        emptyDescription={
          searched
            ? "Try a different name."
            : `No open ${report === "receivables" ? "receivables" : "payables"}.`
        }
        columns={[
          {
            id: "name",
            header: "Customer or supplier",
            cell: (row) => row.display_name,
          },
          {
            id: "kind",
            header: "Entry",
            hideOnMobile: true,
            cell: (row) => row.entry_kind,
          },
          {
            id: "open",
            header: "Open",
            numeric: true,
            cell: (row) => <MoneyText value={row.open_amount} />,
          },
        ]}
      />
    </div>
  )
}

type LedgerRow = {
  id: string
  /** The business date, not the UTC instant it was recorded. */
  transaction_date: string
  debit: string
  credit: string
  memo: string
}

/** One account's general ledger entries as a fitted register with numbered pages. */
function LedgerTable({
  rows,
  resetKey,
}: {
  rows: LedgerRow[]
  resetKey: string
}) {
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.accounting.ledger",
    resetKey,
  })
  const { area: pagingArea } = paging
  return (
    <div ref={pagingArea} className="flex flex-col">
      <RecordsTable
        density="register"
        columnFit
        rows={paging.rows}
        pager={<TablePager {...paging.pager} />}
        emptyTitle="No entries"
        emptyDescription="No entries match this account and date range."
        columns={[
          {
            id: "at",
            header: "Date",
            cell: (row) => formatBusinessDate(row.transaction_date),
          },
          {
            id: "debit",
            header: "Debit",
            numeric: true,
            cell: (row) => <MoneyText value={row.debit} />,
          },
          {
            id: "credit",
            header: "Credit",
            numeric: true,
            cell: (row) => <MoneyText value={row.credit} />,
          },
          { id: "memo", header: "Memo", cell: (row) => row.memo || "—" },
        ]}
      />
    </div>
  )
}

/** The server's CSV for a report; the general ledger has none. */
function fetchReportCsv(
  report: Exclude<ReportKind, "general_ledger">,
  scope: { asOf?: string; from?: string; to?: string }
) {
  switch (report) {
    case "trial_balance":
      return fetchTrialBalanceCsv(scope.asOf)
    case "profit_loss":
      return fetchProfitAndLossCsv(scope.from, scope.to)
    case "balance_sheet":
      return fetchBalanceSheetCsv(scope.asOf)
    case "stock":
      return fetchStockValuationCsv()
    case "receivables":
      return fetchArCsv()
    case "payables":
      return fetchApCsv()
  }
}

export function ReportsPanel({
  initialReport = "trial_balance",
  onDownloadAction,
}: {
  initialReport?: ReportKind
  /**
   * Hands the Download row to the page's More menu (the page owns the
   * toolbar); `null` when the panel goes away.
   */
  onDownloadAction?: (action: WorkspaceToolbarMoreAction | null) => void
} = {}) {
  const [report, setReport] = useState<ReportKind>(initialReport)
  const [draftAsOf, setDraftAsOf] = useState("")
  const [draftFrom, setDraftFrom] = useState("")
  const [draftTo, setDraftTo] = useState("")
  const [draftAccountId, setDraftAccountId] = useState("")
  const [appliedAsOf, setAppliedAsOf] = useState("")
  const [appliedFrom, setAppliedFrom] = useState("")
  const [appliedTo, setAppliedTo] = useState("")
  const [appliedAccountId, setAppliedAccountId] = useState("")
  const [partySearch, setPartySearch] = useState("")

  const selectedReport =
    REPORTS.find((option) => option.value === report) ?? REPORTS[0]
  const usesAsOf = report === "trial_balance" || report === "balance_sheet"
  const usesRange = report === "profit_loss" || report === "general_ledger"
  const dateRangeInvalid = Boolean(
    usesRange && draftFrom && draftTo && draftFrom > draftTo
  )
  const queryEnabled = report !== "general_ledger" || Boolean(appliedAccountId)

  const reportQuery = useQuery({
    queryKey:
      report === "trial_balance"
        ? keys.reports.tb(appliedAsOf)
        : report === "profit_loss"
          ? keys.reports.pnl(appliedFrom, appliedTo)
          : report === "balance_sheet"
            ? keys.reports.bs(appliedAsOf)
            : report === "stock"
              ? keys.reports.stock
              : report === "receivables"
                ? keys.reports.ar
                : report === "payables"
                  ? keys.reports.ap
                  : keys.reports.gl(appliedAccountId, appliedFrom, appliedTo),
    queryFn: async (): Promise<unknown> => {
      switch (report) {
        case "trial_balance":
          return fetchTrialBalance(appliedAsOf || undefined)
        case "profit_loss":
          return fetchProfitAndLoss(
            appliedFrom || undefined,
            appliedTo || undefined
          )
        case "balance_sheet":
          return fetchBalanceSheet(appliedAsOf || undefined)
        case "stock":
          return fetchStockValuation()
        case "receivables":
          return fetchAr()
        case "payables":
          return fetchAp()
        case "general_ledger":
          return fetchGeneralLedger({
            account_id: appliedAccountId,
            from_date: appliedFrom || undefined,
            to_date: appliedTo || undefined,
          })
      }
    },
    enabled: queryEnabled,
  })

  // CSV is the server's own export where it has one; Excel and PDF are built
  // from the rows the report shows.
  const sheet = accountingReportSheet(report, reportQuery.data, partySearch)
  const sheetColumns: ExportColumn<ReportCell[]>[] = (sheet?.headers ?? []).map(
    (header, index) => ({
      header,
      value: (row) => reportCellValue(row[index]),
      text: (row) => reportCellText(row[index]),
    })
  )
  // The server's CSV has no party search, so a searched list is built here.
  const searched =
    (report === "receivables" || report === "payables") &&
    partySearch.trim() !== ""
  const download = useRegisterDownload({
    name: selectedReport.label,
    columns: sheetColumns,
    rows: sheet?.rows ?? [],
    serverCsv:
      report === "general_ledger" || searched
        ? undefined
        : async () => ({
            text: await fetchReportCsv(report, {
              asOf: appliedAsOf || undefined,
              from: appliedFrom || undefined,
              to: appliedTo || undefined,
            }),
            truncated: false,
          }),
    disabled: !sheet,
  })
  useEffect(() => {
    onDownloadAction?.(download)
    return () => onDownloadAction?.(null)
  }, [download, onDownloadAction])

  function applyScope() {
    if (dateRangeInvalid) return
    setAppliedAsOf(draftAsOf)
    setAppliedFrom(draftFrom)
    setAppliedTo(draftTo)
    setAppliedAccountId(draftAccountId)
  }

  function openGeneralLedger(accountId: string) {
    setDraftAccountId(accountId)
    setAppliedAccountId(accountId)
    setReport("general_ledger")
  }

  function renderReport() {
    const retry = () => {
      void reportQuery.refetch()
    }
    const data = reportQuery.data

    if (report === "trial_balance") {
      if (!isTrialBalance(data)) return <InvalidReport onRetry={retry} />
      return (
        <>
          <StatementTable
            title="Account balances"
            rows={data.accounts}
            onOpenLedger={openGeneralLedger}
          />
          <Table grid>
            <TableFooter>
              <TableRow>
                <TableCell>
                  <span className="font-medium">Total</span>
                </TableCell>
                <TableCell variant="numeric">
                  <MoneyText value={data.total_debit} />
                </TableCell>
                <TableCell variant="numeric">
                  <MoneyText value={data.total_credit} />
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <Badge
            variant={
              moneyEqual(data.total_debit, data.total_credit)
                ? "secondary"
                : "destructive"
            }
          >
            {moneyEqual(data.total_debit, data.total_credit)
              ? "Debits and credits match"
              : "Out of balance"}
          </Badge>
        </>
      )
    }

    if (report === "profit_loss") {
      if (!isProfitAndLoss(data)) return <InvalidReport onRetry={retry} />
      return (
        <>
          <StatementTable
            title="Income"
            rows={data.income}
            onOpenLedger={openGeneralLedger}
          />
          <StatementTable
            title="Cost of sales"
            rows={data.cogs}
            onOpenLedger={openGeneralLedger}
          />
          <div className="flex items-center justify-between border-y py-3 font-medium">
            <span>Gross profit</span>
            <MoneyText value={data.gross_profit} />
          </div>
          <StatementTable
            title="Expenses"
            rows={data.expenses}
            onOpenLedger={openGeneralLedger}
          />
          <div className="flex items-center justify-between border-y-2 py-3 text-base font-medium">
            <span>Net result</span>
            <MoneyText value={data.net_result} />
          </div>
        </>
      )
    }

    if (report === "balance_sheet") {
      if (!isBalanceSheet(data)) return <InvalidReport onRetry={retry} />
      return (
        <>
          <StatementTable
            title="Assets"
            rows={data.assets}
            onOpenLedger={openGeneralLedger}
          />
          <div className="flex items-center justify-between border-y py-3 font-medium">
            <span>Total assets</span>
            <MoneyText value={data.total_assets} />
          </div>
          <StatementTable
            title="Liabilities"
            rows={data.liabilities}
            onOpenLedger={openGeneralLedger}
          />
          <StatementTable
            title="Equity"
            rows={data.equity}
            onOpenLedger={openGeneralLedger}
          />
          <div className="flex items-center justify-between border-t py-3">
            <span>
              Unclosed current result
              <span className="ms-2 text-xs font-normal text-muted-foreground">
                not a performance figure
              </span>
            </span>
            <MoneyText value={data.current_result} />
          </div>
          <div className="flex items-center justify-between border-y-2 py-3 text-base font-medium">
            <span>Total liabilities and equity</span>
            <MoneyText value={data.total_liabilities_and_equity} />
          </div>
        </>
      )
    }

    if (report === "stock") {
      if (!isStockValuation(data)) return <InvalidReport onRetry={retry} />
      return (
        <div className="grid gap-6 lg:grid-cols-2">
          <RecordPanel
            variant="muted"
            padding="row"
            spacing="tight"
            className="flex flex-wrap items-center justify-between lg:col-span-2"
          >
            <div>
              <p className="font-medium">{data.location_context.name}</p>
              <p className="text-sm text-muted-foreground">
                Stock changes are recorded against this shop location
              </p>
            </div>
            <span className="font-mono text-sm">
              {data.location_context.code}
            </span>
          </RecordPanel>
          <div className="lg:col-span-2">
            <Button
              variant="link"
              size="text-link"
              role="link"
              nativeButton={false}
              render={<Link to="/stock-movements" />}
            >
              View stock history
            </Button>
          </div>
          <section className="lg:col-span-2" aria-label="Stock by location">
            <SectionTitle level={3} size="sm" className="mb-2">
              Stock by location
            </SectionTitle>
            {data.locations.length === 0 ? (
              <Empty variant="compact" kind="nothing-yet">
                <EmptyHeader>
                  <EmptyDescription>
                    No valued stock by location.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {data.locations.map((location) => (
                  <RecordPanel key={location.id} padding="default">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{location.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {location.code}
                        </p>
                      </div>
                      <MoneyText value={location.total} />
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {location.device_count} devices ·{" "}
                      {location.accessory_count} quantity balances
                    </p>
                  </RecordPanel>
                ))}
              </div>
            )}
          </section>
          <section>
            <SectionTitle level={3} size="sm" className="mb-2">
              Devices
            </SectionTitle>
            <RecordsTable
              fit={false}
              density="register"
              columnFit
              rows={data.devices.map((row) => ({ ...row, id: row.device_id }))}
              emptyTitle="No valued devices"
              emptyDescription="Only stock you have now is included."
              columns={[
                {
                  id: "status",
                  header: "Status",
                  kind: "status",
                  cell: (row) => (
                    <StatusDot tone="muted">{staffLabel(row.status)}</StatusDot>
                  ),
                },
                {
                  id: "location",
                  header: "Location",
                  cell: (row) => row.location_code,
                },
                {
                  id: "cost",
                  header: "Current cost",
                  numeric: true,
                  cell: (row) => <MoneyText value={row.current_cost} />,
                },
              ]}
            />
          </section>
          <section>
            <SectionTitle level={3} size="sm" className="mb-2">
              Accessories
            </SectionTitle>
            <RecordsTable
              fit={false}
              density="register"
              columnFit
              rows={data.accessories.map((row) => ({
                ...row,
                id: row.variant_id,
              }))}
              emptyTitle="No valued accessories"
              emptyDescription="Accessories in stock are valued at their average cost."
              columns={[
                { id: "sku", header: "Item code", cell: (row) => row.sku },
                {
                  id: "location",
                  header: "Location",
                  cell: (row) => row.location_code,
                },
                {
                  id: "qty",
                  header: "Quantity",
                  cell: (row) => {
                    const stock = `${row.quantity}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
                    return row.transaction_quantity_equivalent &&
                      row.active_pack_symbol
                      ? `${row.transaction_quantity_equivalent} ${row.active_pack_symbol} → ${stock}`
                      : stock
                  },
                },
                {
                  id: "value",
                  header: "Value",
                  numeric: true,
                  cell: (row) => <MoneyText value={row.value} />,
                },
              ]}
            />
          </section>
          <div className="flex items-center justify-between border-y-2 py-3 text-base font-medium lg:col-span-2">
            <span>Total stock value</span>
            <MoneyText value={data.total} />
          </div>
        </div>
      )
    }

    if (report === "receivables" || report === "payables") {
      if (!isPartyBalances(data)) return <InvalidReport onRetry={retry} />
      const search = partySearch.trim().toLocaleLowerCase()
      const rows = data
        .filter((row) => row.display_name.toLocaleLowerCase().includes(search))
        .map((row) => ({ ...row, id: row.party_id }))
      return (
        <>
          <Field className="max-w-sm">
            <FieldLabel htmlFor="party-balance-search">
              Search parties
            </FieldLabel>
            <Input
              id="party-balance-search"
              type="search"
              placeholder="Name"
              value={partySearch}
              onChange={(event) => setPartySearch(event.target.value)}
            />
          </Field>
          <PartyBalancesTable
            rows={rows}
            searched={Boolean(search)}
            report={report}
            resetKey={`${report}|${search}`}
          />
        </>
      )
    }

    if (!appliedAccountId) {
      return (
        <Alert>
          <AlertTitle>Choose an account</AlertTitle>
          <AlertDescription>
            Select an account above, then apply the date range to load its
            entries.
          </AlertDescription>
        </Alert>
      )
    }
    if (!isLedgerLines(data)) return <InvalidReport onRetry={retry} />
    return (
      <LedgerTable
        rows={data.map((row, index) => ({
          ...row,
          id: `${row.journal_id}-${index}`,
        }))}
        resetKey={appliedAccountId}
      />
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div
        role="group"
        aria-label="Report filters"
        className="flex min-w-0 flex-wrap items-end gap-3"
      >
        <p id="report-description" className="sr-only">
          {selectedReport.description}
        </p>
        <Field className="w-full sm:w-72">
          <FieldLabel htmlFor="report-kind">Report</FieldLabel>
          <AppSelect
            id="report-kind"
            value={report}
            onChange={(value) => {
              setReport(value as ReportKind)
              setPartySearch("")
            }}
            placeholder="Choose report"
            options={REPORTS.map(({ value, label }) => ({ value, label }))}
            aria-describedby="report-description"
          />
        </Field>
        {usesAsOf ? (
          <DatePickerField
            id="report-as-of"
            label="As of"
            value={draftAsOf}
            onChange={setDraftAsOf}
            className="min-w-0 flex-1 sm:w-44 sm:flex-none"
          />
        ) : null}
        {usesRange ? (
          <>
            <DatePickerField
              id="report-from"
              label="From"
              value={draftFrom}
              onChange={setDraftFrom}
              aria-invalid={dateRangeInvalid}
              className="w-[calc(50%-0.375rem)] sm:w-44"
            />
            <DatePickerField
              id="report-to"
              label="To"
              value={draftTo}
              onChange={setDraftTo}
              aria-invalid={dateRangeInvalid}
              className="w-[calc(50%-0.375rem)] sm:w-44"
            />
          </>
        ) : null}
        {report === "general_ledger" ? (
          <div className="w-full sm:w-72">
            <AccountField
              id="gl-acc"
              label="General ledger account"
              value={draftAccountId}
              onChange={setDraftAccountId}
            />
          </div>
        ) : null}
        {usesAsOf || usesRange ? (
          <Button
            type="button"
            className={usesAsOf ? "shrink-0" : "ms-auto sm:ms-0"}
            onClick={applyScope}
            disabled={
              dateRangeInvalid ||
              (report === "general_ledger" && !draftAccountId)
            }
          >
            Apply
          </Button>
        ) : null}
      </div>
      {dateRangeInvalid ? (
        <p role="alert" className="text-sm text-destructive">
          From date must be on or before To date.
        </p>
      ) : null}
      <section
        aria-label={selectedReport.label}
        className="flex min-w-0 flex-col gap-4"
      >
        <header className="flex items-start justify-between gap-3">
          <div>
            <SectionTitle level={3}>{selectedReport.label}</SectionTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {usesAsOf
                ? appliedAsOf
                  ? `As of ${formatBusinessDate(appliedAsOf)}`
                  : "As of today"
                : usesRange
                  ? appliedFrom || appliedTo
                    ? `${formatBusinessDate(appliedFrom, "Beginning")} to ${formatBusinessDate(appliedTo, "Today")}`
                    : "All dates"
                  : "As of today"}
            </p>
          </div>
        </header>
        <div className="flex min-w-0 flex-col gap-4">
          {queryEnabled ? (
            <QueryGate
              isPending={reportQuery.isPending}
              error={reportQuery.error}
              onRetry={() => void reportQuery.refetch()}
              isRetrying={reportQuery.isFetching}
              errorTitle={`${selectedReport.label} failed`}
            >
              {renderReport()}
            </QueryGate>
          ) : (
            renderReport()
          )}
        </div>
      </section>
    </div>
  )
}
