import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { InvoicePrint } from "@/features/documents/invoice-print"
import {
  buildSaleCommand,
  isStalePromotionPreview,
  saleCanPost,
  saleReviewItems,
  type CartLine,
  type SaleDraftLink,
} from "@/features/sell/sale-lines"
import { useSalePosting } from "@/features/sell/use-sale-posting"
import { promotionPreviewQueryRoot } from "@/features/sell/use-sale-totals"
import { fetchDocument, fetchOpenPeriods, fetchSettings } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { newIdempotencyKey } from "@/lib/idempotency"
import { INVOICE_DRAFT_POSTING_REJECTIONS } from "@/lib/invoice-drafts"
import { moneyEqual } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import { useTransactionDate } from "@/lib/use-transaction-date"
import type { TransactionDateInput } from "@/lib/transaction-date"
import type { DocumentView } from "@/lib/types"
import { newInvoiceLink } from "./invoice-links"
import type { InvoiceEditorState } from "./invoice-editor-model"

/** Live totals from the editor's shared sale totals hook. */
export type InvoiceReviewTotals = {
  draftGross: string | null
  draftNet: string | null
  cartSettled: boolean
  promotionToken: string | null | undefined
  promotionPending: boolean
  promotionError: boolean
}

/**
 * Review and post an invoice draft: Payment & date → Review → posted result.
 * It posts the sale through the shared counter-sale posting hook with the
 * draft link, so an uncertain outcome resends the identical command and key
 * and a recognized rejection keeps every entry for correction. The draft
 * itself is consumed by the server in the posting transaction.
 */
export function InvoiceReviewSheet({
  open,
  onOpenChange,
  draftLink,
  state,
  lines,
  customerLabel,
  customerHasOverdue,
  totals,
  onPosted,
  onRejected,
  onClose,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The saved draft and the version the review was opened on. */
  draftLink: SaleDraftLink | null
  state: InvoiceEditorState
  lines: readonly CartLine[]
  customerLabel: string | undefined
  customerHasOverdue: boolean
  totals: InvoiceReviewTotals
  onPosted: (document: DocumentView) => void
  onRejected: (error: unknown) => void
  /** Leaves the editor after a committed posting. */
  onClose: () => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const books = Boolean(user && isBooksRole(user.role))
  const [idempotencyKey] = useState(() => newIdempotencyKey("si"))
  const [step, setStep] = useState(0)
  const [periodId, setPeriodId] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [creditOverrideReason, setCreditOverrideReason] = useState("")
  const [promotionChanged, setPromotionChanged] = useState(false)
  const [posted, setPosted] = useState<DocumentView | null>(null)
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const partyId = state.party_id ?? ""
  const hasDevice = lines.some((line) => line.kind === "device")
  const transactionDate = useTransactionDate(periodId, {
    workflow: "sale",
    variantIds: lines.flatMap((line) =>
      line.kind === "accessory" ? [line.variant_id] : []
    ),
    unsupportedReason:
      hasDevice || state.warranty_policy_id
        ? "Warranty-creating device sales support today’s transaction date only."
        : buildSettlements(settlement, true).some(
              (entry) =>
                entry.method === "cash" || entry.method === "card_terminal"
            )
          ? "Historical sales require bank transfer or on-account settlement."
          : null,
  })

  const posting = useSalePosting({
    rejectionCodes: INVOICE_DRAFT_POSTING_REJECTIONS,
    onRejected: (error) => {
      void transactionDate.refresh()
      if (isStalePromotionPreview(error)) {
        setPromotionChanged(true)
        setStep(0)
        void queryClient.invalidateQueries({
          queryKey: promotionPreviewQueryRoot(),
        })
      }
      onRejected(error)
    },
    onPosted: (document) => {
      transactionDate.reset()
      void transactionDate.refresh()
      setPosted(document)
      onPosted(document)
    },
  })

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const hasOnAccount = Boolean(settlement.on_account.trim())
  const zeroNet = totals.draftNet === "0.00"
  const canPost = saleCanPost({
    transactionDateCanPost: transactionDate.canPost,
    periodId,
    lines,
    draftNet: totals.draftNet,
    cartSettled: totals.cartSettled,
    promotionToken: totals.promotionToken,
    promotionPending: totals.promotionPending,
    promotionError: totals.promotionError,
    promotionReviewRequired: promotionChanged,
    settlement,
    tenderTotal,
    partyId,
    pendingPartyId: null,
  })
  const locked = posting.isPending || posting.uncertain
  const periodLabel = periods.data?.find((item) => item.id === periodId)?.name

  function commandFor(transaction: TransactionDateInput) {
    return buildSaleCommand({
      transactionDate: transaction,
      idempotencyKey,
      periodId,
      partyId,
      memo: state.memo,
      discount: state.discount,
      warrantyPolicyId: state.warranty_policy_id,
      promotionPreviewToken: totals.promotionToken ?? null,
      manualDiscountReason: books ? state.manual_discount_reason : "",
      creditOverrideReason:
        hasOnAccount && user?.role === "owner" ? creditOverrideReason : "",
      lines,
      settlements: buildSettlements(settlement, true),
      customerReference: state.customer_reference,
      customerNotes: state.customer_notes,
      draftLink,
    })
  }

  function reviewEntries(command: ReturnType<typeof commandFor>) {
    return [
      ...saleReviewItems(command, {
        reviewDate: transactionDate.reviewDate,
        periodLabel,
        customerLabel,
        lines,
        draftGross: totals.draftGross ?? "0.00",
        draftNet: totals.draftNet ?? "0.00",
        tenderTotal: tenderTotal ?? "0.00",
      }),
      {
        label: "Customer reference",
        value: command.customer_reference ?? "None",
      },
      {
        label: "Notes shown to customer",
        value: command.customer_notes ?? "None",
      },
    ].map((item) => ({
      label: item.label,
      value:
        "money" in item && item.money ? (
          <MoneyText value={item.value} />
        ) : (
          <span className="whitespace-pre-line" dir="auto">
            {item.value}
          </span>
        ),
    }))
  }

  function post() {
    posting.submit(() => {
      if (!canPost || !draftLink) {
        toast.error(
          "Complete the period, payment matching the total, and a customer for on-account invoices"
        )
        return null
      }
      let transaction: TransactionDateInput
      try {
        transaction = transactionDate.prepare()
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Could not prepare transaction date"
        )
        return null
      }
      const command = commandFor(transaction)
      return { command, review: reviewEntries(command) }
    })
  }

  function changeOpen(next: boolean) {
    if (next) {
      onOpenChange(true)
      return
    }
    if (posting.isPending || posting.isRetained()) return
    if (posted) {
      onClose()
      return
    }
    setStep(0)
    onOpenChange(false)
  }

  const paymentHint = !periodId
    ? "Choose an open period."
    : hasOnAccount && !partyId
      ? "On-account invoices need a customer. Close this review and choose one."
      : lines.some((line) => line.price_needs_confirmation)
        ? "Confirm changed prices in the editor first."
        : totals.draftNet &&
            tenderTotal &&
            !moneyEqual(totals.draftNet, tenderTotal)
          ? `Payment must equal QAR ${totals.draftNet}.`
          : zeroNet
            ? "Choose an open period."
            : "Record how the invoice is paid; the amounts must equal the total."

  return (
    <FormSheet
      open={open}
      onOpenChange={changeOpen}
      title={posted ? "Invoice posted" : "Review invoice"}
      description={
        posted
          ? posted.doc_number
          : "Choose payment and date, then review before posting."
      }
      size="lg"
      pending={posting.isPending || posting.isRetained()}
      footer={null}
      showMobileClose={false}
    >
      {posted ? (
        <div className="flex flex-col gap-4">
          <Alert>
            <AlertTitle>Invoice {posted.doc_number} posted</AlertTitle>
            <AlertDescription>
              The invoice, stock and payment entries were saved together. The
              draft is closed and the posted invoice cannot be edited.
            </AlertDescription>
          </Alert>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/documents/$documentId"
              params={{ documentId: posted.id }}
              className={buttonVariants()}
            >
              View invoice
            </Link>
            {Array.isArray(posted.lines) &&
            Array.isArray(posted.settlements) ? (
              <InvoicePrint
                key={posted.id}
                document={posted}
                shopName={settings.data?.shop_name || undefined}
                pdf={{
                  canExport:
                    user?.capabilities?.includes("document_export") ?? false,
                  onReload: () => fetchDocument(posted.id),
                }}
              />
            ) : null}
            <Link
              {...newInvoiceLink()}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              New invoice
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex min-h-full flex-col gap-5">
          {promotionChanged ? (
            <Alert variant="warning">
              <AlertTitle>Promotion review changed</AlertTitle>
              <AlertDescription>
                The server promotion changed. Review the renewed total and
                payment before posting again.
              </AlertDescription>
              <Button
                type="button"
                variant="outline"
                className="mt-2"
                disabled={totals.promotionPending || !totals.promotionToken}
                onClick={() => setPromotionChanged(false)}
              >
                Review renewed promotion
              </Button>
            </Alert>
          ) : null}
          <StepFlow
            pending={locked}
            fill
            step={step}
            onStepChange={setStep}
            onClose={() => changeOpen(false)}
            finalAction={
              <Button
                type="button"
                disabled={posting.isPending || (!posting.uncertain && !canPost)}
                onClick={post}
              >
                {posting.isPending ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Posting…
                  </>
                ) : posting.uncertain ? (
                  "Retry same invoice"
                ) : (
                  "Post invoice"
                )}
              </Button>
            }
            steps={[
              {
                title: "Payment & date",
                description: "Choose the period, transaction date and payment.",
                valid: canPost || posting.uncertain,
                hint: paymentHint,
              },
              {
                title: "Review invoice",
                description: "Check the invoice before posting.",
              },
            ]}
          >
            <StepPanel step={0}>
              <fieldset
                disabled={locked}
                className="flex min-w-0 flex-col gap-5"
              >
                <div className="flex items-center justify-between gap-4 border-b pb-3 text-base font-medium">
                  <span>Amount due</span>
                  {totals.draftNet ? (
                    <MoneyText value={totals.draftNet} />
                  ) : (
                    "Complete the invoice lines first"
                  )}
                </div>
                <PeriodField
                  id="invoice-period"
                  value={periodId}
                  onChange={setPeriodId}
                />
                <PostingDateFields
                  date={transactionDate}
                  idPrefix="invoice"
                  pending={locked}
                />
                {customerHasOverdue ? (
                  <Alert variant="warning">
                    <AlertTitle>Customer has overdue receivables</AlertTitle>
                    <AlertDescription>
                      Warning only. The server confirms the credit decision when
                      posting.
                    </AlertDescription>
                  </Alert>
                ) : null}
                {zeroNet ? (
                  <p className="text-sm text-foreground/80">
                    Promotion covers the full invoice. No payment is needed.
                  </p>
                ) : (
                  <SettlementFields
                    value={settlement}
                    onChange={setSettlement}
                    allowOnAccount
                    showCashSession
                    idPrefix="invoice-settle"
                  />
                )}
                {hasOnAccount && !partyId ? (
                  <p role="alert" className="text-sm text-destructive">
                    On-account invoices need a customer. Close this review and
                    choose a customer.
                  </p>
                ) : null}
                {hasOnAccount && user?.role === "owner" ? (
                  <FieldGroup density="form-compact">
                    <Field>
                      <FieldLabel htmlFor="invoice-credit-override">
                        Credit override reason
                      </FieldLabel>
                      <Input
                        id="invoice-credit-override"
                        value={creditOverrideReason}
                        onChange={(event) =>
                          setCreditOverrideReason(event.target.value)
                        }
                        maxLength={500}
                        autoComplete="off"
                      />
                      <FieldDescription>
                        Leave blank normally. Required only when the owner
                        authorizes an over-limit on-account invoice.
                      </FieldDescription>
                    </Field>
                  </FieldGroup>
                ) : null}
              </fieldset>
            </StepPanel>
            <StepPanel step={1}>
              {!posting.attemptedReview ? (
                <PostingDateNotice date={transactionDate} />
              ) : null}
              {posting.uncertain ? (
                <Alert variant="warning">
                  <AlertTitle>Invoice outcome unknown</AlertTitle>
                  <AlertDescription>
                    The invoice may already be posted. Keep this review open and
                    retry the same invoice to recover it. The payment, lines and
                    retry key stay locked until the server confirms the saved
                    document.
                  </AlertDescription>
                </Alert>
              ) : null}
              <PostingReview
                items={posting.attemptedReview ?? reviewEntries(commandFor({}))}
                warning={
                  posting.attemptedReview ? undefined : (
                    <Alert>
                      <AlertTitle>
                        Ready to post
                        {totals.draftNet ? ` QAR ${totals.draftNet}` : ""}
                      </AlertTitle>
                      <AlertDescription>
                        Posting creates the invoice, reduces stock and records
                        its payment and accounting entries. It cannot be edited
                        afterward; the draft closes.
                      </AlertDescription>
                    </Alert>
                  )
                }
              />
              {!posting.uncertain && posting.error ? (
                <ErrorAlert error={posting.error} title="Invoice not posted" />
              ) : null}
            </StepPanel>
          </StepFlow>
        </div>
      )}
    </FormSheet>
  )
}
