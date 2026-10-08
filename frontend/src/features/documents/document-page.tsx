import { DocumentDeliveryPanel } from "./document-delivery-panel"
import { LiveBalances } from "./live-balances"
import { CreditNotesPanel } from "./credit-notes-panel"
import { businessQueryKey } from "@/lib/session-runtime"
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
import { toast } from "sonner"

import { CopyableId } from "@/components/copyable-id"
import { DocumentDetail } from "@/components/document-detail"
import { FormSheet } from "@/components/form-sheet"
import { WorkspaceHeader, WorkspaceTitle } from "@/components/workspace-heading"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { PeriodField } from "@/components/period-field"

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
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { staffLabel } from "@/lib/staff-labels"
import { SalesInvoice } from "./sales-invoice"
import { AfterSalesPanel } from "./after-sales-panel"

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
  const reverseKey = useIdempotencyKey("rv")
  const canReverse = Boolean(user && isBooksRole(user.role))

  const reverse = useMutation({
    mutationFn: () =>
      reverseDocument(documentId, {
        idempotency_key: reverseKey.key,
        period_id: periodId,
      }),
    onSuccess: (result) => {
      toast.success(`Reversal ${result.doc_number}`)
      reverseKey.rotate()
      setReverseOpen(false)
      setPeriodId("")
      queryClient.setQueryData(keys.document(result.id), result)
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["documents"]),
      })
    },
  })

  const partyName = parties.data?.find(
    (party) => party.id === document.data?.party_id
  )?.display_name
  const doc = document.data
  const hasActiveOperationalFulfillment = fulfillment.data?.records.some(
    (record) => record.status !== "cancelled"
  )
  const documentCanReverse = Boolean(
    canReverse &&
    !doc?.sales_work_item_id &&
    (doc?.doc_type !== "sale" ||
      (fulfillment.isSuccess &&
        fulfillment.data.sale_status === "posted" &&
        !hasActiveOperationalFulfillment))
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
    customer_receipt: { label: "Money", to: "/money" },
    supplier_payment: { label: "Money", to: "/money" },
    customer_deposit: { label: "Money", to: "/money" },
    customer_deposit_refund: { label: "Money", to: "/money" },
    supplier_advance: { label: "Money", to: "/money" },
    supplier_advance_refund: { label: "Money", to: "/money" },
    cash_expense: { label: "Money", to: "/money" },
    card_settlement: { label: "Money", to: "/money" },
    cash_movement: { label: "Money", to: "/money" },
    cash_variance: { label: "Money", to: "/money" },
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
      ? `Transaction date: ${dates.transactionDate} · Recorded at (Qatar): ${dates.recordedAt}${partyName ? ` · ${partyName}` : ""}.`
      : undefined

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceHeader className="max-w-[60rem] max-md:gap-2">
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
        <div className="min-w-0 flex-1">
          {doc?.doc_type === "sale" ? (
            <h2 className="py-2 font-heading text-xl font-semibold">
              Sales &amp; returns
            </h2>
          ) : (
            <>
              <WorkspaceTitle compact>
                {doc?.doc_number ?? humanTitle}
              </WorkspaceTitle>
              {doc ? (
                <p className="mt-2 hidden text-sm text-muted-foreground md:block">
                  {staffLabel(doc.doc_type)} · {humanDescription}
                </p>
              ) : null}
            </>
          )}
        </div>
        {doc && doc.doc_type !== "sale" ? (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="header-action"
              aria-label="Print receipt"
              onClick={() => window.print()}
            >
              <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
              <span className="md:hidden">Print</span>
              <span className="hidden md:inline">Print receipt</span>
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
                      View party
                    </DropdownMenuItem>
                    {doc.doc_type === "supplier_purchase" && canReverse ? (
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
                        Reverse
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
      <QueryGate isPending={document.isPending} error={document.error}>
        {doc ? (
          <>
            {doc.doc_type === "sale" ? (
              <SalesInvoice
                key={doc.id}
                document={doc}
                partyName={partyName}
                shopName={settings.data?.shop_name}
                defaults={
                  settings.data?.document_template_default &&
                  settings.data.document_paper_default
                    ? {
                        template: settings.data.document_template_default,
                        paper: settings.data.document_paper_default,
                      }
                    : undefined
                }
                preferenceScope={
                  user
                    ? `${user.current_business?.business_id ?? "legacy-public"}:${user.id}`
                    : undefined
                }
                onReverse={
                  documentCanReverse ? () => setReverseOpen(true) : undefined
                }
              />
            ) : (
              <DocumentDetail
                document={doc}
                partyName={partyName}
                shopName={settings.data?.shop_name}
                presentation="page"
              />
            )}
            {[
              "sale",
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
                defaults={
                  settings.data?.document_template_default &&
                  settings.data.document_paper_default
                    ? {
                        template: settings.data.document_template_default,
                        paper: settings.data.document_paper_default,
                      }
                    : undefined
                }
                onReload={async () => {
                  const result = await document.refetch()
                  if (result.error) throw result.error
                  return result.data
                }}
              />
            ) : null}
            {doc.doc_type !== "sale" && (
              <div className="no-print flex flex-wrap items-center gap-2">
                <CopyableId value={doc.id} label="Document ID" />
              </div>
            )}
            {doc.doc_type === "sale" ? (
              <AfterSalesPanel documentId={doc.id} />
            ) : null}
            {[
              "sale",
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
            {doc.doc_type === "sale" &&
            user &&
            isBooksRole(user.role) &&
            (user.capabilities?.includes("correction_issue") ?? true) ? (
              <CreditNotesPanel document={doc} />
            ) : null}
            {canReverse ? (
              <FormSheet
                open={reverseOpen}
                onOpenChange={setReverseOpen}
                title={`Reverse ${doc.doc_number}`}
                description="Rejected when allocations, returns, consumed devices, or partial settlement exist. Use return or refund instead."
                dirty={periodId !== ""}
                pending={reverse.isPending}
                onDiscard={() => setPeriodId("")}
                footer={
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={reverse.isPending}
                      onClick={() => setReverseOpen(false)}
                    >
                      Cancel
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
                          Posting…
                        </>
                      ) : (
                        "Post linked reversal"
                      )}
                    </Button>
                  </>
                }
              >
                <div className="flex flex-col gap-5">
                  <PeriodField
                    id="rev-period"
                    value={periodId}
                    onChange={setPeriodId}
                  />
                  <PostingReview
                    items={[
                      { label: "Original", value: doc.doc_number },
                      {
                        label: "Type",
                        value: staffLabel(doc.doc_type),
                      },
                      {
                        label: "Server truth",
                        value:
                          "Original stays immutable. Reversal copies lines and identity snapshots.",
                      },
                    ]}
                    warning={
                      !periodId ? (
                        <p className="text-sm text-muted-foreground">
                          Open period required before post.
                        </p>
                      ) : undefined
                    }
                  />
                  {reverse.error ? <ErrorAlert error={reverse.error} /> : null}
                  <p className="text-xs text-muted-foreground">
                    Idempotency {reverseKey.key}. Retry keeps this key until
                    success.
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
