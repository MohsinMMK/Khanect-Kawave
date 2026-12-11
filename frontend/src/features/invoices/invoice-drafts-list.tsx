import { useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { Delete02Icon, Invoice01Icon } from "@hugeicons/core-free-icons"

import {
  viewRules,
  type DatabaseRowDetail,
} from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { DatabaseSelectionAction } from "@/components/database/database-selection-bar"
import { ErrorAlert } from "@/components/query-state"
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
import {
  discardInvoiceDraft,
  isInvoiceDraftClosed,
  type InvoiceDraftSummary,
} from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import {
  DEFAULT_INVOICE_DRAFT_VIEWS,
  INVOICE_DRAFT_VIEWS_STORAGE_KEY,
  invoiceDraftColumns,
  invoiceDraftFace,
  invoiceDraftFilters,
  invoiceDraftRowLabel,
} from "./invoice-drafts-database"
import {
  fetchInvoiceDrafts,
  invoiceDraftPagesKey,
  invoiceDraftQueryOf,
} from "./invoice-drafts-source"
import { invoiceDraftLink, newInvoiceLink } from "./invoice-links"
import { useInvoiceMoreActions } from "./invoice-more-actions"
import type { InvoiceRegisterSummary } from "./invoice-register-tabs"
import { InvoiceDraftLinesDetail } from "./invoice-row-details"

const draftId = (row: InvoiceDraftSummary) => row.id
/** A draft row unfolds to its lines. */
const INVOICE_DRAFT_LINES_DETAIL: DatabaseRowDetail<InvoiceDraftSummary> = {
  noun: ["line", "lines"],
  has: (row) => row.line_count > 0,
  count: (row) => row.line_count,
  render: (row) => <InvoiceDraftLinesDetail draftId={row.id} />,
}

/**
 * Open invoice drafts, newest save first, on the shared database page
 * (`DatabaseRegisterPage`): its own views, server search (kept on this
 * page, not in the URL), a Created by filter (the viewer's own drafts),
 * Load more, and a guarded discard for one ticked draft. Owner and
 * accountant see every open draft; a cashier sees only their own (the
 * server decides). A row opens the draft in the invoice editor. It keeps
 * the Invoices title band, whose More leads back to the invoices; with
 * `summary` it also keeps the Invoices status tabs (Drafts open), figures,
 * band search and row numbers, so the tabs lead back.
 */
export function InvoiceDraftsList({
  summary,
  onNew,
}: {
  summary?: InvoiceRegisterSummary
  /** New invoice, when the page opens its own (New invoice dialog). */
  onNew?: () => void
} = {}) {
  const more = useInvoiceMoreActions()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [search, setSearch] = useState<{ q?: string; create?: boolean }>({})
  const [discarding, setDiscarding] = useState<InvoiceDraftSummary | null>(null)
  const columns = useMemo(() => invoiceDraftColumns(), [])
  const filters = useMemo(() => invoiceDraftFilters(), [])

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
    <DatabaseRegisterPage
      definition={{
        title: "Invoices",
        icon: Invoice01Icon,
        moreLabel: "More invoice actions",
        noun: ["draft", "drafts"],
        label: () => "Invoice drafts",
        views: {
          storageKey: INVOICE_DRAFT_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_INVOICE_DRAFT_VIEWS,
        },
        columns,
        filters,
        layouts: ["table", "list"],
        rowId: draftId,
        detail: INVOICE_DRAFT_LINES_DETAIL,
        rowLabel: invoiceDraftRowLabel,
        face: invoiceDraftFace,
        search: {
          label: "Search drafts",
          placeholder: "Find customer, customer reference or staff",
        },
        source: {
          kind: "cursor",
          queryOf: invoiceDraftQueryOf,
          queryKey: invoiceDraftPagesKey,
          fetchPage: fetchInvoiceDrafts,
        },
        empty: {
          icon: Invoice01Icon,
          words: ({ searched, view }) =>
            searched ||
            invoiceDraftQueryOf(view, "").mine ||
            viewRules(view).length > 0
              ? {
                  title: "No matching drafts",
                  description:
                    "Try another customer, customer reference or staff name.",
                  filtered: true,
                }
              : {
                  title: "No drafts",
                  description: "Unfinished invoices save here automatically.",
                  filtered: false,
                },
          // Clear filters empties the search and the Created by filter.
          keepFilters: () => ({}),
        },
        loadError: {
          title: "Could not load drafts",
          recovery:
            "Drafts could not be loaded. Check the connection and try again.",
        },
      }}
      url={{
        search,
        onChange: (patch) => setSearch((current) => ({ ...current, ...patch })),
        // Its search lives in the page, so no address opens a view of it.
        pin: false,
      }}
      onOpenRow={(row) => void navigate(invoiceDraftLink(row.id))}
      newRecord={{
        allowed: true,
        label: "New invoice",
        start: onNew ?? (() => void navigate(newInvoiceLink())),
        saved: "Invoice saved.",
      }}
      bandSearch={Boolean(summary)}
      statusTabs={summary?.statusTabs}
      figures={summary?.figures}
      rowNumbers={Boolean(summary)}
      selectionActions={(selected) =>
        selected.length === 1 ? (
          <DatabaseSelectionAction
            icon={Delete02Icon}
            label="Discard draft"
            onClick={() => {
              discard.reset()
              setDiscarding(selected[0])
            }}
          />
        ) : null
      }
      onMorePrefetch={more.warmSale}
      moreLead={[more.newSale]}
      moreActions={[
        { label: "Back to invoices", render: <Link to="/invoices" /> },
        ...more.settings,
      ]}
    >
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
    </DatabaseRegisterPage>
  )
}
