import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { buttonVariants } from "@/components/ui/button"
import { fetchInvoiceDraft, type InvoiceDraftView } from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { cn } from "@/lib/utils"
import { DraftHeader, InvoiceDraftClosed } from "./invoice-draft-closed"
import {
  createdInvoiceDraftHandoffs,
  editorStateFromDraft,
  loadDraftCatalog,
  type CreatedDraftHandoff,
} from "./invoice-draft-handoff"
import { InvoiceEditorPage } from "./invoice-editor-page"
import {
  invoiceDraftContent,
  type InvoiceEditorState,
} from "./invoice-editor-model"
import { invoiceDraftsLink } from "./invoice-links"

/**
 * `/invoices/drafts/$draftId`: loads the saved draft, rebuilds its lines and
 * opens the editor. A draft created on this device a moment ago is handed
 * over directly so nothing typed during its first save is lost.
 */
export function InvoiceDraftPage({ draftId }: { draftId: string }) {
  const queryClient = useQueryClient()
  const [handoff] = useState<CreatedDraftHandoff | undefined>(() =>
    createdInvoiceDraftHandoffs.get(draftId)
  )
  const draft = useQuery({
    queryKey: keys.invoiceDraft(draftId),
    queryFn: () => fetchInvoiceDraft(draftId),
    staleTime: handoff ? Infinity : 0,
  })
  const view = draft.data
  const hydrated = useQuery({
    queryKey: businessQueryKey([
      "invoice-drafts",
      "editor-state",
      draftId,
      view?.version ?? 0,
    ]),
    queryFn: async () =>
      editorStateFromDraft(view!, await loadDraftCatalog(queryClient)),
    enabled: Boolean(view && view.status === "open" && !handoff),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
  // Freeze the first loaded state: later refetches must not reset edits.
  const [mounted, setMounted] = useState<{
    view: InvoiceDraftView
    state: InvoiceEditorState
    savedContent: ReturnType<typeof invoiceDraftContent>
  } | null>(null)
  if (!mounted && view && view.status === "open") {
    if (handoff) {
      createdInvoiceDraftHandoffs.delete(draftId)
      setMounted({
        view,
        state: handoff.state,
        savedContent: handoff.savedContent,
      })
    } else if (hydrated.data) {
      setMounted({
        view,
        state: hydrated.data,
        savedContent: invoiceDraftContent(hydrated.data),
      })
    }
  }

  if (mounted)
    return (
      <InvoiceEditorPage
        key={mounted.view.id}
        draft={mounted.view}
        initialState={mounted.state}
        savedContent={mounted.savedContent}
        focusItemSearch={handoff?.focusItemSearch ?? false}
      />
    )
  if (view && view.status !== "open") return <InvoiceDraftClosed draft={view} />
  const error = draft.error ?? hydrated.error
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <DraftHeader title="Invoice draft" />
      {error ? (
        <>
          <ErrorAlert
            error={error}
            title="Could not open this draft"
            onRetry={() =>
              void (draft.error ? draft.refetch() : hydrated.refetch())
            }
          />
          <Link
            {...invoiceDraftsLink()}
            className={cn(buttonVariants({ variant: "outline" }), "self-start")}
          >
            Back to drafts
          </Link>
        </>
      ) : (
        <LoadingBlock label="Loading invoice draft" />
      )}
    </div>
  )
}
