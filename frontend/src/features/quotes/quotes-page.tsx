import { useEffect, useMemo, useRef, useState } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { LoadMoreRecords } from "@/components/load-more-records"
import { Field, FieldLabel } from "@/components/ui/field"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
} from "@/components/workspace-toolbar"
import { fetchSalesWorkPage } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { SalesWorkPage } from "@/lib/types"
import { useDuplicateQuote } from "./quote-duplicate"
import { QuotesBrowser } from "./quotes-browser"
import {
  STAGE_OPTIONS,
  TYPE_OPTIONS,
  type PlanningView,
} from "./quotes-filters"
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
  const view: PlanningView = search.view ?? "table"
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

  const stageLabel = STAGE_OPTIONS.find((option) => option.value === stage)
  const typeLabel = TYPE_OPTIONS.find((option) => option.value === kind)
  const chips: WorkspaceToolbarChip[] = [
    stage !== "all" && stageLabel
      ? {
          key: "stage",
          kind: "Stage",
          label: stageLabel.label,
          clearLabel: "Clear stage filter",
          onClear: () => onSearchChange({ stage: undefined }),
        }
      : null,
    kind !== "all" && typeLabel
      ? {
          key: "type",
          kind: "Type",
          label: typeLabel.label,
          clearLabel: "Clear type filter",
          onClear: () => onSearchChange({ type: undefined }),
        }
      : null,
  ].filter((chip) => chip !== null)

  return (
    <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-col gap-6 sm:min-h-[calc(100dvh-4rem)]">
      <Tabs
        value={view}
        onValueChange={(next) =>
          onSearchChange({ view: next === "board" ? "board" : undefined })
        }
        className="flex-1"
      >
        <WorkspaceToolbar
          title="Quotes"
          view={
            <TabsList variant="toolbar" aria-label="Quotes view">
              <TabsTrigger value="table">Table</TabsTrigger>
              <TabsTrigger value="board">Board</TabsTrigger>
            </TabsList>
          }
          search={{
            id: "quotes-search",
            label: "Search quotes",
            placeholder: "Search numbers or customers",
            value: text,
            onValueChange: setText,
          }}
          filters={{
            appliedCount: (stage !== "all" ? 1 : 0) + (kind !== "all" ? 1 : 0),
            onClear: () =>
              onSearchChange({ stage: undefined, type: undefined }),
            children: (
              <>
                <Field>
                  <FieldLabel htmlFor="quotes-stage-filter">Stage</FieldLabel>
                  <AppSelect
                    id="quotes-stage-filter"
                    placeholder="All stages"
                    clearLabel="All stages"
                    value={stage === "all" ? "" : stage}
                    onChange={(value) => {
                      const next = STAGE_OPTIONS.find(
                        (option) => option.value === value
                      )
                      onSearchChange({ stage: next ? next.value : undefined })
                    }}
                    options={[...STAGE_OPTIONS]}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="quotes-type-filter">Type</FieldLabel>
                  <AppSelect
                    id="quotes-type-filter"
                    placeholder="All types"
                    clearLabel="All types"
                    value={kind === "all" ? "" : kind}
                    onChange={(value) => {
                      const next = TYPE_OPTIONS.find(
                        (option) => option.value === value
                      )
                      onSearchChange({ type: next ? next.value : undefined })
                    }}
                    options={[...TYPE_OPTIONS]}
                  />
                </Field>
              </>
            ),
          }}
          chips={chips}
          primaryAction={{
            label: "New quote",
            shortLabel: "New",
            render: <Link to="/quotes/new" search={{}} />,
          }}
        />
        <QuotesBrowser
          items={items}
          pending={work.isPending || text.trim() !== settledSearch}
          error={work.isFetchNextPageError ? null : work.error}
          onRetry={() => void work.refetch()}
          planningView={view}
          search={text}
          kindFilter={kind}
          stageFilter={stage}
          onClearFilters={() => {
            setText("")
            onSearchChange({ q: undefined, type: undefined, stage: undefined })
          }}
          onDuplicate={duplicate.duplicate}
          duplicating={duplicate.pending}
        />
      </Tabs>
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
