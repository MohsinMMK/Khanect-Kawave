import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { Button, buttonVariants } from "@/components/ui/button"
import { EmailDocumentDialog } from "@/features/documents/email-document-dialog"
import { InvoicePrint } from "@/features/documents/invoice-print"
import { fetchDocument, fetchSettings } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { DocumentView } from "@/lib/types"
import { cn } from "@/lib/utils"
import { recordPaymentLink } from "./invoice-links"
import { postedOnAccount } from "./invoice-terms"

/**
 * Next steps right after an invoice posts: View invoice, Print / PDF, Email
 * invoice (only with the `delivery_request` capability and a frozen
 * snapshot) and, for an on-account customer invoice, Record payment in
 * Money. `children` adds the caller's own closing action, such as New
 * invoice or Done.
 *
 * Print / PDF and Email start from the business document defaults (and the
 * staff member's saved print preference) as on the invoice page. They
 * appear once settings have answered, so a late answer never replaces a
 * choice staff already made.
 */
export function PostedInvoiceActions({
  document: posted,
  children,
}: {
  document: DocumentView
  children?: ReactNode
}) {
  const { user } = useAuth()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const [document, setDocument] = useState(posted)
  const [emailOpen, setEmailOpen] = useState(false)
  const canSend = can(user, "delivery_request")
  const canExport = user?.capabilities?.includes("document_export") ?? false
  const snapshot = Boolean(
    document.render_document && document.render_document_sha256
  )
  const printable =
    Array.isArray(document.lines) && Array.isArray(document.settlements)
  const settingsSettled = !settings.isPending
  const defaults =
    settings.data?.document_template_default &&
    settings.data.document_paper_default
      ? {
          template: settings.data.document_template_default,
          paper: settings.data.document_paper_default,
        }
      : undefined
  const preferenceScope = user
    ? `${user.current_business?.business_id ?? "legacy-public"}:${user.id}`
    : undefined

  async function reload() {
    const fresh = await fetchDocument(document.id)
    setDocument(fresh)
    return fresh
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        to="/documents/$documentId"
        params={{ documentId: document.id }}
        className={buttonVariants()}
      >
        View invoice {document.doc_number}
      </Link>
      {printable && settingsSettled ? (
        <InvoicePrint
          key={document.id}
          document={document}
          shopName={settings.data?.shop_name || undefined}
          defaults={defaults}
          preferenceScope={preferenceScope}
          pdf={{ canExport, onReload: reload }}
        />
      ) : null}
      {canSend && snapshot && settingsSettled ? (
        <Button
          type="button"
          variant="outline"
          aria-haspopup="dialog"
          onClick={() => setEmailOpen(true)}
        >
          Email invoice
        </Button>
      ) : null}
      {postedOnAccount(document) && document.party_id ? (
        <Link
          {...recordPaymentLink(document.party_id)}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          Take payment
        </Link>
      ) : null}
      {children}
      {canSend && snapshot && settingsSettled ? (
        <EmailDocumentDialog
          key={`${document.id}:${document.render_document_sha256 ?? "unavailable"}`}
          document={document}
          open={emailOpen}
          onOpenChange={setEmailOpen}
          defaults={defaults}
          onReload={reload}
        />
      ) : null}
    </div>
  )
}
