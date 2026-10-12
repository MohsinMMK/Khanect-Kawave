import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useEffect, useRef, useState } from "react"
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
import { saleTillLabel } from "@/features/sell/sale-payments"
import {
  buildSaleCommand,
  hasLineDiscounts,
  isStalePromotionPreview,
  saleCanPost,
  saleReviewItems,
  type CartLine,
  type SaleDraftLink,
} from "@/features/sell/sale-lines"
import { useSalePosting } from "@/features/sell/use-sale-posting"
import { promotionPreviewQueryRoot } from "@/features/sell/use-sale-totals"
import { fetchCashSessions, fetchOpenPeriods } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { newIdempotencyKey } from "@/lib/idempotency"
import { INVOICE_DRAFT_POSTING_REJECTIONS } from "@/lib/invoice-drafts"
import { moneyEqual, moneyPositive } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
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
import { PostedInvoiceActions } from "./posted-invoice-actions"
import {
  invoiceTermsOverride,
  type InvoiceEditorState,
} from "./invoice-editor-model"
import {
  invoiceTermsError,
  plannedInvoiceTerms,
  plannedTermsText,
} from "./invoice-terms"

/** Live totals from the editor's shared sale totals hook. */
export type InvoiceReviewTotals = {
  draftGross: string | null
  draftNet: string | null
  /** Total staff line discounts ("0.00" for none). */
  lineDiscount?: string | null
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
  customerTermsDays = null,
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
  /** The customer's effective terms in days; null for a walk-in invoice. */
  customerTermsDays?: number | null
  totals: InvoiceReviewTotals
  onPosted: (document: DocumentView) => void
  onRejected: (error: unknown) => void
  /** Leaves the editor after a committed posting. */
  onClose: () => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Price changes, packs and promotion replacement follow the per-person
  // price permission.
  const canOverridePrice = can(user, "price_override")
  const [idempotencyKey] = useState(() => newIdempotencyKey("si"))
  const [step, setStep] = useState(0)
  const [periodId, setPeriodId] = useState("")
  const [reviewPeriodLabel, setReviewPeriodLabel] = useState<string>()
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [creditOverrideReason, setCreditOverrideReason] = useState("")
  const [promotionChanged, setPromotionChanged] = useState(false)
  const [posted, setPosted] = useState<DocumentView | null>(null)
  const successHeading = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open && posted) successHeading.current?.focus()
  }, [open, posted])
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const cashSessions = useQuery({
    queryKey: keys.cash,
    queryFn: fetchCashSessions,
    enabled: open,
  })
  const tillSession = cashSessions.data?.find(
    (session) => session.id === settlement.cash_session_id
  )
  const tillLabel = tillSession ? saleTillLabel(tillSession) : undefined
  const partyId = state.party_id ?? ""
  const hasDevice = lines.some((line) => line.kind === "device")
  const transactionDate = useTransactionDate(periodId, {
    workflow: "sale",
    variantIds: lines.flatMap((line) =>
      line.kind === "accessory" ? [line.variant_id] : []
    ),
    unsupportedReason:
      hasDevice || state.warranty_policy_id
        ? "Sales with warranty devices can only use today’s date."
        : buildSettlements(settlement, true).some(
              (entry) =>
                entry.method === "cash" || entry.method === "card_terminal"
            )
          ? "Past-dated sales must be paid by bank transfer or put on account."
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

  useRetainedPostingGuard(posting.isRetained)

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const hasOnAccount = Boolean(settlement.on_account.trim())
  const zeroNet = totals.draftNet === "0.00"
  const lineDiscounts = hasLineDiscounts(lines)
  const staffDiscounted =
    lineDiscounts || moneyPositive(state.discount.trim() || "0.00")
  // Terms follow the transaction date chosen here (Qatar business date).
  const invoiceDate =
    transactionDate.state.effectiveDate ??
    transactionDate.rules?.businessToday ??
    null
  const customerInvoice = Boolean(partyId) && customerTermsDays !== null
  const termsError = customerInvoice
    ? invoiceTermsError(state.terms, invoiceDate)
    : null
  const termsText = customerInvoice
    ? plannedTermsText(
        plannedInvoiceTerms(customerTermsDays ?? 0, state.terms, invoiceDate)
      )
    : null
  const canPost =
    !termsError &&
    saleCanPost({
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
  const { markTouched: markPeriodTouched } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: transactionDate.state.effectiveDate,
    value: periodId,
    onChange: setPeriodId,
    locked: locked || !open || step > 0,
  })
  const periodLabel =
    reviewPeriodLabel ??
    periods.data?.find((item) => item.id === periodId)?.name
  const reviewedPeriodUnavailable = Boolean(
    reviewPeriodLabel &&
    periods.isSuccess &&
    !periods.data.some((period) => period.id === periodId)
  )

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
      // The server rejects a reason when line discounts replace promotions.
      manualDiscountReason:
        canOverridePrice && !lineDiscounts ? state.manual_discount_reason : "",
      creditOverrideReason:
        hasOnAccount && user?.role === "owner" ? creditOverrideReason : "",
      lines,
      settlements: buildSettlements(settlement, true),
      customerReference: state.customer_reference,
      customerNotes: state.customer_notes,
      paymentTerms: invoiceTermsOverride(state),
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
        tillLabel,
      }),
      ...(lineDiscounts && totals.lineDiscount
        ? [
            {
              label: "Line discounts",
              value: totals.lineDiscount,
              money: true,
            },
          ]
        : []),
      ...(termsText ? [{ label: "Payment terms", value: termsText }] : []),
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
          "Choose the period, make the payment match the total, and pick a customer for on-account invoices"
        )
        return null
      }
      let transaction: TransactionDateInput
      try {
        transaction = transactionDate.prepare()
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Could not use this date"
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

  const paymentHint = termsError
    ? `Payment terms: ${termsError}`
    : !periodId
      ? "Choose an open accounting period."
      : hasOnAccount && !partyId
        ? "On-account invoices need a customer. Close this review and choose one."
        : lines.some((line) => line.price_needs_confirmation)
          ? "Confirm changed prices in the editor first."
          : totals.draftNet &&
              tenderTotal &&
              !moneyEqual(totals.draftNet, tenderTotal)
            ? `Payment must equal QAR ${totals.draftNet}.`
            : zeroNet
              ? "Choose an open accounting period."
              : "Record how the invoice is paid; the amounts must equal the total."

  return (
    <FormSheet
      open={open}
      onOpenChange={changeOpen}
      title={posted ? "Invoice saved" : "Review invoice"}
      description={
        posted
          ? posted.doc_number
          : "Choose payment and date, then check the invoice before saving."
      }
      size="lg"
      pending={posting.isPending || posting.isRetained()}
      footer={null}
      showMobileClose={false}
    >
      {posted ? (
        <div className="flex flex-col gap-4">
          <Alert>
            <AlertTitle
              ref={successHeading}
              role="heading"
              aria-level={2}
              tabIndex={-1}
            >
              Invoice {posted.doc_number} saved
            </AlertTitle>
            <AlertDescription>
              The invoice, stock and payment were saved together. The draft is
              closed and the invoice cannot be edited.
            </AlertDescription>
          </Alert>
          <PostedInvoiceActions document={posted}>
            <Link
              {...newInvoiceLink()}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              Create another
            </Link>
          </PostedInvoiceActions>
        </div>
      ) : (
        <div className="flex min-h-full flex-col gap-4">
          {promotionChanged ? (
            <Alert variant="warning">
              <AlertTitle>Promotion changed. Check the total.</AlertTitle>
              <AlertDescription>
                Check the payment too before saving again.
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
            onStepChange={(next) => {
              if (step === 0 && next > 0) {
                markPeriodTouched()
                setReviewPeriodLabel(periodLabel)
              }
              setStep(next)
            }}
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
                    Saving…
                  </>
                ) : posting.uncertain ? (
                  "Try again"
                ) : (
                  "Save invoice"
                )}
              </Button>
            }
            steps={[
              {
                title: "Payment & date",
                description: "Choose the accounting period, date and payment.",
                valid: canPost || posting.uncertain,
                hint: paymentHint,
              },
              {
                title: "Review invoice",
                description: "Check the invoice before saving.",
              },
            ]}
          >
            <StepPanel step={0}>
              <fieldset
                disabled={locked}
                className="flex min-w-0 flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-4 border-b pb-3 text-base font-medium">
                  <span>Amount due</span>
                  {totals.draftNet ? (
                    <MoneyText value={totals.draftNet} />
                  ) : (
                    "Complete the invoice lines first"
                  )}
                </div>
                <FieldGroup density="compact">
                  <PeriodField
                    id="invoice-period"
                    value={reviewedPeriodUnavailable ? "" : periodId}
                    onChange={(value) => {
                      markPeriodTouched()
                      setReviewPeriodLabel(undefined)
                      setPeriodId(value)
                    }}
                  />
                  {reviewedPeriodUnavailable ? (
                    <p className="text-sm text-muted-foreground">
                      Selected accounting period: {periodLabel}. It is
                      unavailable; choose another accounting period to continue.
                    </p>
                  ) : null}
                </FieldGroup>
                <PostingDateFields
                  date={transactionDate}
                  idPrefix="invoice"
                  pending={locked}
                />
                {termsText ? (
                  <div className="flex flex-col gap-1 text-sm">
                    <span className="font-medium">Payment terms</span>
                    <span>{termsText}</span>
                    {termsError ? (
                      <p role="alert" className="text-destructive">
                        {termsError} Close this review and change the due date,
                        or choose another date.
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {customerHasOverdue ? (
                  <Alert variant="warning">
                    <AlertTitle>
                      This customer has overdue unpaid invoices
                    </AlertTitle>
                    <AlertDescription>
                      Warning only. The credit limit is checked when you save.
                    </AlertDescription>
                  </Alert>
                ) : null}
                {zeroNet ? (
                  <p className="text-sm text-foreground/80">
                    {staffDiscounted ? "Discounts cover" : "Promotion covers"}{" "}
                    the full invoice. No payment is needed.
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
                        Reason for extra credit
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
                        Leave blank normally. Needed only when the owner lets
                        this customer go over their credit limit.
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
                  <AlertTitle>
                    We couldn't confirm the invoice was saved
                  </AlertTitle>
                  <AlertDescription>
                    The invoice may already be saved. Keep this review open and
                    try again — it won't be saved twice. The payment and items
                    stay locked until the invoice is confirmed.
                  </AlertDescription>
                </Alert>
              ) : null}
              <PostingReview
                items={posting.attemptedReview ?? reviewEntries(commandFor({}))}
                warning={
                  posting.attemptedReview ? undefined : (
                    <Alert>
                      <AlertTitle>
                        Ready to save
                        {totals.draftNet ? ` QAR ${totals.draftNet}` : ""}
                      </AlertTitle>
                      <AlertDescription>
                        Saving creates the invoice, reduces stock and records
                        the payment. It cannot be edited afterward; the draft
                        closes.
                      </AlertDescription>
                    </Alert>
                  )
                }
              />
              {!posting.uncertain && posting.error ? (
                <ErrorAlert error={posting.error} title="Invoice not saved" />
              ) : null}
            </StepPanel>
          </StepFlow>
        </div>
      )}
    </FormSheet>
  )
}
