import { DocumentDeliveryPanel } from "./document-delivery-panel"
import { LiveBalances } from "./live-balances"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  MoreVerticalIcon,
  PrinterIcon,
} from "@hugeicons/core-free-icons"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link, useParams } from "@tanstack/react-router"

import { useRecordRecent } from "@/components/nav-memory"
import { toast } from "sonner"

import { CopyableId } from "@/components/copyable-id"
import { DocumentDetail } from "@/components/document-detail"
import { FormSheet } from "@/components/form-sheet"
import { WorkspaceHeader, WorkspaceTitle } from "@/components/workspace-heading"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { PeriodField } from "@/components/period-field"
import { fetchOpenPeriods } from "@/lib/api"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { qatarToday } from "@/features/invoices/invoice-terms"

import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchDocument,
  fetchFulfillments,
  fetchParties,
  fetchSettings,
  reverseDocument,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useIdempotencyKey } from "@/lib/idempotency"
import { documentDateFacts } from "@/lib/render-document-dates"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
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
  const queryClient = useQueryClient()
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
  const [periodId, setPeriodId] = useState("")
  const [reverseOpen, setReverseOpen] = useState(false)
  const openPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: reverseOpen,
  })
  const reverseKey = useIdempotencyKey("rv")
  const canReverse = can(user, "document_reverse")
  const canPaySupplier = can(user, "supplier_payment_record")
  const isInvoice = document.data?.doc_type === "sale"

  // Cancelling records today; the single open period covering it is chosen.
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: openPeriods.data,
    effectiveDate: qatarToday(),
    value: periodId,
    onChange: setPeriodId,
    locked: !reverseOpen,
  })

  const reverse = useMutation({
    mutationFn: () =>
      reverseDocument(documentId, {
        idempotency_key: reverseKey.key,
        period_id: periodId,
      }),
    onSuccess: (result) => {
      toast.success(
        `${isInvoice ? "Invoice cancelled" : "Undone"}. Record ${result.doc_number} added.`
      )
      reverseKey.rotate()
      setReverseOpen(false)
      setPeriodId("")
      resetPeriodDefault()
      queryClient.setQueryData(keys.document(result.id), result)
      // Cancelling moves stock, balances and reports back, not only the
      // document registers.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            `${isInvoice ? "Invoice cancelled" : "Undone"}. Reload the page to see the latest details.`
          )
      })
    },
  })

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
        <WorkspaceHeader className="max-w-[60rem] max-md:gap-2">
          {backLink}
          <div className="min-w-0 flex-1">
            <WorkspaceTitle compact wrapOnPhone>
              {doc?.doc_number ?? humanTitle}
            </WorkspaceTitle>
            {doc ? (
              <p className="mt-2 hidden text-sm text-muted-foreground md:block">
                {staffLabel(doc.doc_type)} · {humanDescription}
              </p>
            ) : null}
          </div>
          {doc ? (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="header-action"
                aria-label={printLabel(doc.doc_type)}
                onClick={() => window.print()}
              >
                <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
                <span className="md:hidden">Print</span>
                <span className="hidden md:inline">
                  {printLabel(doc.doc_type)}
                </span>
              </Button>
              <Separator orientation="vertical" className="my-2" />
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="More document actions"
                    />
                  }
                >
                  <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {doc.party_id ? (
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        render={
                          <Link
                            to="/parties/$partyId"
                            params={{ partyId: doc.party_id }}
                          />
                        }
                      >
                        View customer or supplier
                      </DropdownMenuItem>
                      {doc.doc_type === "supplier_purchase" &&
                      canPaySupplier ? (
                        <DropdownMenuItem
                          render={
                            <Link
                              to="/money"
                              search={{ task: "payment", party: doc.party_id }}
                            />
                          }
                        >
                          Pay supplier
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuGroup>
                  ) : null}
                  {documentCanReverse ? (
                    <>
                      {doc.party_id ? <DropdownMenuSeparator /> : null}
                      <DropdownMenuGroup>
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => setReverseOpen(true)}
                        >
                          {isInvoice ? "Cancel invoice" : "Undo"}
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </>
                  ) : null}
                  {!doc.party_id && !documentCanReverse ? (
                    <DropdownMenuGroup>
                      <DropdownMenuItem disabled>
                        No additional actions
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
        </WorkspaceHeader>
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
              <FormSheet
                open={reverseOpen}
                onOpenChange={setReverseOpen}
                title={`${isInvoice ? "Cancel invoice" : "Undo"} ${doc.doc_number}`}
                description={
                  isInvoice
                    ? "Payment taken with the sale is cancelled too. Not possible after a later payment, return or credit, once its till is closed or its card payments were paid out. Use a return or refund instead."
                    : "Not possible once payments, returns or credits are applied to it, or its devices were sold. Use a return or refund instead."
                }
                dirty={periodId !== "" && !periodIsDefault}
                pending={reverse.isPending}
                onDiscard={() => {
                  setPeriodId("")
                  resetPeriodDefault()
                }}
                footer={
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={reverse.isPending}
                      onClick={() => setReverseOpen(false)}
                    >
                      Go back
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={reverse.isPending || !periodId}
                      onClick={() => reverse.mutate()}
                    >
                      {reverse.isPending ? (
                        <>
                          <Spinner data-icon="inline-start" />
                          {isInvoice ? "Cancelling…" : "Undoing…"}
                        </>
                      ) : isInvoice ? (
                        "Cancel invoice"
                      ) : (
                        "Undo"
                      )}
                    </Button>
                  </>
                }
              >
                <div className="flex flex-col gap-4">
                  <PeriodField
                    id="rev-period"
                    value={periodId}
                    onChange={(value) => {
                      markPeriodTouched()
                      setPeriodId(value)
                    }}
                  />
                  <PostingReview
                    items={[
                      { label: "Original", value: doc.doc_number },
                      {
                        label: "Type",
                        value: staffLabel(doc.doc_type),
                      },
                      {
                        label: "What happens",
                        value:
                          "The original stays as it is. A new record cancels it out, line by line.",
                      },
                    ]}
                    warning={
                      !periodId ? (
                        <p className="text-sm text-muted-foreground">
                          Choose an open accounting period first.
                        </p>
                      ) : undefined
                    }
                  />
                  {reverse.error ? <ErrorAlert error={reverse.error} /> : null}
                  <p className="text-xs text-muted-foreground">
                    If saving fails, you can safely try again.
                  </p>
                </div>
              </FormSheet>
            ) : null}
          </>
        ) : null}
      </QueryGate>
    </div>
  )
}
