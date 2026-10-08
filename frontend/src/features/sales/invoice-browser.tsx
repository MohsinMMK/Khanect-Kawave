import { useNewSale } from "@/features/sell/use-new-sale"
import { LoadMoreRecords } from "@/components/load-more-records"
import { SearchField } from "@/components/search-field"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight02Icon,
  Package01Icon,
  PrinterIcon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { StatusBadge } from "@/components/staff-status"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchDocument } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { invoiceTotals } from "./invoice-totals"
import {
  invoiceCustomerName,
  invoiceIdentityNote,
} from "@/features/documents/invoice-labels"
import { invoiceDisplayLines } from "@/features/documents/invoice-lines"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentListRow, DocumentView, Party } from "@/lib/types"

function formatPostedOn(date: string | null) {
  if (!date || !Number.isFinite(Date.parse(date))) return "Date unavailable"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Qatar",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(date))
}

function qatarDay(date: string) {
  if (!Number.isFinite(Date.parse(date))) return ""

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(date))
}

function customerName(document: DocumentListRow, parties: Party[]) {
  if (document.party_name) return document.party_name
  return document.party_id
    ? (parties.find((party) => party.id === document.party_id)?.display_name ??
        "Customer unavailable")
    : "Walk-in customer"
}

function listItemCount(document: DocumentListRow) {
  if (typeof document.item_count === "number") return document.item_count
  return (
    document.lines?.filter((line) => line.line_kind !== "account").length ?? 0
  )
}

function listTotal(document: DocumentListRow) {
  if (document.total) return document.total
  if (document.lines) return invoiceTotals(document as DocumentView).total
  return "0.00"
}

function InvoiceReceipt({
  document,
  customer,
  onReturn,
  compact = false,
}: {
  compact?: boolean
  document: DocumentView
  customer: string
  onReturn: (id: string) => void
}) {
  const totals = invoiceTotals(document)
  const isSale = document.doc_type === "sale"
  const items = invoiceDisplayLines(document)
  return (
    <section
      aria-label={`Receipt ${document.doc_number}`}
      className={
        compact
          ? "sales-receipt min-w-0 bg-background"
          : "sales-receipt min-w-0 rounded-xl border bg-background p-5 sm:p-6"
      }
    >
      <header className="border-b pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2
            className={
              compact
                ? "sr-only"
                : "min-w-0 font-heading text-xl font-semibold break-words"
            }
          >
            {isSale ? "Invoice" : "Return"} {document.doc_number}
          </h2>
          <div className="flex items-center gap-2">
            <StatusBadge value={document.status} />
            {!compact ? (
              <div className="no-print">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Print receipt"
                  onClick={() => window.print()}
                >
                  <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        <p className="mt-3 text-sm break-words text-foreground/80">
          {invoiceCustomerName(document, customer)}
        </p>
        <p dir="auto" className="mt-1 text-sm text-foreground/70">
          {formatPostedOn(document.posted_at)}
        </p>
      </header>
      <p className="mt-2 text-xs text-muted-foreground">
        {invoiceIdentityNote(document)}
      </p>
      <div className="flex justify-between gap-4 border-b py-3 text-xs text-foreground/70">
        <span>Item</span>
        <span>Qty · Total</span>
      </div>
      <ul aria-label="Receipt items" className="divide-y border-b">
        {items.map((line) => {
          const identity = line.identity
            ? lineIdentityLines(line)
            : ["Identity not recorded at posting"]
          return (
            <li
              key={line.line_no}
              className="flex min-w-0 flex-wrap items-start gap-3 py-4"
            >
              <HugeiconsIcon
                icon={
                  line.line_kind === "device" ? SmartPhone01Icon : Package01Icon
                }
                className="mt-1 size-6 shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 basis-28">
                <p className="text-sm font-medium break-words">
                  {identity[0] ?? staffLabel(line.line_kind)}
                </p>
                {identity.slice(1).map((text, index) => (
                  <p
                    key={`${index}-${text}`}
                    className="mt-1 text-xs break-all text-foreground/70"
                  >
                    {text}
                  </p>
                ))}
              </div>
              <span
                className="text-sm tabular-nums"
                aria-label={`Quantity ${lineQuantityLabel(line)}`}
              >
                <bdi dir="ltr">{lineQuantityLabel(line)}</bdi>
              </span>
              <span className="ms-auto text-sm">
                <MoneyText value={line.line_amount} />
              </span>
            </li>
          )
        })}
      </ul>
      <dl className="flex flex-col gap-3 border-b py-5 text-sm">
        <div className="flex justify-between gap-3">
          <dt>Subtotal</dt>
          <dd>
            <MoneyText value={totals.subtotal} />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Discount</dt>
          <dd>
            <MoneyText value={totals.discount} />
          </dd>
        </div>
        <div className="flex flex-wrap justify-between gap-3 font-heading text-xl font-semibold">
          <dt>Total</dt>
          <dd>
            <MoneyText value={totals.total} />
          </dd>
        </div>
      </dl>
      <div className="flex flex-col gap-5 py-8 text-sm">
        <div>
          <h3 className="mb-2 text-foreground/70">
            {isSale ? "Recorded payment" : "Recorded refund"}
          </h3>
          {document.settlements.length ? (
            document.settlements.map((payment) => (
              <p key={payment.id} className="flex justify-between gap-3">
                <span>
                  {payment.method === "card_terminal"
                    ? "Card terminal"
                    : payment.method === "bank_transfer"
                      ? "Bank transfer"
                      : staffLabel(payment.method)}
                </span>
                <MoneyText value={payment.amount} />
              </p>
            ))
          ) : (
            <p>No settlements recorded.</p>
          )}
        </div>
        {(document.original_on_account ?? "0.00") !== "0.00" ? (
          <p className="flex flex-wrap justify-between gap-2">
            <span>On account at posting</span>
            <MoneyText
              value={(document.original_on_account ?? "0.00").replace(/^-/, "")}
            />
            <span className="w-full text-xs text-foreground/70">
              Original credit; not the current balance.
            </span>
          </p>
        ) : null}
        <p className="text-foreground/70">
          Tax {staffLabel(document.tax_status).toLowerCase()}.{" "}
          {document.tax_applied ? "Not a tax invoice." : "No tax applied."}
        </p>
      </div>
      {!compact ? (
        <footer className="no-print flex flex-col gap-4">
          {isSale && document.status === "posted" ? (
            <Button
              size="lg"
              className="w-full"
              onClick={() => onReturn(document.id)}
            >
              Start return{" "}
              <HugeiconsIcon
                icon={ArrowRight02Icon}
                aria-hidden="true"
                className="rtl:rotate-180"
              />
            </Button>
          ) : null}
          <Link
            to="/documents/$documentId"
            params={{ documentId: document.id }}
            className="text-center text-sm underline underline-offset-4"
          >
            Open full {isSale ? "invoice" : "return"}
          </Link>
        </footer>
      ) : null}
    </section>
  )
}

/** Invoices | Drafts | Returns switch shared by the register views. */
export function InvoiceRegisterTabs({
  value,
  onValueChange,
  className,
}: {
  value: string
  onValueChange: (value: string) => void
  className?: string
}) {
  return (
    <Tabs className={className} value={value} onValueChange={onValueChange}>
      <TabsList>
        <TabsTrigger value="invoices">Invoices</TabsTrigger>
        <TabsTrigger value="drafts">Drafts</TabsTrigger>
        <TabsTrigger value="returns">Returns</TabsTrigger>
      </TabsList>
    </Tabs>
  )
}

export function InvoiceBrowser({
  documents,
  parties,
  kind,
  onKindChange,
  onReturn,
  pending,
  error,
  onRetry,
  onFiltersChange,
  hasMore = false,
  onLoadMore,
  loadingMore = false,
  loadMoreError = false,
  showEmptyNewSaleAction = true,
  search: controlledSearch,
  dateRange: controlledDateRange,
}: {
  documents: DocumentListRow[]
  parties: Party[]
  kind: string
  onKindChange: (kind: string) => void
  onReturn: (id: string) => void
  pending: boolean
  error: unknown
  onRetry: () => void
  onFiltersChange?: (search: string, dateRange: string) => void
  hasMore?: boolean
  onLoadMore?: () => void
  loadingMore?: boolean
  loadMoreError?: boolean
  showEmptyNewSaleAction?: boolean
  /** Controlled search text; the caller updates it from `onFiltersChange`. */
  search?: string
  /** Controlled date filter (`all` or `today`), updated the same way. */
  dateRange?: string
}) {
  const { openSale } = useNewSale()
  const [ownSearch, setOwnSearch] = useState("")
  const [ownDateRange, setOwnDateRange] = useState("all")
  const search = controlledSearch ?? ownSearch
  const dateRange = controlledDateRange ?? ownDateRange
  const setSearch = (value: string) => {
    if (controlledSearch === undefined) setOwnSearch(value)
  }
  const setDateRange = (value: string) => {
    if (controlledDateRange === undefined) setOwnDateRange(value)
  }
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    const today = qatarDay(new Date().toISOString())
    return documents
      .filter(
        (document) =>
          (!query ||
            `${document.doc_number} ${customerName(document, parties)}`
              .toLocaleLowerCase()
              .includes(query)) &&
          (dateRange !== "today" ||
            Boolean(
              document.posted_at && qatarDay(document.posted_at) === today
            ))
      )
      .sort(
        (left, right) =>
          (right.posted_at ?? "").localeCompare(left.posted_at ?? "") ||
          right.doc_number.localeCompare(left.doc_number)
      )
  }, [documents, parties, search, dateRange])
  const noMatchingRecords = Boolean(
    search.trim() || dateRange !== "all" || documents.length
  )
  const selected = visible.find((document) => document.id === selectedId)
  const detail = useQuery({
    queryKey: keys.document(selected?.id ?? ""),
    queryFn: () => fetchDocument(selected?.id ?? ""),
    enabled: Boolean(selected?.id && previewOpen),
  })
  const receiptDocument = Array.isArray(detail.data?.lines)
    ? detail.data
    : selected?.lines
      ? (selected as DocumentView)
      : null
  const onStartReturn = (id: string) => {
    setPreviewOpen(false)
    onReturn(id)
  }
  const receipt = receiptDocument ? (
    <InvoiceReceipt
      document={receiptDocument}
      customer={customerName(receiptDocument, parties)}
      onReturn={onStartReturn}
      compact
    />
  ) : null
  return (
    <div className="sales-browser flex min-w-0 flex-col gap-5">
      <div className="no-print grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
        <SearchField
          className="col-span-2 min-w-0 sm:col-span-1"
          aria-label="Search invoices or customers"
          placeholder="Find invoice number or customer"
          value={search}
          onValueChange={(value) => {
            setSearch(value)
            onFiltersChange?.(value, dateRange)
            setPreviewOpen(false)
          }}
        />
        <InvoiceRegisterTabs
          className="col-start-1 row-start-2 lg:col-start-2 lg:row-start-1"
          value={kind}
          onValueChange={(value) => {
            onKindChange(value)
            setSelectedId(null)
            setPreviewOpen(false)
          }}
        />
        <div className="col-start-2 row-start-2 min-w-28 sm:row-start-1 sm:min-w-36 lg:col-start-3">
          <label htmlFor="sales-date-filter" className="sr-only">
            Filter by date
          </label>
          <AppSelect
            id="sales-date-filter"
            placeholder="All dates"
            value={dateRange}
            onChange={(value) => {
              setDateRange(value)
              onFiltersChange?.(search, value)
              setPreviewOpen(false)
            }}
            options={[
              { value: "all", label: "All dates" },
              { value: "today", label: "Today" },
            ]}
          />
        </div>
      </div>
      <QueryGate isPending={pending} error={error} onRetry={onRetry}>
        {visible.length ? (
          <div className="min-w-0">
            <section
              className="no-print min-w-0"
              aria-label={kind === "invoices" ? "Invoice list" : "Return list"}
            >
              <div className="sales-invoice-columns hidden gap-4 px-3 py-3 text-xs font-medium text-foreground/75 sm:grid">
                <span>Invoice / customer</span>
                <span>Date & time</span>
                <span>Items</span>
                <span className="text-end">Total</span>
              </div>
              <ul className="flex flex-col gap-1">
                {visible.map((document) => {
                  const count = listItemCount(document)
                  return (
                    <li key={document.id}>
                      <button
                        type="button"
                        aria-label={`View ${document.doc_number}`}
                        aria-pressed={selected?.id === document.id}
                        onClick={() => {
                          setSelectedId(document.id)
                          setPreviewOpen(true)
                        }}
                        className={`sales-invoice-columns grid min-h-20 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-lg px-3 py-4 text-start text-sm transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none ${selected?.id === document.id && previewOpen ? "bg-primary/10" : ""}`}
                      >
                        <span className="min-w-0">
                          <span className="block font-semibold break-words">
                            {document.doc_number}
                          </span>
                          <span className="mt-1 block break-words text-foreground/75">
                            {customerName(document, parties)}
                          </span>
                        </span>
                        <span
                          dir="auto"
                          className="hidden text-xs leading-5 text-foreground/70 sm:block"
                        >
                          {formatPostedOn(document.posted_at)}
                        </span>
                        <span className="hidden text-xs text-foreground/70 sm:block">
                          {count} {count === 1 ? "item" : "items"}
                        </span>
                        <span className="text-end">
                          <MoneyText value={listTotal(document)} />
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <p className="py-4 text-xs text-foreground/70" aria-live="polite">
                {visible.length} {kind === "invoices" ? "invoices" : "returns"}
              </p>
              <LoadMoreRecords
                hasMore={Boolean(hasMore && !loadMoreError && onLoadMore)}
                pending={Boolean(loadingMore)}
                onLoad={() => onLoadMore?.()}
              />
              {loadMoreError && onLoadMore ? (
                <Button type="button" variant="outline" onClick={onLoadMore}>
                  Retry loading more
                </Button>
              ) : null}
            </section>
          </div>
        ) : (
          <div className="no-print flex min-h-64">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle role="heading" aria-level={2}>
                  {noMatchingRecords
                    ? "No matching records"
                    : kind === "invoices"
                      ? "No sales yet"
                      : "No returns yet"}
                </EmptyTitle>
                <EmptyDescription>
                  {noMatchingRecords
                    ? "Try another invoice number, customer, or date."
                    : kind === "invoices"
                      ? "Your first completed sale will appear here."
                      : "Start a return from an original invoice."}
                </EmptyDescription>
              </EmptyHeader>
              {(noMatchingRecords ||
                kind !== "invoices" ||
                showEmptyNewSaleAction) && (
                <EmptyContent>
                  {noMatchingRecords ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setSearch("")
                        setDateRange("all")
                        onFiltersChange?.("", "all")
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : kind === "invoices" ? (
                    <Button onClick={() => openSale()}>New sale</Button>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() => onKindChange("invoices")}
                    >
                      Browse invoices
                    </Button>
                  )}
                </EmptyContent>
              )}
            </Empty>
          </div>
        )}
      </QueryGate>
      {selected && !pending && !error ? (
        <FormSheet
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          title={`${kind === "invoices" ? "Invoice" : "Return"} ${selected.doc_number}`}
          description="Read-only receipt details"
          size="lg"
          footer={
            <>
              <div className="flex w-full items-center gap-2">
                {selected.doc_type === "sale" &&
                selected.status === "posted" ? (
                  <Button
                    size="lg"
                    className="flex-1"
                    onClick={() => onStartReturn(selected.id)}
                  >
                    Start return
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="w-9 max-md:w-11"
                  aria-label="Print receipt"
                  onClick={() => window.print()}
                >
                  <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
                </Button>
              </div>
              <Link
                to="/documents/$documentId"
                params={{ documentId: selected.id }}
                className="text-center text-sm underline underline-offset-4"
              >
                Open full {selected.doc_type === "sale" ? "invoice" : "return"}
              </Link>
            </>
          }
        >
          {receiptDocument ? (
            receipt
          ) : (
            <QueryGate
              isPending={detail.isPending}
              error={detail.error}
              onRetry={() => void detail.refetch()}
            >
              <p className="text-sm text-muted-foreground">
                Receipt details unavailable.
              </p>
            </QueryGate>
          )}
        </FormSheet>
      ) : null}
    </div>
  )
}
