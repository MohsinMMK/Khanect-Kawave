import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon, Invoice01Icon } from "@hugeicons/core-free-icons"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { InvoiceDraftView } from "@/lib/invoice-drafts"
import { cn } from "@/lib/utils"
import { invoiceDraftsLink, newInvoiceLink } from "./invoice-links"

/** The header of a saved draft that is loading, failed or closed. */
export function DraftHeader() {
  return (
    <WorkspaceToolbar
      leading={
        <Link
          {...invoiceDraftsLink()}
          aria-label="Back to invoice drafts"
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon" }),
            "shrink-0"
          )}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </Link>
      }
      titleBand
      title="Invoice draft"
      titleIcon={Invoice01Icon}
      titleProps={{ compact: true }}
    />
  )
}

/**
 * A draft that can no longer be edited: posted drafts link to their
 * invoice; discarded drafts link back to the drafts list.
 */
export function InvoiceDraftClosed({
  draft,
}: {
  /** Null while the closed draft's details are still loading. */
  draft: InvoiceDraftView | null
}) {
  const consumed = draft?.status === "consumed"
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <DraftHeader />
      <Alert variant={consumed ? "default" : "warning"}>
        <AlertTitle>
          {consumed
            ? "This draft was already saved as an invoice"
            : draft?.status === "discarded"
              ? "This draft was discarded"
              : "This draft is closed"}
        </AlertTitle>
        <AlertDescription>
          {consumed
            ? "The invoice was saved from this draft and cannot be edited. Open the invoice for payments, returns and printing."
            : "No invoice was saved from this draft. Start a new invoice if you still need one."}
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        {consumed && draft?.consumed_document_id ? (
          <Link
            to="/documents/$documentId"
            params={{ documentId: draft.consumed_document_id }}
            className={buttonVariants()}
          >
            View invoice
            {draft.consumed_document_number
              ? ` ${draft.consumed_document_number}`
              : ""}
          </Link>
        ) : (
          <Link {...newInvoiceLink()} className={buttonVariants()}>
            New invoice
          </Link>
        )}
        <Link
          {...invoiceDraftsLink()}
          className={buttonVariants({ variant: "outline" })}
        >
          Back to drafts
        </Link>
      </div>
    </div>
  )
}
