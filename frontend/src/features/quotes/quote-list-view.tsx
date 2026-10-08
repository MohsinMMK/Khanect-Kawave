import type { ComponentProps } from "react"
import { LoadMoreRecords } from "@/components/load-more-records"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { QuotePlanningHeader } from "./quote-planning-header"
import { QuotesBrowser } from "./quotes-browser"

/** Planned-sale register: header action, browser and append-only paging. */
export function QuoteListView({
  actionError,
  onNew,
  browser,
  hasMore,
  loadingMore,
  loadMoreFailed,
  onLoadMore,
}: {
  actionError: unknown
  onNew: () => void
  browser: ComponentProps<typeof QuotesBrowser>
  hasMore: boolean
  loadingMore: boolean
  loadMoreFailed: boolean
  onLoadMore: () => void
}) {
  return (
    <>
      <QuotePlanningHeader
        title="Sales planning"
        action={
          <Button
            type="button"
            aria-label="New planned sale"
            size="header-action"
            onClick={onNew}
          >
            <span className="md:hidden">New</span>
            <span className="hidden md:inline">New plan</span>
          </Button>
        }
      />
      {actionError ? (
        <ErrorAlert error={actionError} title="Could not open planned sale" />
      ) : null}
      <QuotesBrowser {...browser} />
      <LoadMoreRecords
        hasMore={hasMore}
        pending={loadingMore}
        onLoad={onLoadMore}
        label="Load more plans"
        pendingLabel="Loading plans…"
      />
      {loadMoreFailed ? (
        <p role="alert" className="text-sm text-destructive">
          More plans could not be loaded. Use Load more plans to retry.
        </p>
      ) : null}
    </>
  )
}
