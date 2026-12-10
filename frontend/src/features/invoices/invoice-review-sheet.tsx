import { useState, type FormEvent } from "react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"

import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RECORD_ROW_VALUE,
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  buildSaleCommand,
  hasLineDiscounts,
  isStalePromotionPreview,
  saleCanPost,
  type CartLine,
  type SaleDraftLink,
} from "@/features/sell/sale-lines"
import { useSalePosting } from "@/features/sell/use-sale-posting"
import { promotionPreviewQueryRoot } from "@/features/sell/use-sale-totals"
import { fetchOpenPeriods } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useShop } from "@/lib/business-type"
import { newIdempotencyKey } from "@/lib/idempotency"
import { INVOICE_DRAFT_POSTING_REJECTIONS } from "@/lib/invoice-drafts"
import { moneyEqual, moneyPositive, zeroMoney } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type { TransactionDateInput } from "@/lib/transaction-date"
import type { DocumentView } from "@/lib/types"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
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
type InvoiceReviewTotals = {
  draftGross: string | null
  draftNet: string | null
  /** Total staff line discounts (zero for none). */
  lineDiscount?: string | null
  cartSettled: boolean
  promotionToken: string | null | undefined
  promotionPending: boolean
  promotionError: boolean
}

/**
 * Saves an invoice draft in one sheet: date, payment terms and payment, with
 * the amount due and Save invoice in the footer. It posts through the shared
 * counter-sale posting hook with the draft link, so an uncertain outcome
 * resends the identical command and key and a recognized rejection keeps
 * every entry for correction. The server consumes the draft in the posting
 * transaction; the editor then opens the saved invoice.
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
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The saved draft and the version the sheet was opened on. */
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
}) {
  const { user } = useAuth()
  const { warranties } = useShop().features
  const queryClient = useQueryClient()
  // Price changes, packs and promotion replacement follow the per-person
  // price permission.
  const canOverridePrice = can(user, "price_override")
  const [idempotencyKey] = useState(() => newIdempotencyKey("si"))
  const [periodId, setPeriodId] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [creditOverrideReason, setCreditOverrideReason] = useState("")
  const [promotionChanged, setPromotionChanged] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const partyId = state.party_id ?? ""
  const hasDevice = lines.some((line) => line.kind === "device")
  const transactionDate = useTransactionDate(periodId, {
    workflow: "sale",
    variantIds: lines.flatMap((line) =>
      line.kind === "accessory" ? [line.variant_id] : []
    ),
    unsupportedReason:
      warranties && (hasDevice || state.warranty_policy_id)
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
        void queryClient.invalidateQueries({
          queryKey: promotionPreviewQueryRoot(),
        })
      }
      onRejected(error)
    },
    onPosted: (document) => {
      transactionDate.reset()
      void transactionDate.refresh()
      onPosted(document)
    },
  })

  useRetainedPostingGuard(posting.isRetained)

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const hasOnAccount = Boolean(settlement.on_account.trim())
  const zeroNet =
    totals.draftNet !== null && moneyEqual(totals.draftNet, zeroMoney())
  const lineDiscounts = hasLineDiscounts(lines)
  const staffDiscounted =
    lineDiscounts || moneyPositive(state.discount.trim() || zeroMoney())
  // Terms follow the transaction date chosen here (shop business date).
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
  const { markTouched: markPeriodTouched, isDefault: periodIsDefault } =
    useDefaultPeriod({
      periods: periods.data,
      effectiveDate: transactionDate.state.effectiveDate,
      value: periodId,
      onChange: setPeriodId,
      locked: locked || !open,
    })

  const periodError = periodId ? null : "Choose an open accounting period."
  const paymentError =
    hasOnAccount && !partyId
      ? "On-account invoices need a customer."
      : !zeroNet &&
          totals.draftNet &&
          !(tenderTotal && moneyEqual(totals.draftNet, tenderTotal))
        ? `Payment must equal ${shopCurrency()} ${totals.draftNet}.`
        : null
  const otherError = lines.some((line) => line.price_needs_confirmation)
    ? "Confirm changed prices in the editor first."
    : !totals.draftNet
      ? "Complete the invoice lines first."
      : null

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

  function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setShowErrors(true)
    markPeriodTouched()
    posting.submit(() => {
      if (!canPost || !draftLink) return null
      let transaction: TransactionDateInput
      try {
        transaction = transactionDate.prepare()
      } catch {
        return null
      }
      return { command: commandFor(transaction), review: [] }
    })
  }

  function changeOpen(next: boolean) {
    if (next) {
      onOpenChange(true)
      return
    }
    if (posting.isPending || posting.isRetained()) return
    setShowErrors(false)
    onOpenChange(false)
  }

  return (
    <RecordAddSheet
      icon={Invoice01Icon}
      open={open}
      onOpenChange={changeOpen}
      title="Save invoice"
      description={customerLabel ?? "Walk-in"}
      keepMounted
      pending={posting.isPending || posting.isRetained()}
      form={{ onSubmit: post, noValidate: true }}
      footer={
        <RecordAddFooter
          summary={
            <>
              Amount due{" "}
              {totals.draftNet ? <MoneyText value={totals.draftNet} /> : "—"}
            </>
          }
        >
          <Button type="submit" disabled={posting.isPending}>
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
        </RecordAddFooter>
      }
    >
      <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
        <RecordSections>
          <RecordFieldSection title="Invoice">
            <RecordFieldRow label="Customer" htmlFor="invoice-customer">
              <span
                id="invoice-customer"
                className={cn(
                  RECORD_ROW_VALUE,
                  "flex-col items-start justify-center"
                )}
              >
                <span>{customerLabel ?? "Walk-in"}</span>
                {customerHasOverdue ? (
                  <span className="text-sm text-muted-foreground">
                    Has overdue invoices
                  </span>
                ) : null}
              </span>
            </RecordFieldRow>
            <PostingDateRows
              date={transactionDate}
              idPrefix="invoice"
              pending={locked}
              showErrors={showErrors}
              period={{
                value: periodId,
                onChange: (value) => {
                  markPeriodTouched()
                  setPeriodId(value)
                },
                periods: periods.data,
                automatic: periodIsDefault,
                error: showErrors ? periodError : null,
              }}
            />
            {termsText ? (
              <RecordFieldRow
                label="Payment terms"
                htmlFor="invoice-terms"
                invalid={Boolean(termsError)}
              >
                <span id="invoice-terms" className={RECORD_ROW_VALUE}>
                  {termsText}
                </span>
                {termsError ? <FieldError>{termsError}</FieldError> : null}
              </RecordFieldRow>
            ) : null}
          </RecordFieldSection>

          <RecordFieldSection title="Payment">
            {zeroNet ? (
              <p className="text-sm text-muted-foreground">
                {staffDiscounted ? "Discounts cover" : "Promotion covers"} the
                full invoice.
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
            {hasOnAccount && user?.role === "owner" ? (
              <RecordFieldRow
                label="Reason for extra credit"
                htmlFor="invoice-credit-override"
              >
                <Input
                  id="invoice-credit-override"
                  value={creditOverrideReason}
                  onChange={(event) =>
                    setCreditOverrideReason(event.target.value)
                  }
                  placeholder="Only to go over the credit limit"
                  maxLength={500}
                  autoComplete="off"
                />
              </RecordFieldRow>
            ) : null}
            {showErrors && paymentError ? (
              <FieldError>{paymentError}</FieldError>
            ) : null}
          </RecordFieldSection>

          {promotionChanged ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="alert" className="text-sm text-destructive">
                Promotion changed. Check the total and payment.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={totals.promotionPending || !totals.promotionToken}
                onClick={() => setPromotionChanged(false)}
              >
                Use new total
              </Button>
            </div>
          ) : null}
          {showErrors && otherError ? (
            <p role="alert" className="text-sm text-destructive">
              {otherError}
            </p>
          ) : null}
          {posting.uncertain ? (
            <p role="status" className="text-sm text-muted-foreground">
              We couldn't confirm this was saved. Try again — it won't be saved
              twice.
            </p>
          ) : null}
          {!posting.uncertain && posting.error ? (
            <ErrorAlert error={posting.error} title="Invoice not saved" />
          ) : null}
        </RecordSections>
      </fieldset>
    </RecordAddSheet>
  )
}
