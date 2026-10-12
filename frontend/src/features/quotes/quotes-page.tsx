import { useEffect, useMemo, useRef, useState } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { LoadMoreRecords } from "@/components/load-more-records"
import { buttonVariants } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { fetchSalesWorkPage } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { SalesWorkPage } from "@/lib/types"
import { useDuplicateQuote } from "./quote-duplicate"
import { QuotesBrowser } from "./quotes-browser"
import type { QuotesSearch } from "./quote-search"

/**
 * `/quotes`: quotations, sales orders and held carts in one register. Search,
 * type, stage and view live in the URL (defaults omitted); rows open the
 * record at `/quotes/$workId`.
 */
export function QuotesPage({
  search,
  onSearchChange,
}: {
  search: QuotesSearch
  /** Writes changed filters to the URL, replacing history. */
  onSearchChange: (patch: Partial<QuotesSearch>) => void
}) {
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
  // Adopt a query changed from outside the page, such as plain /quotes.
  const [previousUrlQuery, setPreviousUrlQuery] = useState(urlQuery)
  if (previousUrlQuery !== urlQuery) {
    setPreviousUrlQuery(urlQuery)
    if (urlQuery.trim() !== text.trim()) setText(urlQuery)
  }

  const duplicate = useDuplicateQuote()
  const settledSearch = urlQuery.trim()
  const kind = search.type ?? "all"
  const stage = search.stage ?? "all"
  const work = useInfiniteQuery({
    queryKey: keys.salesWorkPages(`${settledSearch}|${kind}|${stage}`),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: SalesWorkPage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchSalesWorkPage({
        search: settledSearch || undefined,
        kind: kind === "all" ? undefined : kind,
        stage: stage === "all" ? undefined : stage,
        cursor: pageParam,
      }),
  })
  const items = useMemo(
    () => work.data?.pages.flatMap((page: SalesWorkPage) => page.items) ?? [],
    [work.data]
  )

  return (
    <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-col gap-6 sm:min-h-[calc(100dvh-4rem)]">
      <CenteredWorkspaceHeader
        title="Quotes"
        leading={<SidebarTrigger className="relative z-10 size-11 shrink-0" />}
        trailing={
          <div className="relative z-10 ms-auto shrink-0">
            <Link
              to="/quotes/new"
              search={{}}
              aria-label="New quote"
              className={buttonVariants({ size: "header-action" })}
            >
              <span className="md:hidden">New</span>
              <span className="hidden md:inline">New quote</span>
            </Link>
          </div>
        }
      />
      <QuotesBrowser
        items={items}
        pending={work.isPending || text.trim() !== settledSearch}
        error={work.isFetchNextPageError ? null : work.error}
        onRetry={() => void work.refetch()}
        planningView={search.view ?? "table"}
        onPlanningViewChange={(view) =>
          onSearchChange({ view: view === "board" ? "board" : undefined })
        }
        search={text}
        onSearchChange={setText}
        kindFilter={kind}
        onKindFilterChange={(next) =>
          onSearchChange({ type: next === "all" ? undefined : next })
        }
        stageFilter={stage}
        onStageFilterChange={(next) =>
          onSearchChange({ stage: next === "all" ? undefined : next })
        }
        onDuplicate={duplicate.duplicate}
        duplicating={duplicate.pending}
      />
      <LoadMoreRecords
        hasMore={Boolean(work.hasNextPage)}
        pending={work.isFetchingNextPage}
        onLoad={() => void work.fetchNextPage()}
        label="Load more quotes"
        pendingLabel="Loading quotes…"
      />
      {work.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More quotes could not be loaded. Use Load more quotes to retry.
        </p>
      ) : null}
    </div>
  )
}
