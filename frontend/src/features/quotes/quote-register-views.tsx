import type { ReactNode } from "react"
import { Board, BoardCard, BoardColumn } from "@/components/board-column"
import { MoneyText } from "@/components/money-text"
import { StatusDotMark } from "@/components/register-cells"
import {
  RegisterCards,
  RegisterCount,
  RegisterShortList,
  RegisterSplitBar,
} from "@/components/register-summary-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item } from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionTitle } from "@/components/workspace-heading"
import { formatMoney } from "@/lib/money"
import type {
  SalesWorkBucket,
  SalesWorkSort,
  SalesWorkStage,
  SalesWorkSummary,
  SalesWorkTotals,
} from "@/lib/types"
import { QuoteStatusDot } from "@/features/sales-documents/document-status-dots"
import { kindLabel } from "./quote-lines"
import {
  useQuotePage,
  useQuotePages,
  type QuoteRegisterQuery,
} from "./quote-register-query"
import { useTablePageSize } from "@/lib/register-state"
import {
  QUOTE_BOARD_STAGES,
  quoteExpired,
  quoteStageDefinition,
  salesWorkPartyName,
  type QuoteStage,
} from "./quotes-filters"
import { formatShopDay } from "@/lib/qatar"

export type QuoteViewProps = {
  query: Omit<QuoteRegisterQuery, "stage" | "limit">
  /** The Stage filter from the URL, if any. */
  stage: QuoteStage | undefined
  totals: SalesWorkTotals | undefined
  selectedId: string | undefined
  onOpen: (row: SalesWorkSummary) => void
  /** A table heading chose this order (List view). */
  onSortChange?: (sort: SalesWorkSort) => void
  /** The List and Cards page, from 1 (kept in the URL). */
  page: number
  onPageChange: (page: number) => void
}

/** Validity or last change, the date a card shows under its amount. */
function cardDate(row: SalesWorkSummary, expired: boolean): string {
  if (row.status === "issued" && row.expires_at)
    return `${expired ? "Expired" : "Valid until"} ${formatShopDay(row.expires_at)}`
  return formatShopDay(row.updated_at)
}

/** One quote as a card: board columns and the Cards view. */
function QuoteCard({
  row,
  onOpen,
  selected,
}: {
  row: SalesWorkSummary
  onOpen: (row: SalesWorkSummary) => void
  selected: boolean
}) {
  const expired = quoteExpired(row)
  return (
    <BoardCard
      aria-label={`Show ${row.work_number}, ${kindLabel(row.kind)} for ${salesWorkPartyName(row)}`}
      aria-pressed={selected}
      onClick={() => onOpen(row)}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <bdi className="font-medium break-all">{row.work_number}</bdi>
        <QuoteStatusDot
          status={row.status}
          revisionState={row.quote_state}
          expired={expired}
        />
      </span>
      <bdi dir="auto" className="max-w-full truncate text-foreground/75">
        {salesWorkPartyName(row)}
      </bdi>
      <span className="text-xs text-foreground/70">
        {kindLabel(row.kind)} · {row.line_count}{" "}
        {row.line_count === 1 ? "item" : "items"}
      </span>
      <span className="mt-auto flex w-full flex-wrap items-end justify-between gap-x-2 gap-y-1">
        <span className="font-medium whitespace-nowrap tabular-nums">
          <MoneyText value={row.total} />
        </span>
        <span className="text-xs whitespace-nowrap text-foreground/70">
          {cardDate(row, expired)}
        </span>
      </span>
    </BoardCard>
  )
}

/**
 * Board: one column per lifecycle stage, from draft to invoiced, each
 * loading its own pages in the chosen order. A Stage filter keeps only its
 * column; Waiting, Expiring, Declined and Expired show the sent quotes they
 * narrow.
 */
export function QuoteBoardView(props: QuoteViewProps) {
  const filtered = props.stage ? quoteStageDefinition(props.stage) : undefined
  const columns = filtered ? [filtered] : QUOTE_BOARD_STAGES
  return (
    <Board aria-label="Quote board">
      {columns.map((stage) => (
        <StageBoardColumn
          key={stage.value}
          label={stage.label}
          server={stage.server}
          {...props}
        />
      ))}
    </Board>
  )
}

function StageBoardColumn({
  label,
  server,
  query,
  totals,
  selectedId,
  onOpen,
}: QuoteViewProps & {
  label: string
  server: SalesWorkStage
}) {
  const { pages, rows, hasMore } = useQuotePages({
    ...query,
    stage: server,
    limit: 20,
  })
  // `expiring` lists exactly the quotes the `expiring_soon` total counts.
  const bucketKey = server === "expiring" ? "expiring_soon" : server
  const bucket = totals?.[bucketKey as keyof SalesWorkTotals]
  return (
    <BoardColumn
      aria-label={`${label} quotes`}
      title={label}
      count={
        <RegisterCount
          total={bucket && { count: bucket.count, amount: bucket.total }}
          loaded={rows.length}
          hasMore={hasMore}
        />
      }
      pages={pages}
      rows={rows}
      hasMore={hasMore}
      empty="Nothing at this stage."
      renderCard={(row) => (
        <QuoteCard row={row} onOpen={onOpen} selected={selectedId === row.id} />
      )}
    />
  )
}

/** Cards: the filtered list as a grid of cards. */
export function QuoteCardsView({
  query,
  stage,
  selectedId,
  onOpen,
  empty,
  page,
  onPageChange,
}: QuoteViewProps & { empty: ReactNode }) {
  const size = useTablePageSize("kawave.quotes.cards.page-size", 25)
  const register = useQuotePage(
    {
      ...query,
      stage: stage ? quoteStageDefinition(stage).server : undefined,
    },
    { page, onPageChange, size }
  )
  return (
    <RegisterCards
      label="Quote cards"
      register={register}
      empty={empty}
      renderCard={(row) => (
        <QuoteCard row={row} onOpen={onOpen} selected={selectedId === row.id} />
      )}
      recovery="Quotes could not be loaded. Check the connection and try again."
    />
  )
}

/** Overview cards: each opens the List filtered to its stage. */
const SUMMARY_CARDS: readonly {
  stage: QuoteStage
  bucket: keyof SalesWorkTotals
  label: string
}[] = [
  { stage: "draft", bucket: "draft", label: "Draft" },
  { stage: "issued", bucket: "issued", label: "Sent" },
  { stage: "accepted", bucket: "accepted", label: "Accepted" },
  { stage: "closed", bucket: "fulfilled", label: "Invoiced" },
]

/** Overview follow-ups: sent quotes that need a word with the customer. */
const FOLLOW_UPS: readonly {
  stage: QuoteStage
  bucket: keyof SalesWorkTotals
  label: string
  caption: string
}[] = [
  {
    stage: "expiring",
    bucket: "expiring_soon",
    label: "Expiring this week",
    caption: "sent quotes that end within 7 days",
  },
  {
    stage: "expired",
    bucket: "expired",
    label: "Expired",
    caption: "need a new revision before they can be accepted",
  },
  {
    stage: "declined",
    bucket: "declined",
    label: "Declined",
    caption: "turned down by the customer",
  },
]

function countText(count: number) {
  return `${count} ${count === 1 ? "record" : "records"}`
}

/**
 * Overview: server totals per stage (each opens the List filtered to it),
 * the split by stage, the follow-ups, what waits on the customer and the
 * latest changes.
 */
export function QuoteOverview({
  query,
  totals,
  totalsPending,
  totalsError,
  onRetryTotals,
  selectedId,
  onOpen,
  onShowStage,
}: QuoteViewProps & {
  totalsPending: boolean
  totalsError: boolean
  onRetryTotals: () => void
  onShowStage: (stage: QuoteStage) => void
}) {
  const { sort: _sort, ...unsorted } = query
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section
        aria-label="Quote totals"
        className="flex min-w-0 flex-col gap-2"
      >
        <div className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          {SUMMARY_CARDS.map((card) => (
            <Button
              key={card.stage}
              type="button"
              variant="summary-card"
              size="summary-card"
              aria-label={`${card.label} quotes`}
              aria-describedby={`quote-summary-${card.stage}`}
              onClick={() => onShowStage(card.stage)}
            >
              <span className="text-sm font-medium">{card.label}</span>
              <span
                id={`quote-summary-${card.stage}`}
                className="flex min-w-0 flex-col gap-1"
              >
                <SummaryValue
                  bucket={totals?.[card.bucket]}
                  pending={totalsPending}
                />
              </span>
            </Button>
          ))}
        </div>
        {totalsError ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            Totals could not be loaded; the lists below are unaffected.
            <Button
              type="button"
              variant="link"
              size="text-link"
              onClick={onRetryTotals}
            >
              Retry totals
            </Button>
          </p>
        ) : totals ? (
          <p className="text-xs text-muted-foreground">
            Totals for every date
            {query.settledSearch ? " matching the search" : ""}. Cancelled
            records are not counted in the cards.
          </p>
        ) : null}
      </section>
      {totals ? <StageSplit totals={totals} /> : null}
      {totals ? <FollowUps totals={totals} onShowStage={onShowStage} /> : null}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <QuoteShortList
          title="Waiting on the customer"
          query={unsorted}
          stage="waiting"
          sort="expires_asc"
          empty="No sent quotes are waiting."
          selectedId={selectedId}
          onOpen={onOpen}
        />
        <QuoteShortList
          title="Latest"
          query={unsorted}
          stage={undefined}
          sort="date_desc"
          empty="No quotes yet."
          selectedId={selectedId}
          onOpen={onOpen}
        />
      </div>
    </div>
  )
}

function SummaryValue({
  bucket,
  pending,
}: {
  bucket: SalesWorkBucket | undefined
  pending: boolean
}) {
  if (pending)
    return (
      <>
        <Skeleton className="h-5 w-full max-w-24" />
        <span className="sr-only">Loading total</span>
        <Skeleton className="h-3 w-14" />
      </>
    )
  if (!bucket)
    return <span className="text-sm text-muted-foreground">Unavailable</span>
  return (
    <>
      <span className="sr-only">
        {`${formatMoney(bucket.total)}, ${countText(bucket.count)}`}
      </span>
      <span aria-hidden="true" className="text-sm break-words">
        <MoneyText value={bucket.total} />
      </span>
      <span aria-hidden="true" className="text-xs text-muted-foreground">
        {countText(bucket.count)}
      </span>
    </>
  )
}

/** Sent quotes to chase: expiring soon, expired and declined. */
function FollowUps({
  totals,
  onShowStage,
}: {
  totals: SalesWorkTotals
  onShowStage: (stage: QuoteStage) => void
}) {
  return (
    <RecordPanel
      render={<section />}
      aria-label="Follow-ups"
      padding="default"
      spacing="compact"
      className="flex flex-col"
    >
      <SectionTitle size="sm">Follow-ups</SectionTitle>
      <ul className="flex flex-col divide-y divide-border">
        {FOLLOW_UPS.map((item) => {
          const bucket = totals[item.bucket]
          return (
            <li key={item.bucket}>
              <Item
                render={<button type="button" disabled={bucket.count === 0} />}
                variant="list-row"
                size="row-flush"
                interactive="text"
                className="justify-between"
                onClick={() => onShowStage(item.stage)}
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex items-center gap-2 font-medium">
                    {item.label}
                    <Badge variant="outline">{bucket.count}</Badge>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {bucket.count === 0 ? "None right now" : item.caption}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  <MoneyText value={bucket.total} />
                </span>
              </Item>
            </li>
          )
        })}
      </ul>
    </RecordPanel>
  )
}

const SPLIT: readonly {
  bucket: keyof SalesWorkTotals
  label: string
  fill: string
}[] = [
  { bucket: "draft", label: "Draft", fill: "bg-muted-foreground/40" },
  { bucket: "issued", label: "Sent", fill: "bg-primary/60" },
  { bucket: "accepted", label: "Accepted", fill: "bg-primary" },
  {
    bucket: "partially_fulfilled",
    label: "Partly invoiced",
    fill: "bg-warning",
  },
  { bucket: "fulfilled", label: "Invoiced", fill: "bg-success" },
]

/** Overview split: how many records sit at each stage, from the totals. */
function StageSplit({ totals }: { totals: SalesWorkTotals }) {
  return (
    <RegisterSplitBar
      label="Quotes by stage"
      title="Stages"
      unit={{ one: "record", many: "records" }}
      columns={5}
      parts={SPLIT.map((part) => ({
        key: part.bucket,
        label: part.label,
        count: totals[part.bucket].count,
        fill: part.fill,
        mark: <StatusDotMark fill={part.fill} />,
      }))}
    />
  )
}

/**
 * Overview "Waiting on the customer": the five sent quotes still pending and
 * not expired (declined ones left out) that end first,
 * and "Latest": the five most recently changed records.
 */
function QuoteShortList({
  title,
  query,
  stage,
  sort,
  empty,
  selectedId,
  onOpen,
}: {
  title: string
  query: Omit<QuoteRegisterQuery, "stage" | "limit" | "sort">
  stage: QuoteRegisterQuery["stage"]
  sort: SalesWorkSort
  empty: string
  selectedId: string | undefined
  onOpen: (row: SalesWorkSummary) => void
}) {
  const { pages, rows } = useQuotePages({ ...query, stage, sort, limit: 5 })
  return (
    <RegisterShortList
      title={title}
      pages={pages}
      rows={rows}
      empty={empty}
      selectedId={selectedId}
      onOpen={onOpen}
      describe={(row) => {
        const expired = quoteExpired(row)
        return {
          number: row.work_number,
          status: (
            <QuoteStatusDot
              status={row.status}
              revisionState={row.quote_state}
              expired={expired}
            />
          ),
          detail: `${salesWorkPartyName(row)} · ${cardDate(row, expired)}`,
          amount: row.total,
        }
      }}
    />
  )
}
