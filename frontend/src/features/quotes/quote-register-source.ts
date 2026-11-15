import type { QueryClient } from "@tanstack/react-query"

import { fetchSalesWorkPage, fetchSalesWorkSummary } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type {
  SalesWorkKind,
  SalesWorkStage,
  SalesWorkTotals,
} from "@/lib/types"

import type { QuoteRegisterQuery } from "./quote-register-query"

/** The server query of a quote register view (search, filters, sort). */
export type QuoteQuery = Omit<QuoteRegisterQuery, "limit">

/** Server stages that are lifecycle states, with their summary bucket. */
const LIFECYCLE_BUCKETS: Partial<
  Record<SalesWorkStage, keyof SalesWorkTotals>
> = {
  draft: "draft",
  issued: "issued",
  accepted: "accepted",
  partially_fulfilled: "partially_fulfilled",
  fulfilled: "fulfilled",
  cancelled: "cancelled",
}

/** The summary bucket that counts a server stage, when there is one. */
const STAGE_BUCKETS: Partial<Record<SalesWorkStage, keyof SalesWorkTotals>> = {
  ...LIFECYCLE_BUCKETS,
  declined: "declined",
  expired: "expired",
  expiring: "expiring_soon",
}

/** Every record the search and type match, or those of one stage. */
function totalCount(
  totals: SalesWorkTotals | undefined,
  stage: SalesWorkStage | undefined
): number | undefined {
  if (!totals) return undefined
  if (!stage) {
    return Object.values(LIFECYCLE_BUCKETS).reduce(
      (sum, bucket) => sum + totals[bucket].count,
      0
    )
  }
  const bucket = STAGE_BUCKETS[stage]
  return bucket ? totals[bucket].count : undefined
}

/** The cache key of one quote query at one page size. */
export function quotePagesKey(query: QuoteQuery, limit: number) {
  return keys.salesWorkPages(
    JSON.stringify({ register: "quotes", ...query, limit })
  )
}

/**
 * One offset page of quotes. The first page also reads the stage totals
 * for the search and type, so the register and each board lane count all
 * their records; the rows stay under `items` for the record's cached row.
 */
export async function fetchQuotePage(
  queryClient: QueryClient,
  query: QuoteQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  const [page, totals] = await Promise.all([
    fetchSalesWorkPage(
      {
        search: query.settledSearch || undefined,
        kind: query.kind,
        stage: query.stage,
        sort: query.sort,
        offset,
        limit,
        cp_filters: query.cpFilters,
        cp_sort: query.cpSort,
      },
      signal
    ),
    // The totals count by search and type only, so a view narrowed by the
    // shop's own properties counts its loaded rows instead.
    offset === 0 && !query.cpFilters.length
      ? quoteTotals(queryClient, query.settledSearch, query.kind).catch(
          () => undefined
        )
      : undefined,
  ])
  return { ...page, rows: page.items, total: totalCount(totals, query.stage) }
}

function quoteTotals(
  queryClient: QueryClient,
  settledSearch: string,
  kind: SalesWorkKind | undefined
) {
  return queryClient.fetchQuery({
    queryKey: keys.salesWorkSummary(JSON.stringify({ settledSearch, kind })),
    queryFn: ({ signal }) =>
      fetchSalesWorkSummary(
        { search: settledSearch || undefined, kind },
        signal
      ),
  })
}

/**
 * A status lane's query: without a Stage filter every status is a lane of
 * its own; a lifecycle stage shows only its lane, and a follow-up stage
 * (waiting, expiring, declined, expired) narrows the Sent lane.
 */
export function quoteStatusLane(
  query: QuoteQuery,
  status: SalesWorkStage
): QuoteQuery | null {
  if (!query.stage) return { ...query, stage: status }
  const shows =
    query.stage in LIFECYCLE_BUCKETS
      ? query.stage === status
      : status === "issued"
  return shows ? query : null
}

/** A type lane's query, or null when the Type filter leaves it out. */
export function quoteTypeLane(
  query: QuoteQuery,
  kind: SalesWorkKind
): QuoteQuery | null {
  return !query.kind || query.kind === kind ? { ...query, kind } : null
}
