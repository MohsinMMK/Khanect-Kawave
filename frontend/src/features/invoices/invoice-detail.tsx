import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"

import { CopyableId } from "@/components/copyable-id"
import { DocumentActionsMenu } from "@/components/document-actions-menu"
import {
  DocumentStatusBadge,
  PaymentStatusBadge,
} from "@/components/document-status-badges"
import { MoneyText } from "@/components/money-text"
import { Separator } from "@/components/ui/separator"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { CreditNotesPanel } from "@/features/documents/credit-notes-panel"
import {
  creditNotesQueryKey,
  documentBalancesQueryKey,
} from "@/features/documents/document-query-keys"
import { AfterSalesPanel } from "@/features/documents/after-sales-panel"
import {
  CustomerInvoice,
  type CustomerInvoiceProps,
} from "@/features/documents/customer-invoice"
import { DeliveryHistory } from "@/features/documents/delivery-history"
import { EmailDocumentDialog } from "@/features/documents/email-document-dialog"
import { InvoicePrint } from "@/features/documents/invoice-print"
import { LiveBalances } from "@/features/documents/live-balances"
import { initialPrintChoice } from "@/features/documents/print-choice"
import { SalesInvoice } from "@/features/documents/sales-invoice"
import {
  invoiceCustomerName,
  invoiceRecordedAccount,
} from "@/features/documents/invoice-labels"
import { ActivityTimeline } from "@/features/sales-documents/activity-timeline"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { useNewSale } from "@/features/sell/use-new-sale"
import { useIsMobile } from "@/hooks/use-mobile"
import { useMinWidth } from "@/hooks/use-min-width"
import { fetchInvoiceActivity } from "@/lib/api"
import { listCreditNotes } from "@/lib/credit-notes"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { moneyEqual } from "@/lib/money"
import { can } from "@/lib/permissions"
import type { AuthUser, DocumentView } from "@/lib/types"
import {
  canIssueAllowanceCredits,
  invoiceActions,
  invoiceIsReversed,
  type InvoiceFulfillmentState,
} from "./invoice-actions"
import { duplicateInvoiceFromDocument } from "./invoice-duplicate"
import { invoiceActivityQueryKey } from "./invoice-followup-keys"
import type { PayableInvoice } from "./invoice-payment"
import { InvoicePaymentSheet } from "./invoice-payment-sheet"
import {
  deriveInvoicePaymentState,
  invoiceReceivable,
  qatarToday,
} from "./invoice-terms"
import { copySupportReference } from "./invoice-support-reference"
import { SendReminderDialog } from "./send-reminder-dialog"
import { ShareLinkDialog } from "./share-link-dialog"
import { useDuplicateInvoiceDraft } from "./use-duplicate-invoice"

/** Below this width the paper preview is not shown inline; Print / PDF opens it. */
const INLINE_PAPER_MIN_WIDTH = 768

/**
 * Posted sales invoice: the header owns the single title, status badges, the
 * Print / PDF dialog and one Actions menu. A summary column sits beside the
 * customer paper from 1280px, stacks above it from 768px, and phones open the
 * paper through Print / PDF.
 */
export function InvoiceDetail({
  document,
  back,
  partyName,
  shopName,
  defaults,
  settingsSettled,
  preferenceScope,
  user,
  fulfillment,
  onReverse,
  onReload,
  notice,
}: Pick<
  CustomerInvoiceProps,
  "document" | "partyName" | "shopName" | "defaults" | "preferenceScope"
> & {
  /** Back link to the invoice's register. */
  back: ReactNode
  /**
   * Whether business settings have answered. Print / PDF, Email and the paper
   * style wait for it, so the shop defaults are read before a choice is made.
   */
  settingsSettled: boolean
  user: AuthUser | null
  fulfillment: InvoiceFulfillmentState
  /** Opens the reversal review; only called when the action is available. */
  onReverse: () => void
  onReload: () => Promise<DocumentView>
  /** A page notice under the header, such as print settings that failed to load. */
  notice?: ReactNode
}) {
  const { openSale } = useNewSale()
  const duplicate = useDuplicateInvoiceDraft()
  const showPaper = useMinWidth(INLINE_PAPER_MIN_WIDTH)
  const phone = useIsMobile()
  const [fulfillmentOpen, setFulfillmentOpen] = useState(false)
  const [allowanceOpen, setAllowanceOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [reminderOpen, setReminderOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [paying, setPaying] = useState<PayableInvoice | null>(null)
  const role = user?.role ?? null
  const capabilities = user?.capabilities
  const canExport = capabilities?.includes("document_export") ?? false
  const canSend = can(user, "delivery_request")
  const canAllowance = canIssueAllowanceCredits(role, capabilities)
  const reversed = invoiceIsReversed(
    document,
    fulfillment.state === "ready" ? fulfillment.workspace : null
  )
  const balances = useQuery({
    queryKey: documentBalancesQueryKey(document.id),
    queryFn: ({ signal }) => fetchDocumentBalances(document.id, signal),
    retry: false,
  })
  const allowanceCredits = useQuery({
    queryKey: creditNotesQueryKey(document.id),
    queryFn: ({ signal }) => listCreditNotes(document.id, signal),
    retry: false,
    enabled: canAllowance,
  })
  const originalOnAccount = invoiceRecordedAccount(document)
  const paymentState = deriveInvoicePaymentState({
    reversed,
    total: invoiceTotals(document).total,
    originalOnAccount,
    balances: balances.data,
    dueOn: document.render_document?.terms.due_on,
    today: qatarToday(),
  })
  const receivable = balances.data ? invoiceReceivable(balances.data) : null
  // Mirrors the server's cancel guard: payment taken with the sale is
  // cancelled with it, but a later payment or credit must be undone first.
  const appliedToBalance =
    balances.data?.balances.some(
      (balance) =>
        balance.allocations.length > 0 ||
        !moneyEqual(balance.open_amount, balance.original_amount)
    ) ?? false
  const balanceSummary = balances.isPending ? (
    "Current balance loading…"
  ) : balances.isError ? (
    "Current balance unavailable"
  ) : receivable ? (
    <>
      Still owed now: <MoneyText value={receivable.outstanding} />
    </>
  ) : moneyEqual(originalOnAccount, "0.00") ? (
    "Nothing owed now"
  ) : (
    "Current balance unavailable"
  )

  const statusBadges = (
    <span className="flex flex-wrap items-center gap-2">
      <DocumentStatusBadge state={reversed ? "reversed" : "posted"} />
      {paymentState && paymentState !== "not_applicable" ? (
        <span className="inline-flex items-center">
          <span className="sr-only">Current payment status: </span>
          <PaymentStatusBadge state={paymentState} />
        </span>
      ) : null}
    </span>
  )

  const actions = invoiceActions(document, {
    role,
    capabilities,
    reversed,
    fulfillment,
    allowanceCredits: allowanceCredits.isPending
      ? "pending"
      : allowanceCredits.isError
        ? "error"
        : "ready",
    duplicating: duplicate.pending,
    paymentState: balances.isPending
      ? "pending"
      : balances.isError
        ? null
        : paymentState,
    appliedToBalance,
    settingsSettled,
    handlers: {
      takePayment: () => {
        if (!receivable || !document.party_id) return
        setPaying({
          id: document.id,
          docNumber: document.doc_number,
          partyId: document.party_id,
          customer: invoiceCustomerName(document, partyName),
          owed: receivable.outstanding,
        })
      },
      startReplacementSale: () => openSale(document.id),
      addFulfillmentRecord: () => setFulfillmentOpen(true),
      issueAllowanceCredit: () => setAllowanceOpen(true),
      emailInvoice: () => setEmailOpen(true),
      sendReminder: () => setReminderOpen(true),
      shareLink: () => setShareOpen(true),
      duplicateInvoice: () =>
        duplicate.duplicate(duplicateInvoiceFromDocument(document), {
          source: document.id,
          label: document.doc_number,
        }),
      copyDocumentId: () => void copySupportReference(document.id),
      reverseInvoice: onReverse,
    },
  })

  return (
    <>
      <WorkspaceToolbar
        leading={back}
        title={
          <>
            {/* Phones show the number alone so it is not truncated; the name stays complete. */}
            <span className="max-sm:sr-only">Invoice</span>{" "}
            {document.doc_number}
          </>
        }
        titleProps={{ compact: true, wrapOnPhone: true }}
        description={phone ? undefined : statusBadges}
        actions={
          <>
            {settingsSettled ? (
              <InvoicePrint
                key={`${preferenceScope ?? "unscoped"}:${document.id}:${document.render_document_sha256 ?? "unavailable"}`}
                document={document}
                defaults={defaults}
                partyName={partyName}
                shopName={shopName}
                preferenceScope={preferenceScope}
                pdf={{ canExport, onReload }}
              />
            ) : null}
            <Separator orientation="vertical" className="my-2 max-sm:hidden" />
            <DocumentActionsMenu groups={actions} compactOnPhone />
          </>
        }
      />
      {/* The toolbar hides its description on phones, so the status stays here. */}
      {phone ? <div className="-mt-2">{statusBadges}</div> : null}
      {notice}
      <div className="grid min-w-0 gap-6 xl:grid-cols-2 xl:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <SalesInvoice
            document={document}
            partyName={partyName}
            showItems={!showPaper}
            balanceSummary={balanceSummary}
            currentBalance={
              <LiveBalances
                documentId={document.id}
                partyId={document.party_id}
                customerSide
                paymentAction={false}
              />
            }
          />
          <ActivityTimeline
            queryKey={invoiceActivityQueryKey(document.id)}
            queryFn={(signal) => fetchInvoiceActivity(document.id, signal)}
          />
          <AfterSalesPanel
            documentId={document.id}
            creating={fulfillmentOpen}
            onCreatingChange={setFulfillmentOpen}
          />
          {canAllowance ? (
            <CreditNotesPanel
              document={document}
              reversed={reversed}
              proposing={allowanceOpen}
              onProposingChange={setAllowanceOpen}
            />
          ) : null}
          {canSend ? <DeliveryHistory documentId={document.id} /> : null}
          <div className="no-print">
            <CopyableId value={document.id} label="Support reference" />
          </div>
        </div>
        {showPaper ? (
          <PaperPreview label="Customer invoice preview">
            <InlinePaper
              // The style is read once; settings answering is the one re-read.
              key={settingsSettled ? "settled" : "waiting"}
              document={document}
              partyName={partyName}
              shopName={shopName}
              defaults={defaults}
              preferenceScope={preferenceScope}
            />
          </PaperPreview>
        ) : null}
      </div>
      <InvoicePaymentSheet
        invoice={paying}
        onOpenChange={(open) => {
          if (!open) setPaying(null)
        }}
      />
      {canSend && settingsSettled ? (
        <EmailDocumentDialog
          key={`${document.id}:${document.render_document_sha256 ?? "unavailable"}`}
          document={document}
          open={emailOpen}
          onOpenChange={setEmailOpen}
          defaults={defaults}
          onReload={onReload}
        />
      ) : null}
      {canSend ? (
        <>
          <SendReminderDialog
            key={`reminder:${document.id}`}
            document={document}
            open={reminderOpen}
            onOpenChange={setReminderOpen}
            outstanding={receivable?.outstanding ?? null}
          />
          <ShareLinkDialog
            key={`share:${document.id}`}
            document={document}
            open={shareOpen}
            onOpenChange={setShareOpen}
          />
        </>
      ) : null}
    </>
  )
}

/** Customer paper beside the summary, in the style Print / PDF opens on. */
function InlinePaper({
  document,
  partyName,
  shopName,
  defaults,
  preferenceScope,
}: Pick<
  CustomerInvoiceProps,
  "document" | "partyName" | "shopName" | "defaults" | "preferenceScope"
>) {
  const [template] = useState(
    () =>
      initialPrintChoice({ document, defaults, preferenceScope, partyName })
        .template
  )
  return (
    <CustomerInvoice
      document={document}
      partyName={partyName}
      shopName={shopName}
      template={template}
      headingLevel={2}
    />
  )
}
