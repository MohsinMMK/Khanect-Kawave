import { DocumentDeliveryPanel } from "./document-delivery-panel"
import { LiveBalances } from "./live-balances"
import { ReverseDocumentSheet } from "./reverse-document-sheet"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useParams } from "@tanstack/react-router"

import { useRecordRecent } from "@/components/nav-memory"

import { CopyableId } from "@/components/copyable-id"
import { DocumentDetail } from "@/components/document-detail"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { QueryGate } from "@/components/query-state"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  fetchDocument,
  fetchFulfillments,
  fetchParties,
  fetchSettings,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { documentDateFacts } from "@/lib/render-document-dates"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { staffLabel } from "@/lib/staff-labels"
import {
  invoiceIsReversed,
  reverseInvoiceReason,
  type InvoiceFulfillmentState,
} from "@/features/invoices/invoice-actions"
import { InvoiceDetail } from "@/features/invoices/invoice-detail"

/** Name the printed record so a purchase never reads as a receipt. */
function printLabel(docType: string): string {
  return docType === "supplier_purchase" ? "Print purchase" : "Print"
}

export function DocumentPage() {
  const { documentId } = useParams({ from: "/_app/documents/$documentId" })
  const { user } = useAuth()
  const document = useQuery({
    queryKey: keys.document(documentId),
    queryFn: () => fetchDocument(documentId),
  })
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const fulfillment = useQuery({
    queryKey: keys.fulfillments(documentId),
    queryFn: () => fetchFulfillments(documentId),
    enabled: document.data?.doc_type === "sale",
  })
  const [reverseOpen, setReverseOpen] = useState(false)
  const canReverse = can(user, "document_reverse")
  const canPaySupplier = can(user, "supplier_payment_record")
  const isInvoice = document.data?.doc_type === "sale"

  const partyName = parties.data?.find(
    (party) => party.id === document.data?.party_id
  )?.display_name
  const doc = document.data
  const isSale = doc?.doc_type === "sale"
  // An opened invoice joins the sidebar's Recent list once it has loaded.
  useRecordRecent(
    doc && isSale
      ? {
          href: `/documents/${doc.id}`,
          label: partyName
            ? `${doc.doc_number} · ${partyName}`
            : doc.doc_number,
          kind: "invoice",
        }
      : null
  )
  const saleFulfillment: InvoiceFulfillmentState = fulfillment.isSuccess
    ? { state: "ready", workspace: fulfillment.data }
    : fulfillment.isError
      ? { state: "error" }
      : { state: "pending" }
  const documentCanReverse = Boolean(
    canReverse &&
    doc &&
    (isSale
      ? reverseInvoiceReason(doc, {
          role: user?.role ?? null,
          capabilities: user?.capabilities,
          reversed: invoiceIsReversed(
            doc,
            fulfillment.isSuccess ? fulfillment.data : null
          ),
          fulfillment: saleFulfillment,
        }) === null
      : !doc.sales_work_item_id &&
        doc.source !== "deposit_apply" &&
        doc.source !== "advance_apply")
  )
  const parentByDocType: Record<
    string,
    {
      label: string
      to: "/invoices" | "/purchases" | "/trade-ins" | "/money" | "/accounting"
    }
  > = {
    sale: { label: "Invoices", to: "/invoices" },
    sale_return: { label: "Invoices", to: "/invoices" },
    supplier_purchase: { label: "Purchases", to: "/purchases" },
    customer_purchase: { label: "Purchases", to: "/purchases" },
    purchase_return: { label: "Purchases", to: "/purchases" },
    customer_receipt: { label: "Cash & payments", to: "/money" },
    supplier_payment: { label: "Cash & payments", to: "/money" },
    customer_deposit: { label: "Cash & payments", to: "/money" },
    customer_deposit_refund: { label: "Cash & payments", to: "/money" },
    supplier_advance: { label: "Cash & payments", to: "/money" },
    supplier_advance_refund: { label: "Cash & payments", to: "/money" },
    cash_expense: { label: "Cash & payments", to: "/money" },
    card_settlement: { label: "Cash & payments", to: "/money" },
    cash_movement: { label: "Cash & payments", to: "/money" },
    cash_variance: { label: "Cash & payments", to: "/money" },
    trade_in_offset: { label: "Trade-ins", to: "/trade-ins" },
    opening_balance: { label: "Accounting", to: "/accounting" },
    inventory_adjustment: { label: "Accounting", to: "/accounting" },
  }
  const parent = doc ? parentByDocType[doc.doc_type] : undefined
  const humanTitle = doc
    ? `${staffLabel(doc.doc_type)} ${doc.doc_number}`
    : "Document"
  const dates = doc ? documentDateFacts(doc) : null
  const humanDescription =
    doc && dates
      ? `Date: ${dates.transactionDate} · Saved at (Qatar time): ${dates.recordedAt}${partyName ? ` · ${partyName}` : ""}.`
      : undefined
  const printDefaults =
    settings.data?.document_template_default &&
    settings.data.document_paper_default
      ? {
          template: settings.data.document_template_default,
          paper: settings.data.document_paper_default,
        }
      : undefined
  // Print stays available on the default style; the notice says so and
  // offers another try.
  const settingsNotice = settings.isError ? (
    <div className="no-print">
      <Alert variant="warning">
        <AlertTitle>Print settings unavailable</AlertTitle>
        <AlertDescription layout="inline-action">
          <span>
            The shop&apos;s print settings could not load, so the default style
            is used.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={settings.isFetching}
            onClick={() => void settings.refetch()}
          >
            {settings.isFetching ? "Working" : "Try again"}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  ) : null
  const reloadDocument = async () => {
    const result = await document.refetch()
    if (result.error) throw result.error
    return result.data!
  }
  const backLink = (
    <Link
      to={parent?.to ?? "/"}
      className={buttonVariants({ variant: "outline", size: "icon" })}
      aria-label={`Back to ${parent?.label ?? "Home"}`}
    >
      <HugeiconsIcon
        icon={ArrowLeft01Icon}
        aria-hidden="true"
        className="rtl:rotate-180"
      />
    </Link>
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {isSale ? null : (
        <WorkspaceToolbar
          leading={
            <Link
              to={parent?.to ?? "/"}
              className={buttonVariants({ variant: "ghost", size: "icon" })}
              aria-label={`Back to ${parent?.label ?? "Home"}`}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                aria-hidden="true"
                className="rtl:rotate-180"
              />
            </Link>
          }
          title={doc?.doc_number ?? humanTitle}
          titleProps={{ compact: true, wrapOnPhone: true }}
          description={
            doc
              ? `${staffLabel(doc.doc_type)} · ${humanDescription}`
              : undefined
          }
          moreLabel="More document actions"
          moreActions={
            doc
              ? [
                  ...(doc.party_id
                    ? [
                        {
                          label: "View customer or supplier",
                          render: (
                            <Link
                              to="/parties/$partyId"
                              params={{ partyId: doc.party_id }}
                            />
                          ),
                        },
                        ...(doc.doc_type === "supplier_purchase" &&
                        canPaySupplier
                          ? [
                              {
                                label: "Pay supplier",
                                render: (
                                  <Link
                                    to="/money"
                                    search={{
                                      task: "payment",
                                      party: doc.party_id,
                                    }}
                                  />
                                ),
                              },
                            ]
                          : []),
                      ]
                    : []),
                  ...(documentCanReverse
                    ? [
                        {
                          label: isInvoice ? "Cancel invoice" : "Undo",
                          variant: "destructive" as const,
                          onSelect: () => setReverseOpen(true),
                        },
                      ]
                    : []),
                  ...(!doc.party_id && !documentCanReverse
                    ? [{ label: "No additional actions", disabled: true }]
                    : []),
                ]
              : []
          }
          primaryAction={
            doc
              ? {
                  label: printLabel(doc.doc_type),
                  shortLabel: "Print",
                  onClick: () => window.print(),
                }
              : null
          }
        />
      )}
      <QueryGate isPending={document.isPending} error={document.error}>
        {doc && isSale ? (
          <InvoiceDetail
            key={doc.id}
            document={doc}
            back={backLink}
            partyName={partyName}
            shopName={settings.data?.shop_name}
            defaults={printDefaults}
            settingsSettled={!settings.isPending}
            notice={settingsNotice}
            preferenceScope={
              user
                ? `${user.current_business?.business_id ?? "legacy-public"}:${user.id}`
                : undefined
            }
            user={user}
            fulfillment={saleFulfillment}
            onReverse={() => {
              if (documentCanReverse) setReverseOpen(true)
            }}
            onReload={reloadDocument}
          />
        ) : null}
        {doc && !isSale ? (
          <>
            {settingsNotice}
            <DocumentDetail
              document={doc}
              partyName={partyName}
              shopName={settings.data?.shop_name}
              presentation="page"
            />
            {[
              "sale_credit_note",
              "sale_return",
              "supplier_purchase",
              "customer_purchase",
              "purchase_return",
              "customer_receipt",
              "customer_deposit",
              "customer_deposit_refund",
              "supplier_payment",
              "supplier_advance",
              "supplier_advance_refund",
            ].includes(doc.doc_type) &&
            user?.capabilities &&
            (user.capabilities.includes("document_export") ||
              user.capabilities.includes("delivery_request")) ? (
              <DocumentDeliveryPanel
                key={`${doc.id}:${doc.render_document_sha256 ?? "unavailable"}`}
                document={doc}
                canExport={user.capabilities.includes("document_export")}
                canSend={user.capabilities.includes("delivery_request")}
                defaults={printDefaults}
                onReload={reloadDocument}
              />
            ) : null}
            <div className="no-print flex flex-wrap items-center gap-2">
              <CopyableId value={doc.id} label="Support reference" />
            </div>
            {[
              "sale_return",
              "sale_credit_note",
              "customer_receipt",
              "customer_deposit",
              "customer_deposit_refund",
              "supplier_purchase",
              "supplier_payment",
              "supplier_advance",
              "supplier_advance_refund",
              "purchase_return",
            ].includes(doc.doc_type) ? (
              <LiveBalances
                documentId={doc.id}
                partyId={doc.party_id}
                customerSide={
                  ![
                    "supplier_purchase",
                    "supplier_payment",
                    "supplier_advance",
                    "supplier_advance_refund",
                    "purchase_return",
                  ].includes(doc.doc_type)
                }
              />
            ) : null}
          </>
        ) : null}
        {doc ? (
          <>
            {canReverse ? (
              <ReverseDocumentSheet
                key={doc.id}
                document={doc}
                open={reverseOpen}
                onOpenChange={setReverseOpen}
              />
            ) : null}
          </>
        ) : null}
      </QueryGate>
    </div>
  )
}
