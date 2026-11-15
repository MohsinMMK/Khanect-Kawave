import { useState, type ReactNode } from "react"
import { useQueries } from "@tanstack/react-query"
import type { IconSvgElement } from "@hugeicons/react"
import {
  File02Icon,
  FileDollarIcon,
  Invoice01Icon,
  ReturnRequestIcon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

import type { DatabaseOption } from "@/components/database/database-model"
import {
  PaymentStatusBadge,
  QuoteStatusBadge,
} from "@/components/document-status-badges"
import { kindLabel } from "@/features/quotes/quote-lines"
import { quoteExpired } from "@/features/quotes/quotes-filters"
import { fetchPartyActivity } from "@/lib/api"
import {
  paymentStatusPresentation,
  quoteStatusPresentation,
  type StatusPresentation,
} from "@/lib/document-status"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentSummary, SalesWorkSummary } from "@/lib/types"

import {
  invoiceEntry,
  type CustomerDocumentEntry,
} from "./customer-document-entries"

/** One document in a customer's or supplier's documents table. */
export type PartyDocumentRow = {
  /** Unique across kinds: "document:…" or "quote:…". */
  key: string
  /** The record the row stands for, to open it. */
  source:
    | { kind: "document"; row: DocumentSummary }
    | { kind: "quote"; row: SalesWorkSummary }
  icon: IconSvgElement
  number: string
  kind: string
  /** The document's shop day, `YYYY-MM-DD`; null when it has none. */
  day: string | null
  items: number | null
  /** The status's words, one of `STATUS_OPTIONS`; "" when it has none. */
  statusText: string
  status: ReactNode
  total: string | null
}

/*
 * Every status a party's document can show, with its badge colour, in the
 * order a sale and then a quote moves through them. Built from the badges'
 * own presentations so the filter, group and badge always agree.
 */
const STATUS_PRESENTATIONS: (StatusPresentation | null)[] = [
  paymentStatusPresentation("unpaid"),
  paymentStatusPresentation("partially_paid"),
  paymentStatusPresentation("overdue"),
  paymentStatusPresentation("paid"),
  paymentStatusPresentation(null),
  quoteStatusPresentation("draft"),
  quoteStatusPresentation("issued"),
  quoteStatusPresentation("issued", null, true),
  quoteStatusPresentation("issued", "declined"),
  quoteStatusPresentation("accepted"),
  quoteStatusPresentation("partially_fulfilled"),
  quoteStatusPresentation("fulfilled"),
  { label: "Cancelled", variant: "destructive" },
]

export const STATUS_OPTIONS: DatabaseOption[] = []
for (const presentation of STATUS_PRESENTATIONS) {
  if (
    presentation &&
    !STATUS_OPTIONS.some((option) => option.value === presentation.label)
  ) {
    STATUS_OPTIONS.push({
      value: presentation.label,
      label: presentation.label,
      tone: presentation.variant,
    })
  }
}

const CANCELLED = (
  <span className="text-xs text-muted-foreground">Cancelled</span>
)

function cancelled(row: DocumentSummary): boolean {
  return row.status === "reversed" || row.reversed
}

/** An invoice's or other document's shop day, as the customer list sorts. */
function documentDay(row: DocumentSummary): string | null {
  return invoiceEntry(row).day || null
}

function invoiceRow(
  row: DocumentSummary,
  day: string | null
): PartyDocumentRow {
  const isReturn = row.doc_type === "sale_return"
  const off = cancelled(row)
  return {
    key: `document:${row.id}`,
    source: { kind: "document", row },
    icon: isReturn ? ReturnRequestIcon : Invoice01Icon,
    number: row.doc_number,
    kind: isReturn ? "Return" : "Invoice",
    day,
    items: row.item_count,
    statusText: off
      ? "Cancelled"
      : isReturn
        ? ""
        : (paymentStatusPresentation(row.payment_state)?.label ?? ""),
    status: off ? (
      CANCELLED
    ) : isReturn ? null : (
      <PaymentStatusBadge state={row.payment_state} />
    ),
    total: row.total,
  }
}

function quoteRow(row: SalesWorkSummary, day: string | null): PartyDocumentRow {
  const expired = quoteExpired(row)
  return {
    key: `quote:${row.id}`,
    source: { kind: "quote", row },
    icon: row.kind === "quotation" ? FileDollarIcon : ShoppingBag01Icon,
    number: row.work_number,
    kind: kindLabel(row.kind),
    day,
    items: row.line_count,
    statusText: quoteStatusPresentation(row.status, row.quote_state, expired)
      .label,
    status: (
      <QuoteStatusBadge
        status={row.status}
        revisionState={row.quote_state}
        expired={expired}
      />
    ),
    total: row.total,
  }
}

/** A customer's document entry as a table row. */
export function customerRow(entry: CustomerDocumentEntry): PartyDocumentRow {
  const day = entry.day || null
  return entry.source === "quote"
    ? quoteRow(entry.row, day)
    : invoiceRow(entry.row, day)
}

/** Documents that move goods show their items and total. */
const GOODS_DOCUMENTS = new Set([
  "sale",
  "sale_return",
  "supplier_purchase",
  "customer_purchase",
  "purchase_return",
])

/** Any document of a party's transaction history as a table row. */
export function activityRow(row: DocumentSummary): PartyDocumentRow {
  const off = cancelled(row)
  const sale = row.doc_type === "sale"
  const payment =
    sale && row.payment_state
      ? paymentStatusPresentation(row.payment_state)
      : null
  return {
    key: `document:${row.id}`,
    source: { kind: "document", row },
    icon: File02Icon,
    number: row.doc_number,
    kind: staffLabel(row.doc_type),
    day: documentDay(row),
    items: GOODS_DOCUMENTS.has(row.doc_type) ? row.item_count : null,
    statusText: off ? "Cancelled" : (payment?.label ?? ""),
    status: off ? (
      CANCELLED
    ) : sale && row.payment_state ? (
      <PaymentStatusBadge state={row.payment_state} />
    ) : null,
    total: GOODS_DOCUMENTS.has(row.doc_type) ? row.total : null,
  }
}

/** Older rows to load under a table, or a failed load to try again. */
export type PartyDocumentsMore = {
  loading: boolean
  failed?: boolean
  onLoad: () => void
}

/** A customer's empty words while older pages may still hold documents. */
export function customerDocumentsEmpty({
  hasMore,
  moreFailed,
}: {
  hasMore: boolean
  moreFailed: boolean
}): string {
  return !hasMore
    ? "No invoices, quotes or orders yet."
    : moreFailed
      ? "Older documents could not be loaded."
      : "Loading"
}

const ACTIVITY_PAGE_SIZE = 20

/**
 * A party's transaction history a page at a time, newest first, each
 * document once. Only a failed first page replaces the table (`failed`);
 * an older page's failure keeps the loaded rows, with a retry under them
 * (`more.failed`). The supplier peek and the register row's unfolded
 * documents share these queries.
 */
export function usePartyActivityRows(partyId: string) {
  const [pageCount, setPageCount] = useState(1)
  const pages = useQueries({
    queries: Array.from({ length: pageCount }, (_, at) => {
      const offset = at * ACTIVITY_PAGE_SIZE
      return {
        queryKey: keys.partyActivity(partyId, offset),
        queryFn: () => fetchPartyActivity(partyId, offset),
      }
    }),
  })
  const first = pages[0]
  const last = pages.at(-1)
  const failed = first?.error && !first.data ? first : undefined
  const moreFailed = pages.find(
    (page, at) => at > 0 && page.error && !page.data
  )
  const seen = new Set<string>()
  const rows = pages
    .flatMap((page) => page.data?.rows ?? [])
    .filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
    .map(activityRow)
  const more: PartyDocumentsMore | null = moreFailed
    ? {
        loading: moreFailed.isFetching,
        failed: true,
        onLoad: () => void moreFailed.refetch(),
      }
    : last?.data?.has_more || (pageCount > 1 && last?.isPending)
      ? {
          loading: Boolean(last?.isPending),
          onLoad: () => setPageCount((count) => count + 1),
        }
      : null
  return {
    rows,
    pending: Boolean(first?.isPending),
    failed,
    more,
  }
}
