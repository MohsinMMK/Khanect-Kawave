import { formatShop } from "@/lib/qatar"
import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { SearchField } from "@/components/search-field"
import { SettlingRows } from "@/components/settling-rows"
import { TablePager } from "@/components/table-pager"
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
import { Button, buttonVariants } from "@/components/ui/button"
import { RegisterEmpty } from "@/components/register-empty"
import {
  discardInvoiceDraft,
  fetchInvoiceDraftPage,
  isInvoiceDraftClosed,
  type InvoiceDraftSummary,
} from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"
import { useCursorPages, useTablePageSize } from "@/lib/register-state"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { invoiceDraftLink } from "./invoice-links"

const SEARCH_DEBOUNCE_MS = 250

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

  const size = useTablePageSize("kawave.invoice-drafts.page-size")
  const { area } = size
  const {
    query: drafts,
    error: draftsError,
    rows,
    settling,
    pager,
  } = useCursorPages<InvoiceDraftSummary>({
    queryKey: keys.invoiceDrafts(JSON.stringify({ search: debouncedSearch })),
    size,
    label: "Draft pages",
    fetchPage: (cursor, limit) =>
      fetchInvoiceDraftPage({
        search: debouncedSearch,
        cursor,
        limit,
      }).then((page) => ({ ...page, rows: page.items })),
  })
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
    <div ref={area} className="flex flex-col">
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
        error={draftsError}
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
          <SettlingRows settling={settling}>
            <RecordsTable
              density="register"
              rows={rows}
              caption="Open invoice drafts, newest save first"
              onRowClick={(draft) => void navigate(invoiceDraftLink(draft.id))}
              columnFit
              pinFirstColumn
              pager={<TablePager {...pager} />}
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
                        className={buttonVariants({
                          variant: "link",
                          size: "text-link",
                        })}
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
                      {formatShop(draft.updated_at)}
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
          </SettlingRows>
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
    </div>
  )
}
