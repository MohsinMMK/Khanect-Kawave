import { useInfiniteQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  FileDollarIcon,
  Invoice01Icon,
  ReturnRequestIcon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

import {
  PaymentStatusBadge,
  QuoteStatusBadge,
} from "@/components/document-status-badges"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import { Item } from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { formatBusinessDate } from "@/lib/qatar"
import { kindLabel } from "@/features/quotes/quote-lines"
import { quoteExpired } from "@/features/quotes/quotes-filters"
import { fetchPartyActivity, fetchSalesWorkPage } from "@/lib/api"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { uniquePageRows, uniqueRows } from "@/lib/register-state"
import type { DocumentSummary, SalesWorkSummary } from "@/lib/types"

const PAGE_SIZE = 20

/** Customer-facing invoice documents; payments live on Balance and Account. */
const INVOICE_TYPES = new Set(["sale", "sale_return"])

type Entry =
  | {
      source: "invoice"
      id: string
      day: string
      at: string
      row: DocumentSummary
    }
  | {
      source: "quote"
      id: string
      day: string
      at: string
      row: SalesWorkSummary
    }

function invoiceEntry(row: DocumentSummary): Entry {
  const at = row.posted_at ?? ""
  return {
    source: "invoice",
    id: row.id,
    day: row.transaction_date ?? at.slice(0, 10),
    at,
    row,
  }
}

function quoteEntry(row: SalesWorkSummary): Entry {
  return {
    source: "quote",
    id: row.id,
    day: row.created_at.slice(0, 10),
    at: row.created_at,
    row,
  }
}

function newestFirst(a: Entry, b: Entry) {
  if (a.day !== b.day) return a.day < b.day ? 1 : -1
  return a.at < b.at ? 1 : a.at > b.at ? -1 : 0
}

/**
 * A customer's invoices and returns with their quotes and sales orders,
 * newest first, each marked with what it is. Both lists load a page at a
 * time; while one still has older pages, only rows at least as new as its
 * oldest loaded row show, so the merged order never skips a document.
 */
export function CustomerDocuments({
  partyId,
  onOpenInvoice,
  onOpenQuote,
}: {
  partyId: string
  onOpenInvoice: (row: DocumentSummary) => void
  onOpenQuote: (row: SalesWorkSummary) => void
}) {
  const invoices = useInfiniteQuery({
    queryKey: keys.partyDocumentPages(partyId),
    queryFn: ({ pageParam }) => fetchPartyActivity(partyId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.has_more ? pages.length * PAGE_SIZE : undefined,
  })
  const quotes = useInfiniteQuery({
    queryKey: keys.partySalesWorkPages(partyId),
    queryFn: ({ pageParam, signal }) =>
      fetchSalesWorkPage(
        { partyId, sort: "date_desc", offset: pageParam, limit: PAGE_SIZE },
        signal
      ),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.has_more ? pages.length * PAGE_SIZE : undefined,
  })

  const sources = [
    {
      query: invoices,
      entries: uniquePageRows(invoices.data?.pages)
        .filter((row) => INVOICE_TYPES.has(row.doc_type))
        .map(invoiceEntry),
      // The oldest loaded row of any type bounds what is complete.
      oldest: invoices.data?.pages.at(-1)?.rows.at(-1),
    },
    {
      query: quotes,
      entries: uniqueRows(
        (quotes.data?.pages ?? []).flatMap((page) => page.items)
      )
        .filter((row) => row.kind !== "held_cart")
        .map(quoteEntry),
      oldest: quotes.data?.pages.at(-1)?.items.at(-1),
    },
  ]

  // Rows older than a list's unloaded pages wait until those pages load.
  const cutoffs = sources.flatMap((source) => {
    if (!source.query.hasNextPage || !source.oldest) return []
    const oldest =
      "doc_type" in source.oldest
        ? invoiceEntry(source.oldest)
        : quoteEntry(source.oldest)
    return [oldest.day]
  })
  const cutoff = cutoffs.length ? cutoffs.sort().at(-1) : undefined
  const entries = sources
    .flatMap((source) => source.entries)
    .filter((entry) => !cutoff || entry.day >= cutoff)
    .sort(newestFirst)

  const pending = sources.some((source) => source.query.isPending)
  const failed = sources.find((source) => source.query.error)?.query
  const hasMore = sources.some((source) => source.query.hasNextPage)
  const loadingMore = sources.some((source) => source.query.isFetchingNextPage)
  return (
    <section aria-label="Documents" className="flex min-w-0 flex-col gap-3">
      <QueryGate
        isPending={pending}
        error={failed?.error ?? null}
        onRetry={() => void failed?.refetch()}
        isRetrying={failed?.isFetching ?? false}
        recovery="Documents could not be loaded. Check the connection and try again."
      >
        {entries.length ? (
          <RecordPanel render={<ul />} divided>
            {entries.map((entry) => (
              <li key={`${entry.source}-${entry.id}`}>
                {entry.source === "quote" ? (
                  <Item
                    render={<button type="button" />}
                    variant="list-row"
                    size="row"
                    interactive="button"
                    onClick={() => onOpenQuote(entry.row)}
                  >
                    <QuoteRow row={entry.row} />
                  </Item>
                ) : entry.row.doc_type === "sale" ? (
                  <Item
                    render={<button type="button" />}
                    variant="list-row"
                    size="row"
                    interactive="button"
                    onClick={() => onOpenInvoice(entry.row)}
                  >
                    <InvoiceRow row={entry.row} />
                  </Item>
                ) : (
                  <Item
                    render={
                      <Link
                        to="/documents/$documentId"
                        params={{ documentId: entry.row.id }}
                      />
                    }
                    variant="list-row"
                    size="row"
                    interactive="button"
                  >
                    <InvoiceRow row={entry.row} />
                  </Item>
                )}
              </li>
            ))}
          </RecordPanel>
        ) : hasMore ? null : (
          <Empty variant="compact">
            <EmptyHeader>
              <EmptyDescription>
                No invoices, quotes or orders yet.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {hasMore ? (
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={loadingMore}
              onClick={() => {
                for (const source of sources) {
                  if (source.query.hasNextPage)
                    void source.query.fetchNextPage()
                }
              }}
            >
              {loadingMore ? "Loading" : "Show older"}
            </Button>
          </div>
        ) : null}
      </QueryGate>
    </section>
  )
}

function RowText({
  icon,
  number,
  kind,
  date,
  items,
}: {
  icon: IconSvgElement
  number: string
  kind: string
  date: string
  items: number
}) {
  return (
    <>
      <HugeiconsIcon
        icon={icon}
        aria-hidden="true"
        className="shrink-0 text-foreground/65"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          <span className="sr-only">{kind} </span>
          <bdi>{number}</bdi>
        </span>
        <span className="mt-0.5 block truncate text-xs text-foreground/65">
          <span aria-hidden="true">{kind} · </span>
          {date} · {items === 1 ? "1 item" : `${items} items`}
        </span>
      </span>
    </>
  )
}

function InvoiceRow({ row }: { row: DocumentSummary }) {
  const cancelled = row.status === "reversed" || row.reversed
  const isReturn = row.doc_type === "sale_return"
  return (
    <>
      <RowText
        icon={isReturn ? ReturnRequestIcon : Invoice01Icon}
        number={row.doc_number}
        kind={isReturn ? "Return" : "Invoice"}
        date={
          row.transaction_date
            ? formatBusinessDate(row.transaction_date)
            : formatPostedOn(row.posted_at)
        }
        items={row.item_count}
      />
      <span className="flex shrink-0 items-center gap-2">
        {cancelled ? (
          <span className="text-xs text-foreground/65">Cancelled</span>
        ) : row.doc_type === "sale" ? (
          <PaymentStatusBadge state={row.payment_state} />
        ) : null}
        <span className="font-medium tabular-nums">
          <MoneyText value={row.total} />
        </span>
      </span>
    </>
  )
}

function QuoteRow({ row }: { row: SalesWorkSummary }) {
  return (
    <>
      <RowText
        icon={row.kind === "quotation" ? FileDollarIcon : ShoppingBag01Icon}
        number={row.work_number}
        kind={kindLabel(row.kind)}
        date={formatPostedOn(row.created_at)}
        items={row.line_count}
      />
      <span className="flex shrink-0 items-center gap-2">
        <QuoteStatusBadge
          status={row.status}
          revisionState={row.quote_state}
          expired={quoteExpired(row)}
        />
        <span className="font-medium tabular-nums">
          <MoneyText value={row.total} />
        </span>
      </span>
    </>
  )
}
