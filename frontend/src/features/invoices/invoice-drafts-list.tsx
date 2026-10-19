import { useEffect, useState } from "react"
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { registerFooter } from "@/components/records-table-notices"
import { SearchField } from "@/components/search-field"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { RegisterEmpty } from "@/features/money/register-parts"
import {
  discardInvoiceDraft,
  fetchInvoiceDraftPage,
  isInvoiceDraftClosed,
  type InvoiceDraftSummary,
} from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { invoiceDraftLink } from "./invoice-links"

const PAGE_SIZE = 50
const SEARCH_DEBOUNCE_MS = 250

const updatedFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Qatar",
})

function updatedLabel(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : updatedFormat.format(date)
}

/**
 * Open invoice drafts, newest save first: search by customer, reference or
 * creator, cursor paging, and a guarded discard. Owner and accountant see
 * every open draft; a cashier sees only their own (the server decides).
 * A row opens the draft in the invoice editor. The Invoices page passes the
 * search from its shared header and lays the list out in its register
 * section; alone, the list shows its own field.
 */
export function InvoiceDraftsList({
  search: controlledSearch,
  onSearchChange,
}: {
  search?: string
  onSearchChange?: (value: string) => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [ownSearch, setOwnSearch] = useState("")
  const search = controlledSearch ?? ownSearch
  const setSearch = onSearchChange ?? setOwnSearch
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [discarding, setDiscarding] = useState<InvoiceDraftSummary | null>(null)
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      SEARCH_DEBOUNCE_MS
    )
    return () => window.clearTimeout(timer)
  }, [search])

  const drafts = useInfiniteQuery({
    queryKey: keys.invoiceDrafts(JSON.stringify({ search: debouncedSearch })),
    queryFn: ({ pageParam }) =>
      fetchInvoiceDraftPage({
        search: debouncedSearch,
        cursor: pageParam,
        limit: PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  })
  const rows = drafts.data?.pages.flatMap((page) => page.items) ?? []
  const hasMore = Boolean(drafts.hasNextPage)
  const filtered = Boolean(debouncedSearch)

  const discard = useMutation({
    mutationFn: (draft: InvoiceDraftSummary) =>
      discardInvoiceDraft(draft.id, draft.version),
    onSuccess: () => {
      setDiscarding(null)
      toast.success("Draft discarded")
      void queryClient.invalidateQueries({ queryKey: keys.invoiceDraftPages })
    },
    onError: (error) => {
      if (!isInvoiceDraftClosed(error)) return
      setDiscarding(null)
      toast.error("This draft was already saved as an invoice or discarded.")
      void queryClient.invalidateQueries({ queryKey: keys.invoiceDraftPages })
    },
  })

  return (
    <>
      {controlledSearch === undefined ? (
        <div className="no-print pb-4">
          <SearchField
            aria-label="Search drafts"
            placeholder="Find customer, customer reference or staff"
            value={search}
            onValueChange={setSearch}
          />
        </div>
      ) : null}
      <QueryGate
        isPending={drafts.isPending}
        error={rows.length ? null : drafts.error}
        onRetry={() => void drafts.refetch()}
        isRetrying={drafts.isFetching}
        errorTitle="Could not load drafts"
      >
        {rows.length === 0 ? (
          <RegisterEmpty
            icon={Invoice01Icon}
            title={filtered ? "No matching drafts" : "No drafts"}
            description={
              filtered
                ? "Try another customer, customer reference or staff name."
                : "Unfinished invoices save here automatically."
            }
            filtered={filtered}
            onClearFilters={() => setSearch("")}
          />
        ) : (
          <RecordsTable
            density="register"
            dividers={false}
            rows={rows}
            caption="Open invoice drafts, newest save first"
            emptyTitle="No drafts"
            emptyDescription=""
            onRowClick={(draft) => void navigate(invoiceDraftLink(draft.id))}
            columnFit
            pinFirstColumn
            // Draft pages have no server count, so the footer counts the
            // loaded rows while more pages wait.
            footer={registerFooter(
              rows.length,
              { one: "draft", many: "drafts" },
              hasMore
            )}
            columns={[
              {
                id: "customer",
                header: "Customer",
                cell: (draft) => (
                  <span className="flex min-w-0 items-center gap-2">
                    <IconTile size="sm" className="size-6">
                      <HugeiconsIcon
                        icon={Invoice01Icon}
                        aria-hidden="true"
                        className="size-4"
                      />
                    </IconTile>
                    <Link
                      {...invoiceDraftLink(draft.id)}
                      className="font-medium whitespace-nowrap underline-offset-4 hover:underline"
                    >
                      <bdi>{draft.party_name ?? "Walk-in customer"}</bdi>
                    </Link>
                  </span>
                ),
              },
              {
                id: "reference",
                header: "Customer reference",
                cell: (draft) =>
                  draft.customer_reference ? (
                    <bdi>{draft.customer_reference}</bdi>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  ),
              },
              {
                id: "lines",
                header: "Items",
                hideOnMobile: true,
                numeric: true,
                cell: (draft) => draft.line_count,
              },
              {
                id: "gross",
                header: "Estimated total",
                numeric: true,
                cell: (draft) =>
                  draft.estimated_gross ? (
                    <MoneyText value={draft.estimated_gross} />
                  ) : (
                    <span className="text-muted-foreground">Incomplete</span>
                  ),
              },
              {
                id: "created-by",
                header: "Created by",
                hideOnMobile: true,
                cell: (draft) => draft.created_by_name ?? "—",
              },
              {
                id: "updated",
                header: "Updated",
                hideOnMobile: true,
                cell: (draft) => (
                  <time dateTime={draft.updated_at}>
                    {updatedLabel(draft.updated_at)}
                  </time>
                ),
              },
            ]}
            rowActions={(draft) => (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Discard draft for ${draft.party_name ?? "walk-in customer"}`}
                onClick={() => {
                  discard.reset()
                  setDiscarding(draft)
                }}
              >
                Discard
              </Button>
            )}
          />
        )}
        {drafts.isFetchNextPageError ? (
          <ErrorAlert
            error={drafts.error}
            title="More drafts unavailable"
            onRetry={() => void drafts.fetchNextPage()}
          />
        ) : (
          <LoadMoreRecords
            hasMore={hasMore}
            pending={drafts.isFetchingNextPage}
            onLoad={() => void drafts.fetchNextPage()}
            label="Load more drafts"
            pendingLabel="Loading drafts…"
          />
        )}
      </QueryGate>
      <AlertDialog
        open={discarding !== null}
        onOpenChange={(open) => {
          if (!open && !discard.isPending) setDiscarding(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              {discarding?.party_name ?? "Walk-in customer"}
              {discarding?.customer_reference
                ? ` · ${discarding.customer_reference}`
                : ""}
              . The draft leaves the list for everyone. No invoice has been
              saved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {discard.error && !isInvoiceDraftClosed(discard.error) ? (
            <ErrorAlert error={discard.error} title="Draft not discarded" />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={discard.isPending}>
              Keep draft
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={discard.isPending || !discarding}
              onClick={() => {
                if (discarding) discard.mutate(discarding)
              }}
            >
              {discard.isPending ? "Discarding…" : "Discard draft"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
