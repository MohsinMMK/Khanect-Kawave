import { pageSearchPatch } from "@/lib/route-search"
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowTurnBackwardIcon,
  Invoice01Icon,
  Calendar03Icon,
} from "@hugeicons/core-free-icons"

import type { RecordListFacts } from "@/components/record-list-model"
import { RegisterContent } from "@/components/register-content"
import { FilterChoice } from "@/components/filter-fields"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { announceHiddenColumn } from "@/components/records-table-notices"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { TextCell } from "@/components/register-cells"
import { RegisterRecords } from "@/components/register-records"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/components/register-empty"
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
import { useUrlSearchText } from "@/lib/use-url-search-text"
import type {
  DocumentPage,
  DocumentSummary,
  RegisterSort,
  RegisterSortKey,
} from "@/lib/types"
import { salesSummaryQueryKey } from "./invoice-followup-keys"
import { registerBusinessDay, registerCustomerName } from "./invoice-register"
import { formatBusinessDate, shopToday } from "@/lib/qatar"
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
  collectInvoiceRows,
  useInvoicePage,
  type RegisterQuery,
} from "./invoice-register-query"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { exportColumnsFromTable, numberCell } from "@/lib/export-table"
import { splitSort, useTablePageSize } from "@/lib/register-state"
import { newInvoiceLink } from "./invoice-links"
import {
  DEFAULT_INVOICE_SORT,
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
  const [text, setText] = useUrlSearchText(urlQuery, (q) =>
    onSearchChange({ q })
  )
  // Drafts have their own server search; it lives on the page so the shared
  // header's search field serves every view.
  const [draftsText, setDraftsText] = useState("")

  const drafts = view === "drafts"
  const invoices = viewListsInvoices(view)
  // The payment filter narrows the invoice record views; Overview shows all.
  const paymentApplies = invoices && view !== "overview"
  const payment = paymentApplies ? invoicePaymentFilters(search) : []
  const dateApplied = search.date === "today"
  const today = dateApplied ? shopToday() : undefined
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
    onSearchChange({
      view: next === "table" ? undefined : next,
      page: undefined,
    })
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
  const { key: sortKey, direction: sortDirection } = splitSort(query.sort)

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
  const listFacts = useMemo<RecordListFacts<DocumentSummary>>(() => {
    const byId = registerColumns(invoices, openRow)
    return {
      media: byId.number.media,
      title: byId.number,
      details: [byId.customer, byId.date],
      value: byId.total,
      // Whether it is paid says more than Posted; returns have no payment.
      status: invoices ? byId.payment : byId.status,
    }
  }, [invoices, openRow])
  const exportColumns = useMemo(
    () => exportColumnsFromTable(columns),
    [columns]
  )
  const download = useRegisterDownload({
    name: view === "returns" ? "Returns" : "Invoices",
    columns: exportColumns,
    load: (limit) => collectInvoiceRows({ ...query, payment }, limit),
  })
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
      announceHiddenColumn(label, () => toggleColumn(column, true))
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
    page: search.page ?? 1,
    onPageChange: (page) => onSearchChange(pageSearchPatch(page)),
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
                  shortPlaceholder: "Search",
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
                  view === "table" || view === "grouped" || view === "returns"
                    ? invoiceColumnOptions(invoices)
                    : undefined
                }
                layouts={view === "returns"}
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
                      <FilterChoice
                        id="invoice-date-filter"
                        icon={Calendar03Icon}
                        label="Date"
                        anyLabel="All dates"
                        value={dateApplied ? "today" : ""}
                        onChange={(value) =>
                          onSearchChange({
                            date: value === "today" ? "today" : undefined,
                          })
                        }
                        options={DATE_OPTIONS}
                      />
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
            ...(drafts ? [] : [download]),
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
        <RegisterContent
          layout={
            view === "list" ? "list" : view === "returns" ? undefined : "table"
          }
          aria-label={`${view === "returns" ? "Returns" : view === "drafts" ? "Drafts" : "Invoices"}`}
          data-view={view}
        >
          <RegisterViewContent
            view={view}
            viewProps={viewProps}
            columns={columns}
            listFacts={listFacts}
            filtered={Boolean(settledSearch || dateApplied || payment.length)}
            onClearFilters={clearFilters}
            onNewSale={() => openSale()}
            onBrowseInvoices={() => openView("table")}
            onShowPayment={(state) =>
              onSearchChange({
                view: undefined,
                payment: paymentSearchValue(state ? [state] : []),
              })
            }
            draftsSearch={draftsText}
            onDraftsSearchChange={setDraftsText}
          />
        </RegisterContent>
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
  listFacts,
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
  listFacts: RecordListFacts<DocumentSummary>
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
      searched={Boolean(viewProps.query.settledSearch)}
      onClearFilters={onClearFilters}
      onNewSale={onNewSale}
      onBrowseInvoices={onBrowseInvoices}
    />
  )
  switch (view) {
    case "table":
    case "list":
    case "returns":
      // One instance per view: Invoices and Returns keep no rows, page size or
      // query in common.
      return (
        <InvoiceRegisterList
          key={view}
          {...viewProps}
          columns={columns}
          listFacts={listFacts}
          empty={empty}
        />
      )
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

function InvoiceRegisterList({
  columns,
  listFacts,
  empty,
  ...props
}: RegisterViewProps & {
  columns: RecordsTableColumn<DocumentSummary>[]
  listFacts: RecordListFacts<DocumentSummary>
  empty: ReactNode
}) {
  const invoices = props.query.scope === "sale"
  const size = useTablePageSize(
    invoices ? "kawave.invoices.page-size" : "kawave.invoices.returns.page-size"
  )
  const register = useInvoicePage(
    { ...props.query, payment: props.payment },
    { page: props.page, onPageChange: props.onPageChange, size }
  )
  return (
    <RegisterRecords
      register={register}
      columns={columns}
      listFacts={listFacts}
      caption={invoices ? "Invoices" : "Returns"}
      empty={empty}
      selectedId={props.selectedId}
      onOpen={props.onOpen}
      sort={splitSort(props.query.sort)}
      columnMenu={props.columnMenu}
      recovery={`${invoices ? "Invoices" : "Returns"} could not be loaded. Check the connection and try again.`}
    />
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
  searched,
  onClearFilters,
  onNewSale,
  onBrowseInvoices,
}: {
  invoices: boolean
  payment: readonly InvoicePaymentFilter[]
  filtered: boolean
  /** A search is applied, not only the date or payment filters. */
  searched: boolean
  onClearFilters: () => void
  onNewSale: () => void
  onBrowseInvoices: () => void
}) {
  const noun = invoices ? "invoices" : "returns"
  if (filtered) {
    const paymentText = payment
      .map((state) => paymentFilterLabel(state).toLocaleLowerCase())
      .join(" or ")
    return (
      <RegisterEmpty
        icon={Invoice01Icon}
        title={
          payment.length ? `No ${paymentText} invoices` : `No matching ${noun}`
        }
        description={
          payment.length
            ? "No invoice matches this payment status."
            : searched
              ? `Try another ${invoices ? "invoice" : "return"} number or customer.`
              : "Try other dates."
        }
        filtered
        onClearFilters={onClearFilters}
      />
    )
  }
  // New invoice is the header's primary action, so a first-use Invoices
  // offers the secondary counter sale and Returns points back to the
  // invoices.
  return (
    <RegisterEmpty
      icon={Invoice01Icon}
      title={invoices ? "No invoices yet" : "No returns yet"}
      description={
        invoices
          ? "Saved invoices appear here."
          : "Returns start from a saved invoice."
      }
      action={
        invoices ? (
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
      media: () => (
        <IconTile size="xs">
          <HugeiconsIcon
            icon={invoices ? Invoice01Icon : ArrowTurnBackwardIcon}
            aria-hidden="true"
            className="size-4"
          />
        </IconTile>
      ),
      cell: (row) => (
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
      cell: (row) => formatBusinessDate(registerBusinessDay(row)),
    },
    due: {
      id: "due",
      header: "Due",
      sortKey: "due",
      hideable: true,
      cell: (row) => formatBusinessDate(row.due_on),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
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
      numeric: true,
      cell: (row) =>
        row.outstanding_amount === null || reversed(row) ? (
          "—"
        ) : (
          <MoneyText value={row.outstanding_amount} />
        ),
      exportValue: (row) =>
        row.outstanding_amount === null || reversed(row)
          ? ""
          : numberCell(row.outstanding_amount),
    },
    total: {
      id: "total",
      header: "Total",
      // Returns have no amount order on the server; see `sortForScope`.
      sortKey: invoices ? "total" : undefined,
      numeric: true,
      cell: (row) => <MoneyText value={row.total} />,
      exportValue: (row) => numberCell(row.total),
    },
  }
}
