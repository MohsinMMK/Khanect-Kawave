import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  TableFooter,
} from "@/components/ui/table"
import { SectionTitle } from "@/components/workspace-heading"
import { LoadMoreRecords } from "@/components/load-more-records"
import { SearchField } from "@/components/search-field"
import {
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  ArrowRight02Icon,
  Cancel01Icon,
  Maximize01Icon,
  Minimize01Icon,
  DeliveryReturn01Icon,
  Package01Icon,
  PackageReceive01Icon,
  PrinterIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { DocumentDetail } from "@/components/document-detail"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { StatusBadge } from "@/components/staff-status"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { cn } from "@/lib/utils"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatQatarPostedOn } from "@/lib/posted-on"
import {
  lineCatalogDetailLines,
  lineIdentityLines,
  lineQuantityLabel,
} from "@/lib/line-identity"
import { displayQuantity, sumMoney } from "@/lib/money"
import { staffLabel } from "@/lib/staff-labels"
import { fetchDocument } from "@/lib/api"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { keys } from "@/lib/query-keys"
import type { DocumentListRow, DocumentView, Party } from "@/lib/types"

import { buildPurchaseBillsCsv } from "./purchase-bill-csv"

type ReaderKind = "purchases" | "returns"
type SortDirection = "newest" | "oldest"

const DESKTOP_READER_QUERY = "(min-width: 1280px)"
const subscribeDesktopReader = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_READER_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
const getDesktopReaderSnapshot = () => window.innerWidth >= 1280
const getDesktopReaderServerSnapshot = () => false

const DESKTOP_TOOLBAR_QUERY = "(min-width: 1024px)"
const subscribeDesktopToolbar = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_TOOLBAR_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
const getDesktopToolbarSnapshot = () =>
  window.matchMedia(DESKTOP_TOOLBAR_QUERY).matches
const getDesktopToolbarServerSnapshot = () => false

function formatQatarDayHeading(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Date unavailable"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Qatar",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(value))
}

function formatQatarShortDay(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Date unavailable"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Qatar",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value))
}

function qatarDay(value: string) {
  if (!Number.isFinite(Date.parse(value))) return ""
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value))
}

function partyName(document: DocumentListRow, parties: Party[]) {
  if (document.party_name) return document.party_name
  return document.party_id
    ? (parties.find((party) => party.id === document.party_id)?.display_name ??
        "Customer or supplier unavailable")
    : "No customer or supplier"
}

function billTypeLabel(docType: string) {
  if (docType === "supplier_purchase") return "Purchase"
  if (docType === "customer_purchase") return "Bought from customer"
  if (docType === "purchase_return") return "Return to supplier"
  return staffLabel(docType)
}

function settlementLabel(method: string) {
  if (method === "bank_transfer") return "Bank transfer"
  if (method === "card_terminal") return "Card terminal"
  if (method === "on_account") return "On account"
  return staffLabel(method)
}

function documentTotal(document: DocumentListRow) {
  if (document.total) return document.total
  if (document.lines)
    return sumMoney(document.lines.map((line) => line.line_amount))
  return "0.00"
}

function itemCountLabel(document: DocumentListRow) {
  const count =
    document.item_count ??
    document.lines?.filter((line) => line.line_kind !== "account").length
  if (count === undefined) return null
  return `${count} ${count === 1 ? "item" : "items"}`
}

function searchText(document: DocumentListRow, parties: Party[]) {
  if (document.search_text) {
    return [
      document.doc_number,
      partyName(document, parties),
      document.search_text,
    ]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase()
  }
  const identities = (document.lines ?? []).flatMap((line) => {
    const identity = line.identity
    if (!identity) return []
    return [
      identity.product_name,
      identity.variant_name,
      identity.sku,
      ...identity.imeis,
      identity.serial,
    ]
  })
  return [document.doc_number, partyName(document, parties), ...identities]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase()
}

function dateMatches(postedAt: string | null, dateRange: string) {
  if (dateRange === "all") return true
  if (!postedAt) return false
  const documentDay = qatarDay(postedAt)
  const today = qatarDay(new Date().toISOString())
  if (!documentDay || !today) return false
  if (dateRange === "today") return documentDay === today
  const days = dateRange === "last-7" ? 6 : 29
  const earliest = new Date()
  earliest.setUTCDate(earliest.getUTCDate() - days)
  return documentDay >= qatarDay(earliest.toISOString()) && documentDay <= today
}

function BillReceipt({
  document,
  parties,
  relatedReturns,
  compact,
  onReturn,
  view,
  onViewChange,
  expanded = false,
  onToggleExpand,
  onClose,
  toggleButtonRef,
}: {
  document: DocumentView
  parties: Party[]
  relatedReturns: DocumentListRow[]
  compact: boolean
  /** Absent when the person may not record supplier returns. */
  onReturn?: (id: string) => void
  view: string
  onViewChange: (view: string) => void
  expanded?: boolean
  onToggleExpand?: () => void
  onClose?: () => void
  toggleButtonRef?: RefObject<HTMLButtonElement | null>
}) {
  const itemLines = document.lines.filter(
    (line) => line.line_kind !== "account"
  )
  const isPurchase =
    document.doc_type === "supplier_purchase" ||
    document.doc_type === "customer_purchase"
  const identifierLines = itemLines.filter((line) => {
    const identity = line.identity
    return Boolean(identity?.imeis.length || identity?.serial)
  })
  const originId = document.originating_document_id
  const relevantReturns = isPurchase
    ? relatedReturns.filter(
        (returned) => returned.originating_document_id === document.id
      )
    : relatedReturns.filter(
        (returned) => returned.originating_document_id === originId
      )

  return (
    <section
      aria-label={`Purchase ${document.doc_number}`}
      className="purchase-screen-receipt purchase-receipt min-w-0"
      data-presentation={compact ? "preview" : "reader"}
    >
      <header className="border-b pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {compact ? (
              <h2 className="sr-only">{document.doc_number}</h2>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <SectionTitle level={2} className="break-words">
                  {document.doc_number}
                </SectionTitle>
                <StatusBadge value={document.status} />
              </div>
            )}
            <div
              className={cn(
                "flex flex-wrap items-center gap-2",
                !compact && "mt-2"
              )}
            >
              <p className="min-w-0 text-lg font-medium break-words">
                {partyName(document, parties)}
              </p>
              {compact ? <StatusBadge value={document.status} /> : null}
            </div>
            <p className="mt-1 text-sm text-foreground/70">
              {billTypeLabel(document.doc_type)}
            </p>
            <p dir="auto" className="mt-1 text-sm text-foreground/70">
              {formatQatarPostedOn(document.posted_at)}
            </p>
          </div>
          {onClose || onToggleExpand ? (
            <div className="no-print flex shrink-0 items-center gap-1">
              {onToggleExpand ? (
                <Button
                  variant="ghost"
                  size="icon"
                  ref={toggleButtonRef}
                  aria-label={expanded ? "Show purchase list" : "Show details"}
                  title={expanded ? "Show purchase list" : "Show details"}
                  onClick={onToggleExpand}
                >
                  <HugeiconsIcon
                    icon={expanded ? Minimize01Icon : Maximize01Icon}
                    aria-hidden="true"
                  />
                </Button>
              ) : null}
              {onClose ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Hide details"
                  title="Hide details"
                  onClick={onClose}
                >
                  <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        {!compact ? (
          <div className="no-print mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => window.print()}
            >
              <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
              Print
            </Button>
            <Link
              to="/documents/$documentId"
              params={{ documentId: document.id }}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              Open full purchase
            </Link>
          </div>
        ) : null}
      </header>

      <Tabs value={view} onValueChange={onViewChange} className="mt-3">
        <div className="no-print">
          <TabsList
            variant="line"
            className="w-fit max-w-full justify-start overflow-x-auto [&_[data-slot=tabs-trigger]]:flex-none"
          >
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="identifiers">IMEI / serial numbers</TabsTrigger>
            <TabsTrigger value="returns">Related returns</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="overview" className="mt-1">
          <ul
            className="purchase-line-facts divide-y border-b"
            aria-label="Purchase items"
          >
            {itemLines.map((line) => {
              const identity = line.identity
                ? lineIdentityLines(line)
                : ["IMEI or serial number not saved with this purchase"]
              return (
                <li key={line.line_no} className="py-4">
                  <p className="font-medium break-words">
                    {identity[0] ?? staffLabel(line.line_kind)}
                  </p>
                  {lineCatalogDetailLines(line).map((detail) => (
                    <p
                      key={detail}
                      className="mt-1 text-xs text-muted-foreground"
                    >
                      <bdi>{detail}</bdi>
                    </p>
                  ))}
                  <dl className="mt-3 grid grid-cols-3 gap-3 text-xs">
                    <div>
                      <dt className="text-foreground/70">Quantity</dt>
                      <dd className="mt-1 tabular-nums">
                        <bdi dir="ltr">{lineQuantityLabel(line)}</bdi>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-foreground/70">Unit cost</dt>
                      <dd className="mt-1">
                        <MoneyText value={line.unit_cost ?? line.unit_price} />
                      </dd>
                    </div>
                    <div className="text-end">
                      <dt className="text-foreground/70">Total</dt>
                      <dd className="mt-1">
                        <MoneyText value={line.line_amount} />
                      </dd>
                    </div>
                  </dl>
                </li>
              )
            })}
            <li className="flex items-center justify-between gap-3 py-4 text-lg font-medium">
              <span>Net total</span>
              <MoneyText value={documentTotal(document)} />
            </li>
          </ul>
          <div className="purchase-line-table">
            <Table
              aria-label="Purchase items"
              className="w-full min-w-xl"
              density="compact"
            >
              <colgroup>
                <col className="w-[40%]" />
                <col className="w-[12%]" />
                <col className="w-[24%]" />
                <col className="w-[24%]" />
              </colgroup>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead variant="records" numeric>
                    Quantity
                  </TableHead>
                  <TableHead variant="records" numeric>
                    Unit cost
                  </TableHead>
                  <TableHead variant="records" numeric>
                    Total
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itemLines.map((line) => {
                  const identity = line.identity
                    ? lineIdentityLines(line)
                    : ["IMEI or serial number not saved with this purchase"]
                  return (
                    <TableRow key={line.line_no} className="align-top">
                      <TableCell wrap>
                        <span className="font-medium break-words">
                          {identity[0] ?? staffLabel(line.line_kind)}
                        </span>
                        {lineCatalogDetailLines(line).map((detail) => (
                          <span
                            key={detail}
                            className="mt-1 block text-xs text-muted-foreground"
                          >
                            <bdi>{detail}</bdi>
                          </span>
                        ))}
                      </TableCell>
                      <TableCell variant="records" numeric wrap>
                        <bdi dir="ltr">{lineQuantityLabel(line)}</bdi>
                      </TableCell>
                      <TableCell variant="records" numeric wrap>
                        <MoneyText value={line.unit_cost ?? line.unit_price} />
                      </TableCell>
                      <TableCell variant="records" numeric wrap>
                        <MoneyText value={line.line_amount} />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
              <TableFooter>
                <TableRow variant="total">
                  <TableHead colSpan={3}>Net total</TableHead>
                  <TableCell variant="records" numeric wrap>
                    <MoneyText value={documentTotal(document)} />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
          <div className="flex flex-col gap-4 border-b py-4 text-sm">
            <SectionTitle level={3} size="sm">
              {document.doc_type === "purchase_return" ? "Refund" : "Payment"}
            </SectionTitle>
            {document.settlements.length ? (
              document.settlements.map((settlement) => (
                <p key={settlement.id} className="flex justify-between gap-4">
                  <span>{settlementLabel(settlement.method)}</span>
                  <MoneyText value={settlement.amount} />
                </p>
              ))
            ) : (
              <p className="text-foreground/70">No payments recorded.</p>
            )}
            {(document.original_on_account ?? "0.00") !== "0.00" ? (
              <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
                <span>Credit from supplier</span>
                <MoneyText value={document.original_on_account ?? "0.00"} />
                <p className="w-full text-xs text-foreground/70">
                  Amount when saved; not the current balance.
                </p>
              </div>
            ) : null}
          </div>
        </TabsContent>
        <TabsContent value="identifiers" className="mt-1">
          {identifierLines.length ? (
            <ul className="divide-y">
              {identifierLines.map((line) => {
                const identity = line.identity
                const title =
                  [identity.product_name, identity.variant_name]
                    .filter(Boolean)
                    .join(" ") || staffLabel(line.line_kind)
                return (
                  <li key={line.line_no} className="py-4">
                    <p className="font-medium">{title}</p>
                    <p className="mt-1 text-xs text-foreground/70">
                      Saved with the purchase ·{" "}
                      {line.quantity === "1.0000" || line.quantity === "1"
                        ? "one unit"
                        : `${displayQuantity(line.quantity)} units`}
                      {(line.quantity === "1.0000" || line.quantity === "1") &&
                      identity.imeis.length > 1
                        ? " · dual IMEI"
                        : ""}
                    </p>
                    <dl className="mt-3 grid gap-2 text-sm">
                      {identity.imeis.map((imei, index) => (
                        <div
                          key={`${line.line_no}-imei-${index}`}
                          className="flex flex-wrap justify-between gap-3"
                        >
                          <dt>IMEI {index + 1}</dt>
                          <dd className="break-all tabular-nums">{imei}</dd>
                        </div>
                      ))}
                      {identity.serial ? (
                        <div className="flex flex-wrap justify-between gap-3">
                          <dt>Serial</dt>
                          <dd className="break-all tabular-nums">
                            {identity.serial}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                )
              })}
            </ul>
          ) : (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-center">
              <HugeiconsIcon
                icon={Package01Icon}
                className="size-7"
                aria-hidden="true"
              />
              <SectionTitle level={3} size="sm">
                No IMEI or serial numbers saved
              </SectionTitle>
              <p className="max-w-sm text-sm text-foreground/70">
                This purchase has no saved IMEI or serial numbers.
              </p>
            </div>
          )}
        </TabsContent>
        <TabsContent value="returns" className="mt-1">
          <div className="py-4">
            {originId ? (
              <p className="mb-4 text-sm">
                Origin purchase{" "}
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: originId }}
                  className="underline underline-offset-4"
                >
                  open document
                </Link>
              </p>
            ) : null}
            {relevantReturns.length ? (
              <ul className="divide-y border-y">
                {relevantReturns.map((returned) => (
                  <li
                    key={returned.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-4"
                  >
                    <span>
                      <span className="block font-medium">
                        {returned.doc_number}
                      </span>
                      <span className="mt-1 block text-xs text-foreground/70">
                        {formatQatarPostedOn(returned.posted_at)}
                      </span>
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      nativeButton={false}
                      render={
                        <Link
                          to="/documents/$documentId"
                          params={{ documentId: returned.id }}
                        />
                      }
                    >
                      Open return
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-foreground/70">
                No returns are linked to this purchase.
              </p>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {!compact ? (
        <footer className="no-print mt-6 flex flex-col gap-3">
          {onReturn && isPurchase && document.status === "posted" ? (
            <>
              <Button
                size="lg"
                className="w-full"
                onClick={() => onReturn(document.id)}
              >
                Return to supplier
                <HugeiconsIcon
                  icon={ArrowRight02Icon}
                  aria-hidden="true"
                  className="rtl:rotate-180"
                />
              </Button>
              <p className="text-center text-xs text-foreground/70">
                Eligible items appear in the next step.
              </p>
            </>
          ) : null}
        </footer>
      ) : null}
    </section>
  )
}

export function PurchaseBillBrowser({
  purchases,
  returns,
  parties,
  kind,
  onKindChange,
  onReturn,
  pending,
  error,
  onRetry,
  renderHeader,
  onFiltersChange,
  hasMore = false,
  onLoadMore,
  loadingMore = false,
  loadMoreError = false,
}: {
  purchases: DocumentListRow[]
  returns: DocumentListRow[]
  parties: Party[]
  kind: ReaderKind
  onKindChange: (kind: ReaderKind) => void
  /** Absent when the person may not record supplier returns. */
  onReturn?: (id: string) => void
  pending: boolean
  error: unknown
  onRetry: () => void
  onFiltersChange?: (filters: {
    search: string
    purchaseType: string
    dateRange: string
    sortDirection: SortDirection
  }) => void
  hasMore?: boolean
  onLoadMore?: () => void
  loadingMore?: boolean
  loadMoreError?: boolean
  renderHeader: (actions: {
    visibleCount: number
    sortDirection: SortDirection
    onSortDirectionChange: (direction: SortDirection) => void
    onExportCsv: () => void
  }) => ReactNode
}) {
  const [search, setSearch] = useState("")
  const [purchaseType, setPurchaseType] = useState("all")
  const [dateRange, setDateRange] = useState("all")
  const [sortDirection, setSortDirection] = useState<SortDirection>("newest")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const isDesktopReader = useSyncExternalStore(
    subscribeDesktopReader,
    getDesktopReaderSnapshot,
    getDesktopReaderServerSnapshot
  )
  const [readerMode, setReaderMode] = useState<"split" | "expanded" | "closed">(
    "split"
  )
  const [readerLayout, setReaderLayout] = useState<Record<string, number>>({
    "purchase-list": 35,
    "purchase-detail": 65,
  })
  const isDesktopToolbar = useSyncExternalStore(
    subscribeDesktopToolbar,
    getDesktopToolbarSnapshot,
    getDesktopToolbarServerSnapshot
  )
  const selectedBillButton = useRef<HTMLButtonElement>(null)
  const readerToggleButton = useRef<HTMLButtonElement>(null)
  // Close focus fallback when the selected row is absent: the first loaded
  // row stays reachable without becoming selected.
  const firstBillButton = useRef<HTMLButtonElement>(null)
  const toggleReaderMode = () => {
    setReaderMode((current) => (current === "expanded" ? "split" : "expanded"))
    requestAnimationFrame(() => readerToggleButton.current?.focus())
  }
  const closeReader = () => {
    setReaderMode("closed")
    requestAnimationFrame(() => {
      const target = selectedBillButton.current ?? firstBillButton.current
      target?.focus()
    })
  }
  const [receiptView, setReceiptView] = useState<{
    documentId: string
    tab: string
  } | null>(null)
  const source = kind === "purchases" ? purchases : returns
  const noMatchingBills = Boolean(
    search.trim() ||
    purchaseType !== "all" ||
    dateRange !== "all" ||
    source.length
  )
  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return source
      .filter(
        (document) =>
          (!query || searchText(document, parties).includes(query)) &&
          (purchaseType === "all" || document.doc_type === purchaseType) &&
          dateMatches(document.posted_at, dateRange)
      )
      .sort((left, right) => {
        const direction = sortDirection === "newest" ? -1 : 1
        return (
          direction *
            (left.posted_at ?? "").localeCompare(right.posted_at ?? "") ||
          direction * left.doc_number.localeCompare(right.doc_number)
        )
      })
  }, [dateRange, parties, purchaseType, search, sortDirection, source])
  const datedBills = useMemo(() => {
    const groups: {
      key: string
      label: string
      bills: DocumentListRow[]
    }[] = []
    for (const bill of visible) {
      const key = bill.posted_at ? qatarDay(bill.posted_at) : ""
      const previous = groups[groups.length - 1]
      if (previous?.key === key) {
        previous.bills.push(bill)
      } else {
        groups.push({
          key,
          label: formatQatarDayHeading(bill.posted_at),
          bills: [bill],
        })
      }
    }
    return groups
  }, [visible])
  // Null keeps the intentional initial first-row default. A non-null ID
  // resolves only that bill: when absent from loaded rows there is no
  // substitute, so the reader reports the gap instead of showing another
  // bill. The ID is retained so reappearance or Load more can recover it.
  const selected =
    selectedId === null
      ? visible[0]
      : visible.find((document) => document.id === selectedId)
  const explicitSelectionUnavailable =
    selectedId !== null && !selected && visible.length > 0 && !pending && !error
  // Phones have no unavailable reader, so once loaded results resolve without
  // the selected bill the sheet stays closed. A later refresh that returns the
  // bill must not reopen it without a fresh row tap.
  if (previewOpen && !isDesktopReader && !pending && !error && !selected) {
    setPreviewOpen(false)
  }
  const selectedOriginId =
    selected?.doc_type === "purchase_return"
      ? (selected.originating_document_id ?? "")
      : (selected?.id ?? "")
  const relatedReturnsQuery = useOriginReturnDocuments(selectedOriginId)
  const relatedReturns = useMemo(
    () => relatedReturnsQuery.data ?? [],
    [relatedReturnsQuery.data]
  )
  const returnsByOrigin = useMemo(() => {
    const linked = new Map<string, DocumentListRow[]>()
    for (const returned of relatedReturns) {
      if (!returned.originating_document_id) continue
      const matches = linked.get(returned.originating_document_id) ?? []
      matches.push(returned)
      linked.set(returned.originating_document_id, matches)
    }
    return linked
  }, [relatedReturns])
  const detail = useQuery({
    queryKey: keys.document(selected?.id ?? ""),
    queryFn: () => fetchDocument(selected?.id ?? ""),
    enabled: Boolean(selected?.id),
  })
  const receiptDocument = Array.isArray(detail.data?.lines)
    ? detail.data
    : selected?.lines
      ? (selected as DocumentView)
      : null

  const clearFilters = () => {
    setSearch("")
    setPurchaseType("all")
    setDateRange("all")
    onFiltersChange?.({
      search: "",
      purchaseType: "all",
      dateRange: "all",
      sortDirection,
    })
  }
  const startReturn = onReturn
    ? (id: string) => {
        setPreviewOpen(false)
        onReturn(id)
      }
    : undefined
  const exportCsv = () => {
    const blob = new Blob(
      [buildPurchaseBillsCsv(visible, parties, formatQatarPostedOn)],
      { type: "text/csv;charset=utf-8" }
    )
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    // oxlint-disable-next-line react/purity -- Runs on click to stamp the export file name, not during render.
    anchor.download = `${kind}-${qatarDay(new Date().toISOString())}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
    // The CSV covers only bills already loaded in this browser. Say so when
    // the server reports more, so staff do not mistake it for the full list.
    if (hasMore) {
      toast.message(
        `Downloaded ${visible.length} loaded ${visible.length === 1 ? "purchase" : "purchases"}`,
        {
          description:
            "There are more purchases. Load more before downloading to include them.",
        }
      )
    }
  }
  const receipt = receiptDocument ? (
    <BillReceipt
      key={receiptDocument.id}
      document={receiptDocument}
      parties={parties}
      relatedReturns={relatedReturns}
      compact={!isDesktopReader}
      onReturn={startReturn}
      view={
        receiptView?.documentId === receiptDocument.id
          ? receiptView.tab
          : "overview"
      }
      onViewChange={(tab) =>
        setReceiptView({ documentId: receiptDocument.id, tab })
      }
      expanded={readerMode === "expanded"}
      toggleButtonRef={readerToggleButton}
      onToggleExpand={isDesktopReader ? toggleReaderMode : undefined}
      onClose={isDesktopReader ? closeReader : undefined}
    />
  ) : null
  const unavailableReader = explicitSelectionUnavailable ? (
    <section aria-label="Purchase unavailable" className="min-w-0">
      {isDesktopReader && readerMode !== "closed" ? (
        <div className="no-print flex shrink-0 items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            ref={readerToggleButton}
            aria-label={
              readerMode === "expanded" ? "Show purchase list" : "Show details"
            }
            title={
              readerMode === "expanded" ? "Show purchase list" : "Show details"
            }
            onClick={toggleReaderMode}
          >
            <HugeiconsIcon
              icon={readerMode === "expanded" ? Minimize01Icon : Maximize01Icon}
              aria-hidden="true"
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Hide details"
            title="Hide details"
            onClick={closeReader}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </Button>
        </div>
      ) : null}
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle role="heading" aria-level={2}>
            Purchase not in the current results
          </EmptyTitle>
          <EmptyDescription>
            The selected purchase is not among the loaded purchases. Load more
            results or choose another purchase.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </section>
  ) : null
  const readerContent = receipt ?? unavailableReader
  const kindTabs = (
    <div className="no-print min-w-0">
      <Tabs
        className="min-w-0"
        value={kind}
        onValueChange={(value) => {
          onKindChange(value as ReaderKind)
          setPurchaseType("all")
          onFiltersChange?.({
            search,
            purchaseType: "all",
            dateRange,
            sortDirection,
          })
          setSelectedId(null)
          setPreviewOpen(false)
          setReaderMode("split")
        }}
      >
        <TabsList aria-label="Purchase list type" className="w-fit max-w-full">
          <TabsTrigger
            value="purchases"
            variant="compact-filter"
            title="Purchases"
            className="min-w-11 flex-none"
          >
            <HugeiconsIcon icon={PackageReceive01Icon} aria-hidden="true" />
            <span className="max-md:sr-only">Purchases</span>
          </TabsTrigger>
          <TabsTrigger
            value="returns"
            variant="compact-filter"
            title="Returns"
            className="min-w-11 flex-none"
          >
            <HugeiconsIcon icon={DeliveryReturn01Icon} aria-hidden="true" />
            <span className="max-md:sr-only">Returns</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  )

  const billList = (
    <section className="no-print min-w-0" aria-label={`${kind} list`}>
      {visible.length ? (
        <>
          <div className="purchase-bill-columns purchase-bill-header grid gap-3 border-b px-3 py-3 text-xs font-medium text-foreground/70">
            <span>Purchase & supplier</span>
            <span className="purchase-bill-type">Type</span>
            <span className="purchase-bill-count">Items</span>
            <span className="text-end">Total</span>
            <span />
          </div>
          <div className="flex flex-col gap-4">
            {datedBills.map((group, groupIndex) => (
              <section key={group.key || "undated"} aria-label={group.label}>
                <SectionTitle level={3} size="sm" className="px-3 py-2">
                  {group.label}
                </SectionTitle>
                <ul className="divide-y">
                  {group.bills.map((bill, billIndex) => (
                    <li key={bill.id}>
                      <button
                        type="button"
                        aria-label={`View ${bill.doc_number}`}
                        ref={
                          selected?.id === bill.id
                            ? selectedBillButton
                            : groupIndex === 0 && billIndex === 0
                              ? firstBillButton
                              : undefined
                        }
                        aria-pressed={
                          isDesktopReader &&
                          readerMode !== "closed" &&
                          selected?.id === bill.id
                        }
                        onClick={() => {
                          setSelectedId(bill.id)
                          setPreviewOpen(true)
                          setReaderMode("split")
                        }}
                        className={cn(
                          "purchase-bill-columns grid min-h-18 w-full items-center gap-3 px-3 py-3 text-start transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none",
                          isDesktopReader &&
                            readerMode !== "closed" &&
                            selected?.id === bill.id &&
                            "bg-primary/15 ring-1 ring-primary/35 ring-inset"
                        )}
                      >
                        <span className="min-w-0">
                          <span className="block font-medium break-words">
                            {bill.doc_number}
                          </span>
                          <span className="mt-1 block truncate text-sm text-foreground/70">
                            {partyName(bill, parties)}
                          </span>
                          <span className="purchase-bill-meta mt-1 block text-xs text-foreground/70">
                            {itemCountLabel(bill) ??
                              billTypeLabel(bill.doc_type)}
                          </span>
                        </span>
                        <span className="purchase-bill-type text-sm text-foreground/70">
                          {billTypeLabel(bill.doc_type)}
                        </span>
                        <span className="purchase-bill-count text-sm text-foreground/70">
                          {itemCountLabel(bill) ?? "—"}
                        </span>
                        <span className="text-end text-sm font-medium whitespace-nowrap tabular-nums">
                          <MoneyText value={documentTotal(bill)} />
                        </span>
                        <HugeiconsIcon
                          icon={ArrowRight02Icon}
                          className="size-4 shrink-0 text-foreground/60 rtl:rotate-180"
                          aria-hidden="true"
                        />
                      </button>
                      {kind === "purchases" &&
                      returnsByOrigin.get(bill.id)?.length ? (
                        <ul className="ms-6 border-s ps-2">
                          {(returnsByOrigin.get(bill.id) ?? []).map(
                            (returned) => (
                              <li key={returned.id}>
                                <Link
                                  to="/documents/$documentId"
                                  params={{ documentId: returned.id }}
                                  aria-label={`View return ${returned.doc_number}`}
                                  className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-3 px-3 py-2 text-start text-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                                >
                                  <span className="min-w-0">
                                    <span className="block font-medium">
                                      {returned.doc_number}
                                    </span>
                                    <span className="block truncate text-xs text-foreground/70">
                                      Related return ·{" "}
                                      {formatQatarShortDay(returned.posted_at)}
                                    </span>
                                  </span>
                                  <span className="font-medium whitespace-nowrap tabular-nums">
                                    <MoneyText
                                      value={documentTotal(returned)}
                                    />
                                  </span>
                                  <HugeiconsIcon
                                    icon={ArrowRight02Icon}
                                    className="size-4 text-foreground/60 rtl:rotate-180"
                                    aria-hidden="true"
                                  />
                                </Link>
                              </li>
                            )
                          )}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <LoadMoreRecords
            hasMore={Boolean(hasMore && !loadMoreError && onLoadMore)}
            pending={Boolean(loadingMore)}
            onLoad={() => onLoadMore?.()}
          />
          {loadMoreError && onLoadMore ? (
            <Button
              type="button"
              variant="outline"
              className="mt-4"
              onClick={onLoadMore}
            >
              Retry loading more
            </Button>
          ) : null}
        </>
      ) : (
        <div className="flex min-h-64">
          <Empty kind={noMatchingBills ? "no-results" : "nothing-yet"}>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle role="heading" aria-level={2}>
                {noMatchingBills
                  ? "No matching purchases"
                  : kind === "purchases"
                    ? "No purchases yet"
                    : "No returns yet"}
              </EmptyTitle>
              <EmptyDescription>
                {noMatchingBills
                  ? "Try another purchase number, supplier, IMEI or serial number, type or date."
                  : kind === "purchases"
                    ? "Your first purchase from a supplier or customer will appear here."
                    : "Start a return from a saved purchase."}
              </EmptyDescription>
            </EmptyHeader>
            {noMatchingBills ? (
              <EmptyContent>
                <Button variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        </div>
      )}
    </section>
  )

  return (
    <div className="purchase-browser flex min-w-0 flex-col gap-6">
      {renderHeader({
        visibleCount: visible.length,
        sortDirection,
        onSortDirectionChange: (direction) => {
          setSortDirection(direction)
          onFiltersChange?.({
            search,
            purchaseType,
            dateRange,
            sortDirection: direction,
          })
        },
        onExportCsv: exportCsv,
      })}
      <QueryGate isPending={pending} error={error} onRetry={onRetry}>
        <div className="flex min-w-0 flex-col gap-6">
          <div className="no-print flex min-w-0 flex-col gap-3 lg:grid lg:grid-cols-[minmax(11rem,1fr)_auto_8rem_8rem] lg:items-center lg:gap-2">
            <SearchField
              className="min-w-0"
              aria-label="Search purchase, supplier, IMEI or serial"
              placeholder="Search purchase, supplier, product or IMEI"
              value={search}
              onValueChange={(value) => {
                setSearch(value)
                onFiltersChange?.({
                  search: value,
                  purchaseType,
                  dateRange,
                  sortDirection,
                })
              }}
            />
            <div className="hidden lg:block">
              {isDesktopToolbar ? kindTabs : null}
            </div>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 lg:contents">
              <div className="relative min-w-0" title="Purchase type">
                <label htmlFor="purchase-type-filter" className="sr-only">
                  Purchase type
                </label>
                <AppSelect
                  id="purchase-type-filter"
                  value={purchaseType}
                  onChange={(value) => {
                    setPurchaseType(value)
                    onFiltersChange?.({
                      search,
                      purchaseType: value,
                      dateRange,
                      sortDirection,
                    })
                  }}
                  placeholder="All types"
                  options={
                    kind === "purchases"
                      ? [
                          { value: "all", label: "All types" },
                          {
                            value: "supplier_purchase",
                            label: "From suppliers",
                          },
                          {
                            value: "customer_purchase",
                            label: "Bought from customers",
                          },
                        ]
                      : [
                          { value: "all", label: "All types" },
                          {
                            value: "purchase_return",
                            label: "Returns to suppliers",
                          },
                        ]
                  }
                />
              </div>
              <div className="relative min-w-0" title="Date (Qatar time)">
                <label htmlFor="purchase-date-filter" className="sr-only">
                  Date (Qatar time)
                </label>
                <AppSelect
                  id="purchase-date-filter"
                  value={dateRange}
                  onChange={(value) => {
                    setDateRange(value)
                    onFiltersChange?.({
                      search,
                      purchaseType,
                      dateRange: value,
                      sortDirection,
                    })
                  }}
                  placeholder="All dates"
                  options={[
                    { value: "all", label: "All dates" },
                    { value: "today", label: "Today (Qatar time)" },
                    { value: "last-7", label: "Last 7 days" },
                    { value: "last-30", label: "Last 30 days" },
                  ]}
                />
              </div>
              <div className="min-w-0 lg:hidden">
                {isDesktopToolbar ? null : kindTabs}
              </div>
            </div>
          </div>
          <div
            className="purchase-reader-layout min-w-0"
            data-reader-mode={readerMode}
          >
            {isDesktopReader && readerContent && readerMode !== "closed" ? (
              readerMode === "expanded" ? (
                <div className="purchase-detail-pane h-full min-w-0 overflow-y-auto">
                  {readerContent}
                </div>
              ) : (
                <ResizablePanelGroup
                  orientation="horizontal"
                  defaultLayout={readerLayout}
                  onLayoutChanged={setReaderLayout}
                >
                  <ResizablePanel id="purchase-list" minSize="30%">
                    <div className="purchase-list-pane h-full min-w-0 overflow-y-auto pe-4">
                      {billList}
                    </div>
                  </ResizablePanel>
                  <ResizableHandle
                    withHandle
                    aria-label="Resize purchase list and reader"
                  />
                  <ResizablePanel id="purchase-detail" minSize="35%">
                    <div className="purchase-detail-pane h-full min-w-0 overflow-y-auto ps-4">
                      {readerContent}
                    </div>
                  </ResizablePanel>
                </ResizablePanelGroup>
              )
            ) : (
              <div className="purchase-list-pane min-w-0">{billList}</div>
            )}
          </div>
        </div>
      </QueryGate>
      {receiptDocument ? (
        <div className="purchase-print-receipt print-only">
          <DocumentDetail
            document={receiptDocument}
            partyName={partyName(receiptDocument, parties)}
          />
        </div>
      ) : null}
      {!isDesktopReader && selected && !pending && !error ? (
        <FormSheet
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          title={`${kind === "purchases" ? "Purchase" : "Return"} ${selected.doc_number}`}
          mobileClosePlacement="header"
          size="half"
          footerDensity="compact"
          footerPresentation="seamless"
          footer={
            <div className="flex w-full items-center gap-2">
              {startReturn &&
              (selected.doc_type === "supplier_purchase" ||
                selected.doc_type === "customer_purchase") &&
              selected.status === "posted" ? (
                <Button
                  className="min-w-0 flex-1"
                  aria-label="Return to supplier"
                  onClick={() => startReturn(selected.id)}
                >
                  <span className="sm:hidden">Start return</span>
                  <span className="hidden sm:inline">Return to supplier</span>
                </Button>
              ) : null}
              <Link
                to="/documents/$documentId"
                params={{ documentId: selected.id }}
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "min-w-0 flex-1"
                )}
              >
                Open full purchase
              </Link>
            </div>
          }
        >
          {receipt}
        </FormSheet>
      ) : null}
    </div>
  )
}
