import { RecordPanel } from "@/components/ui/record-panel"
import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { AccountField } from "@/components/account-field"
import { DatePickerField } from "@/components/date-picker-field"
import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CompactEmpty } from "@/components/compact-empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { DatabaseLinesTotals } from "@/components/database/database-lines-table"
import { DatabaseStatementPage } from "@/components/database/database-statement-page"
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
import type { ExportColumn } from "@/lib/export-table"
import { keys } from "@/lib/query-keys"
import { moneyEqual } from "@/lib/money"
import { formatBusinessDate } from "@/lib/shop-time"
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
import {
  reportSearchPatch,
  reportUsesAsOf,
  reportUsesNameSearch,
  reportUsesRange,
  searchReport,
  searchScope,
  type ReportScope,
} from "./accounting-search"
import { InvalidReport, StatementTable } from "./accounting-ui"
import { ACCOUNTING_PAGE, type AccountingSearch } from "./accounting-views"
import {
  accountingReportSheet,
  reportCellText,
  reportCellValue,
  type ReportCell,
} from "./accounting-report-export"
import {
  LedgerTable,
  PartyBalancesTable,
  ValuedAccessoriesTable,
  ValuedDevicesTable,
} from "./report-tables"

/** The server returns at most this many general ledger lines (reports.rs). */
const GENERAL_LEDGER_LINE_LIMIT = 2000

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

/**
 * Accounting's Reports: a statement page (`DatabaseStatementPage`) under the
 * Accounting title band, with the report and its dates in the scope row and
 * Download first in More. The report, its applied dates, the ledger account
 * and the party search live in the URL (`accounting-search.ts`), so a report
 * link opens the same statement, Back returns to the last one and a reload
 * keeps it. Picking a report, Apply and opening an account's ledger add a
 * history entry; typing a party search replaces it.
 */
export function ReportsPanel({
  search = {},
  onSearchChange = () => {},
  onSearchPush,
  titleBand,
}: {
  search?: AccountingSearch
  /** Replaces the URL's report keys (the party search as it is typed). */
  onSearchChange?: (patch: Partial<AccountingSearch>) => void
  /** Adds a history entry (another report, applied dates); replaces without it. */
  onSearchPush?: (patch: Partial<AccountingSearch>) => void
  /** The Accounting register switch, as the other sections show it. */
  titleBand?: { view?: ReactNode; actions?: ReactNode }
} = {}) {
  const pushSearch = onSearchPush ?? onSearchChange
  const report = searchReport(search)
  const applied = searchScope(search)
  const appliedAsOf = applied.asOf
  const appliedFrom = applied.from
  const appliedTo = applied.to
  const appliedAccountId = applied.ledger
  const partySearch = search.q ?? ""

  // The fields start from the applied scope and start over when it changes
  // (Apply, another report, Back), so they never show a stale draft.
  const appliedKey = [
    report,
    appliedAsOf,
    appliedFrom,
    appliedTo,
    appliedAccountId,
  ].join("|")
  const [draft, setDraft] = useState({ key: appliedKey, ...applied })
  const current =
    draft.key === appliedKey ? draft : { key: appliedKey, ...applied }
  const updateDraft = (patch: Partial<ReportScope>) =>
    setDraft({ ...current, ...patch })
  const draftAsOf = current.asOf
  const draftFrom = current.from
  const draftTo = current.to
  const draftAccountId = current.ledger

  const selectedReport =
    REPORTS.find((option) => option.value === report) ?? REPORTS[0]
  const usesAsOf = reportUsesAsOf(report)
  const usesRange = reportUsesRange(report)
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
  const searched = reportUsesNameSearch(report) && partySearch.trim() !== ""
  const download = {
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
  }

  function applyScope() {
    if (dateRangeInvalid) return
    pushSearch(reportSearchPatch(report, current))
  }

  /** A statement row's account opens its ledger over the same dates. */
  function openGeneralLedger(accountId: string) {
    pushSearch(
      reportSearchPatch("general_ledger", {
        from: appliedFrom,
        to: appliedTo,
        ledger: accountId,
      })
    )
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
          <DatabaseLinesTotals
            rows={[
              {
                label: "Total debit",
                value: <MoneyText value={data.total_debit} />,
                strong: true,
              },
              {
                label: "Total credit",
                value: <MoneyText value={data.total_credit} />,
                strong: true,
              },
            ]}
          />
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
          <div className="flex items-center justify-between border-y-2 py-3 text-lg font-medium">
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
          <div className="flex items-center justify-between border-y-2 py-3 text-lg font-medium">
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
              <CompactEmpty kind="nothing-yet">
                No valued stock by location.
              </CompactEmpty>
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
            <ValuedDevicesTable rows={data.devices} />
          </section>
          <section>
            <SectionTitle level={3} size="sm" className="mb-2">
              Accessories
            </SectionTitle>
            <ValuedAccessoriesTable rows={data.accessories} />
          </section>
          <div className="flex items-center justify-between border-y-2 py-3 text-lg font-medium lg:col-span-2">
            <span>Total stock value</span>
            <MoneyText value={data.total} />
          </div>
        </div>
      )
    }

    if (report === "receivables" || report === "payables") {
      if (!isPartyBalances(data)) return <InvalidReport onRetry={retry} />
      const nameSearch = partySearch.trim().toLocaleLowerCase()
      const rows = data
        .filter((row) =>
          row.display_name.toLocaleLowerCase().includes(nameSearch)
        )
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
              onChange={(event) =>
                onSearchChange({ q: event.target.value || undefined })
              }
            />
          </Field>
          <PartyBalancesTable
            rows={rows}
            searched={Boolean(nameSearch)}
            report={report}
            resetKey={`${report}|${nameSearch}`}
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
      <>
        {data.length >= GENERAL_LEDGER_LINE_LIMIT ? (
          <Alert>
            <AlertTitle>Showing the first 2,000 entries</AlertTitle>
            <AlertDescription>
              Narrow the dates to see the rest.
            </AlertDescription>
          </Alert>
        ) : null}
        <LedgerTable
          rows={data.map((row, index) => ({
            ...row,
            id: `${row.journal_id}-${index}`,
          }))}
          resetKey={appliedAccountId}
        />
      </>
    )
  }

  return (
    <DatabaseStatementPage
      title={ACCOUNTING_PAGE.title}
      icon={ACCOUNTING_PAGE.icon}
      moreLabel={ACCOUNTING_PAGE.moreLabel}
      download={download}
      titleBand={titleBand}
      scopeLabel="Report filters"
      scope={
        <>
          <p id="report-description" className="sr-only">
            {selectedReport.description}
          </p>
          <Field className="w-full sm:w-72">
            <FieldLabel htmlFor="report-kind">Report</FieldLabel>
            <AppSelect
              id="report-kind"
              value={report}
              onChange={(value) => {
                const next = value as ReportKind
                if (next !== report)
                  pushSearch(reportSearchPatch(next, applied))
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
              onChange={(asOf) => updateDraft({ asOf })}
              className="min-w-0 flex-1 sm:w-44 sm:flex-none"
            />
          ) : null}
          {usesRange ? (
            <>
              <DatePickerField
                id="report-from"
                label="From"
                value={draftFrom}
                onChange={(from) => updateDraft({ from })}
                aria-invalid={dateRangeInvalid}
                className="w-[calc(50%-0.375rem)] sm:w-44"
              />
              <DatePickerField
                id="report-to"
                label="To"
                value={draftTo}
                onChange={(to) => updateDraft({ to })}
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
                onChange={(ledger) => updateDraft({ ledger })}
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
        </>
      }
    >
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
    </DatabaseStatementPage>
  )
}
