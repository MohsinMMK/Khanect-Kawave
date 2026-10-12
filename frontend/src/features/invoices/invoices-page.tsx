import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { MoreVerticalIcon, Package01Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { DocumentActionsMenu } from "@/components/document-actions-menu"
import {
  DocumentStatusBadge,
  PaymentStatusBadge,
} from "@/components/document-status-badges"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { SearchField } from "@/components/search-field"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Kbd } from "@/components/ui/kbd"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { useNewSale } from "@/features/sell/use-new-sale"
import { fetchDocumentPage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { DocumentPage, DocumentSummary } from "@/lib/types"
import {
  formatBusinessDate,
  registerBusinessDay,
  registerCustomerName,
} from "./invoice-register"
import { newInvoiceLink, viewCustomerLink } from "./invoice-links"
import {
  invoiceRegisterTab,
  type InvoiceRegisterTab,
  type InvoicesSearch,
} from "./invoice-search"
import { InvoiceSummaryCards } from "./invoice-summary-cards"
import { InvoiceDraftsList } from "./invoice-drafts-list"
import { SaleReturnSheet } from "./sale-return-sheet"

const PAGE_SIZE = 50

/**
 * Register tabs in display order. Adding a tab is one entry here, its URL
 * value in `INVOICE_URL_TABS` and a case in `RegisterTabContent`.
 */
const INVOICE_REGISTER_TABS: readonly {
  value: InvoiceRegisterTab
  label: string
}[] = [
  { value: "invoices", label: "Invoices" },
  { value: "drafts", label: "Drafts" },
  { value: "returns", label: "Returns" },
]

const DATE_OPTIONS = [
  { value: "all", label: "All dates" },
  { value: "today", label: "Today" },
]

function qatarToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

/**
 * `/invoices`: posted sales invoices, open invoice drafts and returns.
 * Search, tab, date and the payment filter live in the URL (defaults
 * omitted); rows open the full document or the draft editor. `returnFor`
 * opens the guided return for that invoice.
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
  const { user } = useAuth()
  // A `returnFor` link opens the return only for people who may take returns.
  const canReturn = can(user, "sale_return")
  const tab = invoiceRegisterTab(search)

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

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, date: undefined, payment: undefined })
  }

  const registerTabs = (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        const next = INVOICE_REGISTER_TABS.find((item) => item.value === value)
        if (!next) return
        onSearchChange({
          tab: next.value === "invoices" ? undefined : next.value,
          // The payment filter (summary cards) applies to the Invoices tab only.
          payment: undefined,
        })
      }}
    >
      <TabsList aria-label="Register">
        {INVOICE_REGISTER_TABS.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
  // Search, tabs and date for the posted-document tabs; the Invoices tab adds
  // the summary cards (its payment filter) below. Drafts owns its own search
  // beside the same tabs.
  const toolbar = (
    <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center">
      <SearchField
        className="min-w-0 lg:max-w-md lg:flex-1"
        aria-label="Search invoices or customers"
        placeholder="Find invoice number or customer"
        value={text}
        onValueChange={setText}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-2 lg:ms-auto lg:flex-nowrap">
        {registerTabs}
        <div className="min-w-32 flex-1 sm:flex-none">
          <label htmlFor="invoice-date-filter" className="sr-only">
            Filter by date
          </label>
          <AppSelect
            id="invoice-date-filter"
            placeholder="All dates"
            value={search.date ?? "all"}
            onChange={(value) =>
              onSearchChange({
                date: value === "today" ? "today" : undefined,
              })
            }
            options={DATE_OPTIONS}
          />
        </div>
      </div>
    </div>
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Invoices"
        leading={<SidebarTrigger className="relative z-10 size-11 shrink-0" />}
        trailing={
          <div className="relative z-10 ms-auto flex shrink-0 items-center gap-2">
            <time
              dir="ltr"
              className="me-2 hidden text-sm text-foreground/70 xl:inline"
            >
              {new Intl.DateTimeFormat("en-GB", {
                dateStyle: "full",
                timeZone: "Asia/Qatar",
                // oxlint-disable-next-line react/purity -- Today's date label; a re-render that moves to a new day should show it.
              }).format(new Date())}
            </time>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="More invoice actions"
                    onPointerEnter={warmSale}
                    onFocus={warmSale}
                  />
                }
              >
                <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => openSale()}>
                    New sale
                    <Kbd className="ms-auto">Alt+N</Kbd>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Link
              {...newInvoiceLink()}
              aria-label="New invoice"
              className={buttonVariants({ size: "header-action" })}
            >
              <span className="md:hidden">New</span>
              <span className="hidden md:inline">New invoice</span>
            </Link>
          </div>
        }
      />
      <RegisterTabContent
        tab={tab}
        search={search}
        settledSearch={urlQuery.trim()}
        typing={text.trim() !== urlQuery.trim()}
        onSearchChange={onSearchChange}
        onClearFilters={clearFilters}
        onNewSale={() => openSale()}
        registerTabs={registerTabs}
        toolbar={toolbar}
      />
      <SaleReturnSheet
        originalId={canReturn ? search.returnFor : undefined}
        onClose={() => onSearchChange({ returnFor: undefined })}
      />
    </div>
  )
}

/** Renders the active tab's controls and records; one case per tab. */
function RegisterTabContent({
  registerTabs,
  toolbar,
  ...props
}: RegisterListProps & { registerTabs: ReactNode; toolbar: ReactNode }) {
  switch (props.tab) {
    case "invoices":
      return (
        <>
          {toolbar}
          <RegisterList {...props} scope="sale" />
        </>
      )
    case "drafts":
      return <InvoiceDraftsList tabs={registerTabs} />
    case "returns":
      return (
        <>
          {toolbar}
          <RegisterList {...props} scope="sale_return" />
        </>
      )
  }
}

type RegisterListProps = {
  tab: InvoiceRegisterTab
  search: InvoicesSearch
  /** The debounced search text written to the URL. */
  settledSearch: string
  /** True while typed text has not reached the URL yet. */
  typing: boolean
  onSearchChange: (patch: Partial<InvoicesSearch>) => void
  onClearFilters: () => void
  /** Opens the shared counter-sale workspace (first-run invitation). */
  onNewSale: () => void
}

function RegisterList({
  tab,
  scope,
  search,
  settledSearch,
  typing,
  onSearchChange,
  onClearFilters,
  onNewSale,
}: RegisterListProps & { scope: "sale" | "sale_return" }) {
  const invoices = scope === "sale"
  const today = search.date === "today" ? qatarToday() : undefined
  // Server-side payment filter (sale scope only): pages are exact slices.
  const payment = invoices ? search.payment : undefined
  const pages = useInfiniteQuery({
    queryKey: keys.documentPages(
      JSON.stringify({
        register: "invoices",
        scope,
        settledSearch,
        today,
        payment,
      })
    ),
    initialPageParam: 0,
    getNextPageParam: (lastPage: DocumentPage, all: DocumentPage[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam }) =>
      fetchDocumentPage({
        scope,
        search: settledSearch || undefined,
        date_from: today,
        date_to: today,
        payment_state: payment,
        offset: pageParam,
        limit: PAGE_SIZE,
      }),
  })
  const loaded = useMemo(
    () => pages.data?.pages.flatMap((page) => page.rows) ?? [],
    [pages.data]
  )
  const hasMore = Boolean(pages.hasNextPage)
  const filtered = Boolean(settledSearch || search.date || payment)
  const noun = invoices ? "invoices" : "returns"

  const { user } = useAuth()
  const canReturn = can(user, "sale_return")
  const columns = useMemo(
    () =>
      registerColumns(
        invoices,
        canReturn ? (row) => onSearchChange({ returnFor: row.id }) : null
      ),
    [invoices, canReturn, onSearchChange]
  )

  let content: ReactNode
  if (loaded.length === 0)
    content = (
      <RegisterEmpty
        title={
          payment
            ? `No ${payment} invoices`
            : filtered
              ? `No matching ${noun}`
              : invoices
                ? "No invoices yet"
                : "No returns yet"
        }
        description={
          payment
            ? "No invoice matches this payment state for the current search and date."
            : filtered
              ? "Try another invoice number, customer or date."
              : invoices
                ? "Build a full invoice with New invoice, or ring up a quick sale. Saved invoices and sales appear here."
                : "Returns start from a saved invoice: open it and choose Start return in its Actions menu."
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
            <Button
              type="button"
              variant="outline"
              onClick={() => onSearchChange({ tab: undefined })}
            >
              Browse invoices
            </Button>
          )
        }
      />
    )
  else
    content = (
      <RecordsTable
        rows={loaded}
        columns={columns}
        caption={invoices ? "Invoices" : "Returns"}
        emptyTitle={`No ${noun}`}
        emptyDescription=""
      />
    )

  return (
    <section
      aria-label={invoices ? "Invoice list" : "Return list"}
      className="flex min-w-0 flex-col gap-4"
      data-tab={tab}
    >
      {invoices ? (
        <InvoiceSummaryCards
          range={{ date_from: today, date_to: today }}
          value={payment}
          onChange={(next) => onSearchChange({ payment: next })}
          searchApplied={Boolean(settledSearch)}
        />
      ) : null}
      <QueryGate
        isPending={pages.isPending || typing}
        error={pages.isFetchNextPageError ? null : pages.error}
        onRetry={() => void pages.refetch()}
      >
        {content}
        {loaded.length > 0 ? (
          <p className="text-xs text-foreground/70" aria-live="polite">
            {loaded.length} {payment ? `${payment} ` : ""}
            {loaded.length === 1 ? noun.slice(0, -1) : noun} loaded
          </p>
        ) : null}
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
    </section>
  )
}

function RegisterEmpty({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <Empty className="min-h-64">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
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

function startReturnReason(row: DocumentSummary): string | undefined {
  if (row.reversed || row.status === "reversed")
    return "Cancelled invoices cannot be returned"
  if (row.status !== "posted")
    return "Drafts can't be returned. Save the invoice first."
  return undefined
}

function rowActions(
  row: DocumentSummary,
  invoices: boolean,
  /** Null when the person may not take returns; the action is then hidden. */
  onStartReturn: ((row: DocumentSummary) => void) | null
): DocumentActionGroup[] {
  const noun = invoices ? "invoice" : "return"
  const returnReason = startReturnReason(row)
  return [
    {
      id: "record",
      actions: [
        {
          id: "view",
          label: `View or print ${noun}`,
          link: (
            <Link to="/documents/$documentId" params={{ documentId: row.id }} />
          ),
        },
        ...(invoices
          ? onStartReturn
            ? [
                {
                  id: "start-return",
                  label: "Start return",
                  disabledReason: returnReason,
                  onSelect: () => onStartReturn(row),
                },
              ]
            : []
          : row.originating_document_id
            ? [
                {
                  id: "view-original",
                  label: "View original invoice",
                  link: (
                    <Link
                      to="/documents/$documentId"
                      params={{ documentId: row.originating_document_id }}
                    />
                  ),
                },
              ]
            : []),
        {
          id: "view-customer",
          label: "View customer",
          link: row.party_id ? (
            <Link {...viewCustomerLink(row.party_id)} />
          ) : undefined,
          disabledReason: row.party_id
            ? undefined
            : "Walk-in sale has no customer profile",
        },
      ],
    },
  ]
}

function registerColumns(
  invoices: boolean,
  onStartReturn: ((row: DocumentSummary) => void) | null
): RecordsTableColumn<DocumentSummary>[] {
  const reversed = (row: DocumentSummary) =>
    row.reversed || row.status === "reversed"
  const columns: (RecordsTableColumn<DocumentSummary> | null)[] = [
    {
      id: "number",
      header: invoices ? "Invoice" : "Return",
      wrap: true,
      cell: (row) => (
        <span className="flex min-w-0 flex-col gap-1">
          <Link
            to="/documents/$documentId"
            params={{ documentId: row.id }}
            className="font-medium whitespace-nowrap underline-offset-4 hover:underline"
          >
            <bdi>{row.doc_number}</bdi>
          </Link>
          {/* Customer, date and status columns show from 1280px; fold them in below. */}
          <span className="text-xs break-words text-muted-foreground xl:hidden">
            <bdi dir="auto">{registerCustomerName(row)}</bdi> ·{" "}
            {formatBusinessDate(registerBusinessDay(row))}
          </span>
          {reversed(row) ? (
            <span className="text-xs text-muted-foreground xl:hidden">
              Cancelled
            </span>
          ) : invoices && row.has_returns ? (
            <span className="text-xs text-muted-foreground xl:hidden">
              Has returns
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "customer",
      header: "Customer",
      hideOnMobile: true,
      hideBelowWide: true,
      wrap: true,
      cell: (row) => <span dir="auto">{registerCustomerName(row)}</span>,
    },
    {
      id: "date",
      header: "Date",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) => formatBusinessDate(registerBusinessDay(row)),
    },
    invoices
      ? {
          id: "due",
          header: "Due",
          hideOnMobile: true,
          hideBelowWide: true,
          cell: (row) => formatBusinessDate(row.due_on),
        }
      : null,
    {
      id: "status",
      header: "Status",
      kind: "status",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <DocumentStatusBadge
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
    invoices
      ? {
          id: "payment",
          header: "Payment",
          kind: "status",
          cell: (row) => (
            <span className="flex flex-col items-start gap-1">
              <PaymentStatusBadge state={row.payment_state} />
              {/* The Due column shows from 1280px; fold it in below. */}
              {row.due_on && row.payment_state !== "paid" ? (
                <span className="hidden text-xs whitespace-nowrap text-muted-foreground md:inline xl:hidden">
                  Due {formatBusinessDate(row.due_on)}
                </span>
              ) : null}
            </span>
          ),
        }
      : null,
    invoices
      ? {
          id: "outstanding",
          header: "Still owed",
          hideOnMobile: true,
          numeric: true,
          cell: (row) =>
            row.outstanding_amount === null || reversed(row) ? (
              "—"
            ) : (
              <MoneyText value={row.outstanding_amount} />
            ),
        }
      : null,
    {
      id: "total",
      header: "Total",
      numeric: true,
      cell: (row) => <MoneyText value={row.total} />,
    },
    {
      id: "actions",
      header: "Actions",
      kind: "actions",
      hideOnMobile: true,
      cell: (row) => (
        <DocumentActionsMenu
          trigger="row"
          label={`Actions for ${row.doc_number}`}
          groups={rowActions(row, invoices, onStartReturn)}
        />
      ),
    },
  ]
  return columns.filter(
    (column): column is RecordsTableColumn<DocumentSummary> => column !== null
  )
}
