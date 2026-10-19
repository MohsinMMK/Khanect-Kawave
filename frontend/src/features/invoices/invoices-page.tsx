import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowTurnBackwardIcon,
  Invoice01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { TextCell } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useDocumentSettingsActionGroup } from "@/features/sales-documents/document-settings-action"
import {
  DocumentStatusDot,
  PaymentStatusDot,
} from "@/features/sales-documents/document-status-dots"
import { useRegisterRow } from "@/features/sales-documents/use-register-row"
import { useNewSale } from "@/features/sell/use-new-sale"
import { fetchSalesSummary } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  DocumentPage,
  DocumentSummary,
  RegisterSort,
  RegisterSortKey,
} from "@/lib/types"
import { salesSummaryQueryKey } from "./invoice-followup-keys"
import {
  formatBusinessDate,
  registerBusinessDay,
  registerCustomerName,
} from "./invoice-register"
import { PaymentStatusFilter } from "./invoice-register-controls"
import {
  InvoiceBoardView,
  InvoiceCardsView,
  InvoiceGroupedView,
  InvoiceShortList,
  PaymentSplit,
  type RegisterViewProps,
} from "./invoice-register-views"
import {
  REGISTER_PAGE_SIZE,
  useRegisterPages,
  type RegisterQuery,
} from "./invoice-register-query"
import { newInvoiceLink } from "./invoice-links"
import {
  DEFAULT_INVOICE_SORT,
  invoiceTableSort,
  invoicePaymentFilters,
  invoiceSort,
  invoiceView,
  paymentSearchValue,
  viewListsInvoices,
  type InvoicePaymentFilter,
  type InvoiceView,
  type InvoicesSearch,
} from "./invoice-search"
import { INVOICE_LAYOUT_STORAGE_KEY } from "./invoice-panel-model"
import { InvoiceSidePanel } from "./invoice-side-panel"
import { InvoiceSummaryCards } from "./invoice-summary-cards"
import { qatarToday } from "./invoice-terms"
import {
  DEFAULT_INVOICE_TABS,
  INVOICE_COLUMN_IDS,
  INVOICE_COLUMN_ORDER_STORAGE_KEY,
  INVOICE_COLUMNS_STORAGE_KEY,
  INVOICE_ONLY_COLUMNS,
  INVOICE_TABS_STORAGE_KEY,
  INVOICE_VIEWS,
  OPTIONAL_INVOICE_COLUMN_IDS,
  OPTIONAL_INVOICE_COLUMNS,
  invoiceColumnOptions,
  invoiceSortOptions,
  paymentFilterLabel,
  type InvoiceColumn,
  type OptionalInvoiceColumn,
} from "./invoice-views"
import { InvoiceDraftsList } from "./invoice-drafts-list"
import { SaleReturnSheet } from "./sale-return-sheet"

/** "All dates" is the select's clear choice, so only Today is an option. */
const DATE_OPTIONS = [{ value: "today", label: "Today" }]

/** The rows of one cached invoice register page. */
function invoiceRowsOf(page: DocumentPage): readonly DocumentSummary[] {
  return page.rows
}

/** Due date and amount order exist for invoices only. */
function sortForScope(sort: RegisterSort, invoices: boolean): RegisterSort {
  if (invoices) return sort
  return sort.startsWith("due_") || sort.startsWith("total_")
    ? DEFAULT_INVOICE_SORT
    : sort
}

/**
 * `/invoices`: posted sales invoices, open invoice drafts and returns, in
 * views the viewer picks (List, Board, Cards, Overview, Grouped, Drafts,
 * Returns). View, search, date, payment filter, sort and the invoice shown
 * in the side panel live in the URL (defaults omitted). `returnFor` opens
 * the guided return for that invoice.
 */
export function InvoicesPage({
  search,
  onSearchChange,
}: {
  search: InvoicesSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<InvoicesSearch>) => void
}) {
  const { openSale, warmSale } = useNewSale()
  const settingsGroup = useDocumentSettingsActionGroup()
  const { user } = useAuth()
  // A `returnFor` link opens the return only for people who may take returns.
  const canReturn = can(user, "sale_return")
  const view = invoiceView(search)
  const tabs = useRegisterTabs(
    INVOICE_TABS_STORAGE_KEY,
    INVOICE_VIEWS,
    DEFAULT_INVOICE_TABS
  )
  const { hidden: hiddenColumns, toggle: toggleColumn } =
    useStoredHiddenColumns(
      INVOICE_COLUMNS_STORAGE_KEY,
      OPTIONAL_INVOICE_COLUMN_IDS
    )
  const { order: columnOrder, move: moveColumn } = useStoredColumnOrder(
    INVOICE_COLUMN_ORDER_STORAGE_KEY,
    INVOICE_COLUMN_IDS
  )

  const urlQuery = search.q ?? ""
  const [text, setText] = useState(urlQuery)
  const latest = useRef({ onSearchChange, urlQuery })
  useEffect(() => {
    latest.current = { onSearchChange, urlQuery }
  })
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = text.trim()
      if (next !== latest.current.urlQuery.trim())
        latest.current.onSearchChange({ q: next || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text])
  // Adopt a query changed from outside the page, such as a plain /invoices link.
  const [previousUrlQuery, setPreviousUrlQuery] = useState(urlQuery)
  if (previousUrlQuery !== urlQuery) {
    setPreviousUrlQuery(urlQuery)
    if (urlQuery.trim() !== text.trim()) setText(urlQuery)
  }
  // Drafts have their own server search; it lives on the page so the shared
  // header's search field serves every view.
  const [draftsText, setDraftsText] = useState("")

  const drafts = view === "drafts"
  const invoices = viewListsInvoices(view)
  // The payment filter narrows the invoice record views; Overview shows all.
  const paymentApplies = invoices && view !== "overview"
  const payment = paymentApplies ? invoicePaymentFilters(search) : []
  const dateApplied = search.date === "today"
  const today = dateApplied ? qatarToday() : undefined
  const range = useMemo(() => ({ date_from: today, date_to: today }), [today])
  const [filtersOpen, setFiltersOpen] = useState(false)
  // The summary feeds the Board, Grouped and Overview counts and the
  // payment counts inside Filters; List loads it only once Filters opens.
  const summary = useQuery({
    queryKey: salesSummaryQueryKey(range),
    queryFn: () => fetchSalesSummary(range),
    enabled:
      invoices &&
      (view === "board" ||
        view === "grouped" ||
        view === "overview" ||
        filtersOpen),
  })
  const settledSearch = urlQuery.trim()

  // The register row a view handed over, so the panel shows it at once. The
  // panel reads the row's latest copy from the cached register pages, so a
  // save that refreshes the register shows at once; the handed-over copy
  // stands in only while no cached page holds the row.
  const [openedRow, setOpenedRow] = useState<DocumentSummary>()
  const registerRow = useRegisterRow<DocumentPage, DocumentSummary>(
    businessQueryKey(["documents", "pages"] as const),
    search.invoice,
    invoiceRowsOf
  )
  const panelRow =
    registerRow ??
    (openedRow && openedRow.id === search.invoice ? openedRow : undefined)
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(INVOICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const fullPage = sheetLayout.fullPage
  const openRow = useCallback(
    (row: DocumentSummary) => {
      // The Full page choice opens the record's own page, not the sheet.
      if (fullPage) {
        void navigate({
          to: "/documents/$documentId",
          params: { documentId: row.id },
        })
        return
      }
      setOpenedRow(row)
      onSearchChange({ invoice: row.id })
    },
    [fullPage, navigate, onSearchChange]
  )
  const startReturn = useMemo(
    () =>
      canReturn
        ? (documentId: string) =>
            onSearchChange({ returnFor: documentId, invoice: undefined })
        : null,
    [canReturn, onSearchChange]
  )

  function openView(next: InvoiceView) {
    onSearchChange({ view: next === "list" ? undefined : next })
  }

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, date: undefined, payment: undefined })
  }

  function setPayment(next: InvoicePaymentFilter[]) {
    onSearchChange({ payment: paymentSearchValue(next) })
  }

  const scope: RegisterQuery["scope"] =
    view === "returns" ? "sale_return" : "sale"
  const query: RegisterViewProps["query"] = {
    scope,
    settledSearch,
    today,
    sort: sortForScope(invoiceSort(search), scope === "sale"),
  }
  function setSort(next: RegisterSort) {
    onSearchChange({ sort: next === DEFAULT_INVOICE_SORT ? undefined : next })
  }
  const [sortKey, sortDirection] = query.sort.split("_") as [
    RegisterSortKey,
    "asc" | "desc",
  ]

  // The List, Grouped and Returns tables show the viewer's columns in the
  // viewer's order; returns have no due date, payment or amount owed.
  const shownIds = useMemo(
    () =>
      columnOrder.filter(
        (id) =>
          !hiddenColumns.includes(id as OptionalInvoiceColumn) &&
          (invoices || !INVOICE_ONLY_COLUMNS.includes(id))
      ),
    [columnOrder, hiddenColumns, invoices]
  )
  const columns = useMemo(() => {
    const byId = registerColumns(invoices, openRow)
    return shownIds.map((id) => byId[id])
  }, [invoices, openRow, shownIds])
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(
        next ? `${key as RegisterSortKey}_${next}` : DEFAULT_INVOICE_SORT
      ),
    onMove: (id, offset) => moveColumn(id as InvoiceColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalInvoiceColumn
      toggleColumn(column, false)
      const label =
        OPTIONAL_INVOICE_COLUMNS.find((item) => item.id === column)?.label ??
        "Column"
      toast(`${label} hidden.`, {
        description: "Show it again from Display.",
        action: {
          label: "Show again",
          onClick: () => toggleColumn(column, true),
        },
      })
    },
  }

  const viewProps: RegisterViewProps = {
    query,
    payment,
    summary: summary.data,
    selectedId: search.invoice,
    onOpen: openRow,
    onSortChange: setSort,
    columnMenu,
  }

  const chips = [
    ...(dateApplied && !drafts
      ? [
          {
            key: "date",
            kind: "Date",
            label: "Today",
            clearLabel: "Clear date filter",
            onClear: () => onSearchChange({ date: undefined }),
          },
        ]
      : []),
    ...payment.map((state) => ({
      key: `payment-${state}`,
      kind: "Payment",
      label: paymentFilterLabel(state),
      clearLabel: `Clear ${paymentFilterLabel(state).toLocaleLowerCase()} filter`,
      onClear: () => setPayment(payment.filter((item) => item !== state)),
    })),
  ]

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={view}
        onValueChange={(value) => openView(value as InvoiceView)}
      >
        <WorkspaceToolbar
          title="Invoices"
          titleIcon={Invoice01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Invoice views"
              views={INVOICE_VIEWS}
              tabs={tabs.tabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={
            drafts
              ? {
                  id: "invoice-drafts-search",
                  label: "Search drafts",
                  placeholder: "Find customer, customer reference or staff",
                  value: draftsText,
                  onValueChange: setDraftsText,
                }
              : {
                  id: "invoice-search",
                  label:
                    view === "returns"
                      ? "Search returns or customers"
                      : "Search invoices or customers",
                  placeholder:
                    view === "returns"
                      ? "Find return number or customer"
                      : "Find invoice number or customer",
                  shortPlaceholder: "Search",
                  value: text,
                  onValueChange: setText,
                }
          }
          actions={
            drafts || view === "overview" ? undefined : (
              <RegisterDisplayMenu<RegisterSortKey, OptionalInvoiceColumn>
                sortKey={sortKey}
                direction={sortDirection}
                options={invoiceSortOptions(invoices)}
                onSortChange={(key, next) => setSort(`${key}_${next}`)}
                columns={
                  view === "list" || view === "grouped" || view === "returns"
                    ? invoiceColumnOptions(invoices)
                    : undefined
                }
                hiddenColumns={hiddenColumns}
                onToggleColumn={toggleColumn}
              />
            )
          }
          filters={
            drafts
              ? undefined
              : {
                  appliedCount: (dateApplied ? 1 : 0) + payment.length,
                  open: filtersOpen,
                  onOpenChange: setFiltersOpen,
                  onClear: () =>
                    onSearchChange({ date: undefined, payment: undefined }),
                  children: (
                    <FieldGroup>
                      <Field>
                        <FieldLabel htmlFor="invoice-date-filter">
                          Date
                        </FieldLabel>
                        <AppSelect
                          id="invoice-date-filter"
                          placeholder="All dates"
                          clearLabel="All dates"
                          value={dateApplied ? "today" : ""}
                          onChange={(value) =>
                            onSearchChange({
                              date: value === "today" ? "today" : undefined,
                            })
                          }
                          options={DATE_OPTIONS}
                        />
                      </Field>
                      {paymentApplies ? (
                        <PaymentStatusFilter
                          value={payment}
                          onChange={setPayment}
                          summary={summary.data}
                        />
                      ) : null}
                    </FieldGroup>
                  ),
                }
          }
          chips={chips}
          moreLabel="More invoice actions"
          onMorePrefetch={warmSale}
          moreActions={[
            {
              label: "New sale",
              shortcut: "Alt+N",
              onSelect: () => openSale(),
            },
            ...(settingsGroup?.actions.flatMap((action) =>
              action.link ? [{ label: action.label, render: action.link }] : []
            ) ?? []),
          ]}
          primaryAction={{
            label: "New invoice",
            shortLabel: "New",
            render: <Link {...newInvoiceLink()} />,
          }}
        />
        <section
          aria-label={`${view === "returns" ? "Returns" : view === "drafts" ? "Drafts" : "Invoices"}`}
          // Every view keeps 16px clear of the view row's rule, so boards,
          // cards, group headings and loading shapes never touch it.
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view={view}
        >
          <RegisterViewContent
            view={view}
            viewProps={viewProps}
            columns={columns}
            filtered={Boolean(settledSearch || dateApplied || payment.length)}
            onClearFilters={clearFilters}
            onNewSale={() => openSale()}
            onBrowseInvoices={() => openView("list")}
            onShowPayment={(state) =>
              onSearchChange({
                view: undefined,
                payment: paymentSearchValue(state ? [state] : []),
              })
            }
            draftsSearch={draftsText}
            onDraftsSearchChange={setDraftsText}
          />
        </section>
      </Tabs>
      <InvoiceSidePanel
        documentId={search.invoice}
        row={panelRow}
        sheetLayout={sheetLayout}
        onStartReturn={startReturn}
        onClose={() => onSearchChange({ invoice: undefined })}
      />
      <SaleReturnSheet
        originalId={canReturn ? search.returnFor : undefined}
        onClose={() => onSearchChange({ returnFor: undefined })}
      />
    </div>
  )
}

/** Renders the active view; one case per view. */
function RegisterViewContent({
  view,
  viewProps,
  columns,
  filtered,
  onClearFilters,
  onNewSale,
  onBrowseInvoices,
  onShowPayment,
  draftsSearch,
  onDraftsSearchChange,
}: {
  view: InvoiceView
  viewProps: RegisterViewProps
  columns: RecordsTableColumn<DocumentSummary>[]
  filtered: boolean
  onClearFilters: () => void
  onNewSale: () => void
  onBrowseInvoices: () => void
  onShowPayment: (state: InvoicePaymentFilter | undefined) => void
  draftsSearch: string
  onDraftsSearchChange: (value: string) => void
}) {
  const invoices = view !== "returns"
  const empty = (
    <RegisterEmptyState
      invoices={invoices}
      payment={viewProps.payment}
      filtered={filtered}
      onClearFilters={onClearFilters}
      onNewSale={onNewSale}
      onBrowseInvoices={onBrowseInvoices}
    />
  )
  switch (view) {
    case "list":
    case "returns":
      return <RegisterList {...viewProps} columns={columns} empty={empty} />
    case "grouped":
      return <InvoiceGroupedView {...viewProps} columns={columns} />
    case "board":
      return <InvoiceBoardView {...viewProps} />
    case "cards":
      return <InvoiceCardsView {...viewProps} empty={empty} />
    case "overview":
      return <InvoiceOverview {...viewProps} onShowPayment={onShowPayment} />
    case "drafts":
      return (
        <InvoiceDraftsList
          search={draftsSearch}
          onSearchChange={onDraftsSearchChange}
        />
      )
  }
}

function RegisterList({
  columns,
  empty,
  ...props
}: RegisterViewProps & {
  columns: RecordsTableColumn<DocumentSummary>[]
  empty: ReactNode
}) {
  const invoices = props.query.scope === "sale"
  const { pages, rows, hasMore } = useRegisterPages({
    ...props.query,
    payment: props.payment,
    limit: REGISTER_PAGE_SIZE,
  })
  const noun = invoices ? "invoices" : "returns"
  const one = invoices ? "invoice" : "return"
  // The register pages have no server count, so the footer counts the
  // loaded rows and says "shown" while more pages wait.
  const count = `${rows.length.toLocaleString("en")} ${rows.length === 1 ? one : noun}`
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
      recovery={`${invoices ? "Invoices" : "Returns"} could not be loaded. Check the connection and try again.`}
    >
      {rows.length === 0 ? (
        empty
      ) : (
        <RecordsTable
          density="register"
          dividers={false}
          rows={rows}
          columns={columns}
          caption={invoices ? "Invoices" : "Returns"}
          emptyTitle={`No ${noun}`}
          emptyDescription=""
          onRowClick={props.onOpen}
          selectedRowId={props.selectedId}
          sort={invoiceTableSort(props.query.sort)}
          columnMenu={props.columnMenu}
          columnFit
          pinFirstColumn
          footer={hasMore ? `${count} shown` : `Total: ${count}`}
        />
      )}
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pages.isFetchingNextPage}
        onLoad={() => void pages.fetchNextPage()}
        label={`Load more ${noun}`}
        pendingLabel={`Loading ${noun}…`}
      />
      {pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More {noun} could not be loaded. Use Load more {noun} to retry.
        </p>
      ) : null}
    </QueryGate>
  )
}

/**
 * Overview: server totals (each opens the List filtered to it), the split
 * by payment status, what is due next and the newest invoices.
 */
function InvoiceOverview({
  query,
  summary,
  selectedId,
  onOpen,
  onShowPayment,
}: RegisterViewProps & {
  onShowPayment: (state: InvoicePaymentFilter | undefined) => void
}) {
  const { sort: _sort, ...unsorted } = query
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <InvoiceSummaryCards
        range={{ date_from: query.today, date_to: query.today }}
        value={undefined}
        onChange={onShowPayment}
        searchApplied={Boolean(query.settledSearch)}
      />
      {summary ? <PaymentSplit summary={summary} /> : null}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <InvoiceShortList
          title="Due next"
          query={unsorted}
          payment={["overdue", "open"]}
          sort="due_asc"
          empty="Nothing is waiting for payment."
          selectedId={selectedId}
          onOpen={onOpen}
        />
        <InvoiceShortList
          title="Latest"
          query={unsorted}
          payment={[]}
          sort="date_desc"
          empty="No invoices yet."
          selectedId={selectedId}
          onOpen={onOpen}
        />
      </div>
    </div>
  )
}

function RegisterEmptyState({
  invoices,
  payment,
  filtered,
  onClearFilters,
  onNewSale,
  onBrowseInvoices,
}: {
  invoices: boolean
  payment: readonly InvoicePaymentFilter[]
  filtered: boolean
  onClearFilters: () => void
  onNewSale: () => void
  onBrowseInvoices: () => void
}) {
  const noun = invoices ? "invoices" : "returns"
  const paymentText = payment
    .map((state) => paymentFilterLabel(state).toLocaleLowerCase())
    .join(" or ")
  return (
    <RegisterEmpty
      kind={filtered || payment.length ? "no-results" : "nothing-yet"}
      title={
        payment.length
          ? `No ${paymentText} invoices`
          : filtered
            ? `No matching ${noun}`
            : invoices
              ? "No invoices yet"
              : "No returns yet"
      }
      description={
        payment.length
          ? "No invoice matches this payment status."
          : filtered
            ? "Try another invoice number, customer or date."
            : invoices
              ? "Saved invoices appear here."
              : "Returns start from a saved invoice."
      }
      action={
        filtered ? (
          <Button type="button" variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        ) : invoices ? (
          // New invoice is the header's primary action, so the empty
          // state offers the secondary counter sale instead of repeating it.
          <Button type="button" variant="outline" onClick={onNewSale}>
            New sale
          </Button>
        ) : (
          <Button type="button" variant="outline" onClick={onBrowseInvoices}>
            Browse invoices
          </Button>
        )
      }
    />
  )
}

function RegisterEmpty({
  kind,
  title,
  description,
  action,
}: {
  /** `no-results` while a search or filter narrows the register. */
  kind: "nothing-yet" | "no-results"
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <Empty className="min-h-64" kind={kind}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {title}
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
function registerColumns(
  invoices: boolean,
  /** Shows the row in the side panel. */
  onOpen: (row: DocumentSummary) => void
): Record<InvoiceColumn, RecordsTableColumn<DocumentSummary>> {
  const reversed = (row: DocumentSummary) =>
    row.reversed || row.status === "reversed"
  // One line per record at every width (owner direction, 18 Oct 2026):
  // narrower screens drop columns instead of folding them under the
  // number, the table scrolls sideways when it still does not fit, and
  // the side panel holds the rest.
  return {
    number: {
      id: "number",
      header: invoices ? "Invoice" : "Return",
      sortKey: "number",
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <IconTile size="sm" className="size-6">
            <HugeiconsIcon
              icon={invoices ? Invoice01Icon : ArrowTurnBackwardIcon}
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
    customer: {
      id: "customer",
      header: "Customer",
      sortKey: "customer",
      hideable: true,
      cell: (row) => <TextCell value={registerCustomerName(row)} />,
    },
    date: {
      id: "date",
      header: "Date",
      sortKey: "date",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatBusinessDate(registerBusinessDay(row)),
    },
    due: {
      id: "due",
      header: "Due",
      sortKey: "due",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatBusinessDate(row.due_on),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <span className="flex items-center gap-2">
          <DocumentStatusDot
            state={
              reversed(row)
                ? "reversed"
                : row.status === "draft"
                  ? "draft"
                  : "posted"
            }
          />
          {invoices && row.has_returns ? (
            <span className="text-xs text-muted-foreground">Has returns</span>
          ) : null}
        </span>
      ),
    },
    payment: {
      id: "payment",
      header: "Payment",
      kind: "status",
      hideable: true,
      // A cancelled invoice says so here, so phones without the Status
      // column still see it.
      cell: (row) =>
        reversed(row) ? (
          <DocumentStatusDot state="reversed" />
        ) : (
          <PaymentStatusDot state={row.payment_state} />
        ),
    },
    outstanding: {
      id: "outstanding",
      header: "Still owed",
      hideable: true,
      hideOnMobile: true,
      numeric: true,
      cell: (row) =>
        row.outstanding_amount === null || reversed(row) ? (
          "—"
        ) : (
          <MoneyText value={row.outstanding_amount} />
        ),
    },
    total: {
      id: "total",
      header: "Total",
      // Returns have no amount order on the server; see `sortForScope`.
      sortKey: invoices ? "total" : undefined,
      numeric: true,
      cell: (row) => <MoneyText value={row.total} />,
    },
  }
}
