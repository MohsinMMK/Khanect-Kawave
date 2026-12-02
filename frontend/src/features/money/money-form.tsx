import { useRef, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { IconSvgElement } from "@hugeicons/react"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { PostingDateRows } from "@/components/posting-date-row"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchOpenPeriods,
  fetchParties,
  fetchPartyOpenDocuments,
  fetchSalesChannels,
} from "@/lib/api"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  addMoney,
  formatMoney,
  moneyAtLeast,
  moneyDecimalsRule,
  moneyPositive,
  parseStaffMoney,
  zeroMoney,
} from "@/lib/money"
import { shopMoneyScale } from "@/lib/shop-location"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import { useShopCapabilities } from "@/lib/settings-query"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementEntered,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  HistoricalMoneyOperation,
  TransactionDateInput,
} from "@/lib/transaction-date"
import { fetchTransactionDateReadiness } from "@/lib/transaction-date-api"
import type { DocumentView } from "@/lib/types"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"

import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"

export type MoneyFormPayload = TransactionDateInput & {
  period_id: string
  party_id: string
  settlements: ReturnType<typeof buildSettlements>
  allocations: { document_id: string; amount: string }[]
  memo?: string
  /** What a delivery app kept from a payout (customer receipts only). */
  commission_amount?: string
  idempotency_key: string
}

export type MoneyFormProps = {
  title: string
  icon: IconSvgElement
  historicalOperation?: HistoricalMoneyOperation
  partyMode: "customer" | "supplier"
  allowAllocations: boolean
  allocateKind?: "receivable" | "payable"
  /**
   * Customer receipts: when the customer is a delivery app, the payout may
   * name the commission the app kept. The receipt then clears the payout
   * plus the commission, and the commission is an expense.
   */
  allowCommission?: boolean
  submitLabel: string
  /** The toast after a save, e.g. "Payment saved." */
  savedMessage: string
  initialPartyId?: string
  /** Defaults to open: the sheet is the whole task. */
  open?: boolean
  onClose?: () => void
  onCloseComplete?: () => void
  onSaved?: (document: DocumentView) => void
  onSubmit: (payload: MoneyFormPayload) => Promise<DocumentView>
}

/** How a typed amount may be written, at the shop currency's minor units. */
function amountFormatMessage(scale = shopMoneyScale()): string {
  return scale === 0
    ? "Enter a whole amount."
    : `Enter an amount ${moneyDecimalsRule(scale)}.`
}

/**
 * One payment task in one record sheet: who, how it was paid, what it pays
 * off and the date, then a single save. The command is frozen at dispatch:
 * an unconfirmed outcome locks every field and retries the same payload and
 * key, so the payment is never saved twice.
 */
export function MoneyForm({
  title,
  icon,
  historicalOperation,
  partyMode,
  allowAllocations,
  allocateKind,
  allowCommission = false,
  submitLabel,
  savedMessage,
  initialPartyId,
  open = true,
  onClose,
  onCloseComplete,
  onSaved,
  onSubmit,
}: MoneyFormProps) {
  const queryClient = useQueryClient()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  // Same cached readiness the date rules use; refunds have no date rules and
  // still need today's date to pick the open period.
  const businessDate = useQuery({
    queryKey: keys.transactionDate,
    queryFn: fetchTransactionDateReadiness,
  })
  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState(initialPartyId ?? "")
  const [allocDoc, setAllocDoc] = useState("")
  const [allocAmt, setAllocAmt] = useState("")
  const [memo, setMemo] = useState("")
  const [commissionAmt, setCommissionAmt] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [submitted, setSubmitted] = useState(false)
  const moneyKey = useIdempotencyKey("mo")
  const transactionDate = useTransactionDate(periodId, {
    workflow: historicalOperation,
    unsupportedReason: buildSettlements(settlement, false).some(
      (entry) => entry.method !== "bank_transfer"
    )
      ? "Past-dated payments must be made by bank transfer."
      : null,
  })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const taskEpoch = useRef(sessionRuntime.getSnapshot().epoch)
  const attemptedCommand = useRef<MoneyFormPayload | null>(null)
  // The invoice number named by the in-flight command, so the locked footer
  // keeps describing it even if the unpaid list changes underneath.
  const [attemptedDocNumber, setAttemptedDocNumber] = useState<string | null>(
    null
  )
  const [uncertain, setUncertain] = useState(false)
  const editsLocked = () =>
    pendingRef.current || attemptedCommand.current !== null
  // Identity of the last saved payment. Late refresh failures report only
  // while their own save is still the latest one.
  const postedDocumentId = useRef<string | null>(null)
  const partyLabel = partyMode === "customer" ? "Customer" : "Supplier"
  const fieldId = title.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const openDocs = useQuery({
    queryKey: keys.partyOpenDocuments(partyId, allocateKind ?? ""),
    queryFn: () =>
      fetchPartyOpenDocuments(partyId, allocateKind ?? "receivable"),
    enabled: allowAllocations && Boolean(partyId && allocateKind),
  })
  // Channels exist only where the shop takes delivery orders.
  const delivery = useShopCapabilities().delivery
  const salesChannels = useQuery({
    queryKey: keys.salesChannels,
    queryFn: fetchSalesChannels,
    enabled: allowCommission && partyMode === "customer" && delivery,
  })
  // Turned-off apps still pay out what they owe, so any channel counts.
  const partyChannel = allowCommission
    ? ((salesChannels.data ?? []).find(
        (channel) => partyId !== "" && channel.customer_id === partyId
      ) ?? null)
    : null

  useRetainedPostingGuard(
    () => pendingRef.current || attemptedCommand.current !== null
  )

  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate:
      transactionDate.state.effectiveDate ?? businessDate.data?.today,
    value: periodId,
    onChange: setPeriodId,
    locked: pending || uncertain,
  })

  const dirty = Boolean(
    transactionDate.dirty ||
    (periodId && !periodIsDefault) ||
    partyId !== (initialPartyId ?? "") ||
    allocDoc ||
    allocAmt ||
    commissionAmt.trim() ||
    memo.trim() ||
    settlementEntered(settlement)
  )

  const isPartyChoice = (party: {
    is_active: boolean
    is_customer: boolean
    is_supplier: boolean
  }) =>
    party.is_active &&
    (partyMode === "customer" ? party.is_customer : party.is_supplier)

  if (
    !pending &&
    !uncertain &&
    partyId &&
    parties.isSuccess &&
    !parties.data.some((party) => party.id === partyId && isPartyChoice(party))
  ) {
    setPartyId("")
    setAllocDoc("")
    setAllocAmt("")
    setCommissionAmt("")
  }

  const tenderTotal = settlementsDraftTotal(settlement, false)
  const commissionTrimmed = partyChannel ? commissionAmt.trim() : ""
  const commissionParsed = commissionTrimmed
    ? parseStaffMoney(commissionTrimmed)
    : null
  const commissionError = (() => {
    if (!commissionTrimmed) return null
    if (commissionParsed === null) return amountFormatMessage()
    if (commissionParsed.startsWith("-"))
      return "The commission cannot be negative."
    return null
  })()
  const commission =
    commissionParsed && !commissionError && moneyPositive(commissionParsed)
      ? commissionParsed
      : null
  // What the receipt clears for the customer: the money and the commission.
  const clearedTotal =
    tenderTotal != null && commission
      ? addMoney(tenderTotal, commission)
      : tenderTotal
  const selectedOpenDoc = (openDocs.data ?? []).find(
    (item) => item.document_id === allocDoc
  )
  const allocationOpenAmount = selectedOpenDoc?.open_amount
  const selectedDocNumber = selectedOpenDoc?.doc_number ?? allocDoc
  const allocTrimmed = allocAmt.trim()
  const allocParsed = parseStaffMoney(allocAmt)
  const docUnavailable =
    "That invoice or purchase is no longer available. Choose another one."
  const allocationError = (() => {
    if (!allowAllocations) return null
    if (allocTrimmed && !allocDoc)
      return "Choose the invoice or purchase this amount is for."
    if (!allocDoc) return null
    if (openDocs.isError)
      return "Unpaid invoices and purchases could not be loaded. Try again to check this amount."
    if (openDocs.isPending)
      return "Loading unpaid invoices and purchases to check this amount."
    if (!allocTrimmed)
      return selectedOpenDoc
        ? `Enter the amount to apply to ${selectedOpenDoc.doc_number}.`
        : docUnavailable
    if (allocParsed === null) return amountFormatMessage()
    if (allocParsed.startsWith("-")) return "The amount cannot be negative."
    if (!moneyPositive(allocParsed)) return "The amount must be more than zero."
    if (tenderTotal == null)
      return "Enter valid payment amounts before applying them."
    if (!moneyAtLeast(clearedTotal ?? tenderTotal, allocParsed))
      return commission
        ? `The amount is more than the payment and commission of ${formatMoney(clearedTotal ?? tenderTotal)}.`
        : `The amount is more than the payment of ${formatMoney(tenderTotal)}.`
    if (allocationOpenAmount == null) return docUnavailable
    if (!moneyAtLeast(allocationOpenAmount, allocParsed))
      return `The amount is more than the ${formatMoney(allocationOpenAmount)} still owed on ${selectedDocNumber}.`
    return null
  })()
  const allocationValid =
    !allocDoc ||
    (allocParsed !== null &&
      moneyPositive(allocParsed) &&
      moneyAtLeast(clearedTotal ?? "", allocParsed) &&
      moneyAtLeast(allocationOpenAmount ?? "", allocParsed))
  const canPost = Boolean(
    transactionDate.canPost &&
    periodId &&
    partyId &&
    tenderTotal &&
    hasValidSettlements(settlement, false) &&
    allocationValid &&
    commissionError === null &&
    (!allocAmt.trim() || allocDoc)
  )
  const summaryDocNumber =
    selectedOpenDoc?.doc_number ??
    (pending || uncertain ? attemptedDocNumber : null)
  const allocationSummary =
    allowAllocations && allocDoc && allocAmt.trim()
      ? summaryDocNumber
        ? `${formatMoney(allocParsed ?? allocTrimmed)} to ${summaryDocNumber}`
        : openDocs.isError
          ? "Not checked — unpaid invoices and purchases could not be loaded"
          : openDocs.isPending
            ? "Not checked — loading unpaid invoices and purchases"
            : "Unavailable — choose the invoice or purchase again"
      : null
  const shownPayment =
    tenderTotal && moneyPositive(tenderTotal) ? tenderTotal : null
  const paymentShown = shownPayment !== null
  const paymentSummary = shownPayment
    ? commission
      ? `${formatMoney(shownPayment)} + ${formatMoney(commission)} commission`
      : formatMoney(shownPayment)
    : null
  const footerSummary = paymentSummary
    ? allocationSummary
      ? `${paymentSummary} · ${allocationSummary}`
      : paymentSummary
    : null

  const chooseParty = (next: string) => {
    if (editsLocked() || (!next && (parties.isError || parties.isFetching)))
      return
    setPartyId(next)
    setAllocDoc("")
    setAllocAmt("")
    setCommissionAmt("")
  }

  const chooseAllocDoc = (next: string) => {
    if (editsLocked() || (!next && (openDocs.isError || openDocs.isFetching)))
      return
    setAllocDoc(next)
    const row = (openDocs.data ?? []).find((item) => item.document_id === next)
    setAllocAmt(row?.open_amount ?? "")
  }

  const submit = async () => {
    if (
      pendingRef.current ||
      sessionRuntime.getSnapshot().epoch !== taskEpoch.current
    )
      return
    setSubmitted(true)
    // An incomplete form marks its own fields; nothing is sent.
    if (!attemptedCommand.current && !canPost) {
      setError(null)
      return
    }
    setError(null)
    pendingRef.current = true
    if (!attemptedCommand.current)
      setAttemptedDocNumber(selectedOpenDoc?.doc_number ?? null)
    setPending(true)
    const dispatchEpoch = taskEpoch.current
    const retrying = attemptedCommand.current !== null
    let refreshOwnerId: string | null = null
    const reportRefreshFailure = () => {
      if (
        sessionRuntime.getSnapshot().epoch === dispatchEpoch &&
        refreshOwnerId !== null &&
        postedDocumentId.current === refreshOwnerId
      )
        toast.warning(
          "Payment saved. Reload the page to see the latest details."
        )
    }
    let dispatched = false
    let succeeded = false
    try {
      // Prepare before dispatch. Explicit retry never reads today's draft or
      // date/prerequisite rules. Freeze every payload level, including key.
      const command = attemptedCommand.current ?? {
        ...(historicalOperation ? transactionDate.prepare() : {}),
        period_id: periodId,
        party_id: partyId,
        settlements: buildSettlements(settlement, false),
        allocations:
          allocDoc && allocAmt
            ? [
                {
                  document_id: allocDoc,
                  amount: parseStaffMoney(allocAmt) ?? allocAmt,
                },
              ]
            : [],
        ...(memo.trim() ? { memo: memo.trim() } : {}),
        ...(commission ? { commission_amount: commission } : {}),
        idempotency_key: moneyKey.key,
      }
      command.settlements.forEach(Object.freeze)
      command.allocations.forEach(Object.freeze)
      Object.freeze(command.settlements)
      Object.freeze(command.allocations)
      Object.freeze(command)
      attemptedCommand.current = command
      dispatched = true
      const document = await onSubmit(command)
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      // Missing success bodies are uncertain too (including HTTP 204).
      if (!document?.id || !document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      succeeded = true
      attemptedCommand.current = null
      setUncertain(false)
      setSubmitted(false)
      refreshOwnerId = document.id
      postedDocumentId.current = document.id
      transactionDate.reset()
      void transactionDate.refresh().catch(reportRefreshFailure)
      setPeriodId("")
      resetPeriodDefault()
      setPartyId(initialPartyId ?? "")
      setAllocDoc("")
      setAllocAmt("")
      setCommissionAmt("")
      setMemo("")
      setSettlement(EMPTY_SETTLEMENT)
      moneyKey.rotate()
      let cacheUpdated = true
      try {
        queryClient.setQueryData(keys.document(document.id), document)
        // Registers, invoice balances, the till, Home and reports changed.
        // The parties prefix covers this customer or supplier's statement
        // and open documents.
        void refreshAfterPosting(queryClient).then((refreshed) => {
          if (!refreshed) reportRefreshFailure()
        })
      } catch {
        cacheUpdated = false
      }
      if (cacheUpdated) toast.success(savedMessage)
      else
        toast.warning(
          "Payment saved. Reload the page to see the latest details."
        )
      onSaved?.(document)
    } catch (err) {
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      // UI/cache failure after authoritative success is not another attempt.
      // Current rejection cannot erase an older unknown; mismatch may itself
      // follow a prior commit. No replacement-key escape.
      if (succeeded) {
        toast.warning(
          "Payment saved. Reload the page to see the latest details."
        )
      } else {
        const keepCommand =
          dispatched &&
          (retrying ||
            !isDefiniteRejection(err, { 400: ["unbalanced_journal"] }))
        if (!keepCommand) attemptedCommand.current = null
        setUncertain(keepCommand)
        setError(errorMessage(err, "The payment wasn't saved. Try again."))
      }
    } finally {
      pendingRef.current = false
      if (sessionRuntime.getSnapshot().epoch === dispatchEpoch) {
        setPending(false)
      }
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submit()
  }

  // Discard drops the draft, so reopening the same task starts clean.
  const discardDraft = () => {
    if (editsLocked()) return
    transactionDate.reset()
    setPeriodId("")
    resetPeriodDefault()
    setPartyId(initialPartyId ?? "")
    setAllocDoc("")
    setAllocAmt("")
    setCommissionAmt("")
    setMemo("")
    setSettlement(EMPTY_SETTLEMENT)
    setSubmitted(false)
    setError(null)
  }

  const locked = pending || uncertain
  const partyMissing = submitted && !partyId
  const paymentMissing =
    submitted && (!paymentShown || !hasValidSettlements(settlement, false))
  const periodMissing = submitted && !periodId
  const partyOptions = (parties.data ?? [])
    .filter(isPartyChoice)
    .map((party) => ({ value: party.id, label: party.display_name }))

  return (
    <RecordAddSheet
      icon={icon}
      title={title}
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose?.()
      }}
      onCloseComplete={onCloseComplete}
      dirty={dirty}
      pending={locked}
      onDiscard={discardDraft}
      form={{ onSubmit: handleSubmit, noValidate: true }}
      footer={
        <RecordAddFooter summary={footerSummary}>
          <Button type="submit" disabled={pending}>
            {pending ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : (
              submitLabel
            )}
          </Button>
        </RecordAddFooter>
      }
    >
      <fieldset disabled={locked} className="contents">
        <RecordSections>
          {uncertain ? (
            <Alert variant="warning">
              <AlertTitle>We couldn’t confirm the payment was saved</AlertTitle>
              <AlertDescription>
                {error ? <span className="block">{error}</span> : null}
                Editing and closing are locked. Use {submitLabel} to try again —
                it won’t be saved twice.
              </AlertDescription>
            </Alert>
          ) : error ? (
            <Alert variant="destructive">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <RecordFieldSection title={partyLabel}>
            <RecordFieldRow
              label={partyLabel}
              htmlFor={`${fieldId}-party`}
              invalid={partyMissing}
            >
              <AppSelect
                id={`${fieldId}-party`}
                value={partyId}
                onChange={chooseParty}
                placeholder={`Choose ${partyMode}`}
                options={partyOptions}
                aria-invalid={partyMissing}
                aria-describedby={`${fieldId}-party-state`}
              />
              <div id={`${fieldId}-party-state`}>
                {parties.isFetching ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    Loading {partyMode}s…
                  </p>
                ) : parties.isError ? (
                  <Alert variant="destructive">
                    <AlertTitle>{partyLabel}s could not be loaded</AlertTitle>
                    <AlertDescription layout="inline-action">
                      Your choice is kept.
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void parties.refetch()
                        }}
                      >
                        Retry {partyMode}s
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : parties.isSuccess && partyOptions.length === 0 ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    No active {partyMode}s available.
                  </p>
                ) : partyMissing ? (
                  <FieldError>Choose a {partyMode}.</FieldError>
                ) : null}
              </div>
            </RecordFieldRow>
          </RecordFieldSection>

          <RecordFieldSection title="Payment">
            <SettlementFields
              value={settlement}
              onChange={(value) => {
                if (!editsLocked()) setSettlement(value)
              }}
              allowOnAccount={false}
              showCashSession
            />
            {paymentMissing ? (
              <FieldError>Enter a payment above zero.</FieldError>
            ) : null}
            {partyChannel ? (
              <RecordFieldRow
                label={`Commission kept by ${partyChannel.name}`}
                htmlFor={`${fieldId}-commission`}
                invalid={commissionError != null}
              >
                <Input
                  id={`${fieldId}-commission`}
                  value={commissionAmt}
                  onChange={(event) => {
                    if (!editsLocked()) setCommissionAmt(event.target.value)
                  }}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={zeroMoney()}
                  aria-invalid={commissionError != null}
                  aria-describedby={
                    commissionError ? `${fieldId}-commission-error` : undefined
                  }
                />
                {commissionError ? (
                  <FieldError id={`${fieldId}-commission-error`}>
                    {commissionError}
                  </FieldError>
                ) : null}
              </RecordFieldRow>
            ) : null}
            <RecordFieldRow label="Note" htmlFor={`${fieldId}-memo`}>
              <Input
                id={`${fieldId}-memo`}
                value={memo}
                onChange={(event) => {
                  if (!editsLocked()) setMemo(event.target.value)
                }}
                autoComplete="off"
                maxLength={500}
                placeholder="Optional"
              />
            </RecordFieldRow>
          </RecordFieldSection>

          {allowAllocations ? (
            <RecordFieldSection title="Applied to">
              <RecordFieldRow
                label="Unpaid invoice or purchase"
                htmlFor={`${fieldId}-adoc`}
              >
                <AppSelect
                  id={`${fieldId}-adoc`}
                  value={allocDoc}
                  onChange={chooseAllocDoc}
                  placeholder="Not applied"
                  clearLabel={allocDoc ? "Not applied" : undefined}
                  options={(openDocs.data ?? []).map((row) => ({
                    value: row.document_id,
                    label: `${row.doc_number} · still owed ${row.open_amount}`,
                  }))}
                  aria-describedby={`${fieldId}-adoc-state`}
                />
                <div id={`${fieldId}-adoc-state`}>
                  {openDocs.isFetching ? (
                    <p role="status" className="text-sm text-muted-foreground">
                      Loading unpaid invoices and purchases…
                    </p>
                  ) : openDocs.isError ? (
                    <Alert variant="destructive">
                      <AlertTitle>
                        Unpaid invoices and purchases could not be loaded
                      </AlertTitle>
                      <AlertDescription layout="inline-action">
                        Your choice is kept.
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void openDocs.refetch()
                          }}
                        >
                          Try again
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : openDocs.isSuccess && openDocs.data.length === 0 ? (
                    <p role="status" className="text-sm text-muted-foreground">
                      Nothing is owed here.
                    </p>
                  ) : null}
                </div>
              </RecordFieldRow>
              <RecordFieldRow
                label="Amount to apply"
                htmlFor={`${fieldId}-aamt`}
                invalid={allocationError != null}
              >
                <Input
                  id={`${fieldId}-aamt`}
                  value={allocAmt}
                  onChange={(event) => {
                    if (!editsLocked()) setAllocAmt(event.target.value)
                  }}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={zeroMoney()}
                  aria-invalid={allocationError != null}
                  aria-describedby={
                    allocationError ? `${fieldId}-aamt-error` : undefined
                  }
                />
                {allocationError ? (
                  <FieldError id={`${fieldId}-aamt-error`}>
                    {allocationError}
                  </FieldError>
                ) : null}
              </RecordFieldRow>
            </RecordFieldSection>
          ) : null}

          <RecordFieldSection title="Date">
            <PostingDateRows
              date={{
                ...transactionDate,
                setDraft: (value) => {
                  if (!editsLocked()) transactionDate.setDraft(value)
                },
              }}
              idPrefix={fieldId}
              pending={locked}
              showErrors={submitted}
              period={{
                value: periodId,
                onChange: (value) => {
                  if (editsLocked()) return
                  markPeriodTouched()
                  setPeriodId(value)
                },
                periods: periods.data,
                automatic: periodIsDefault,
                error: periodMissing
                  ? "Choose an open accounting period."
                  : null,
              }}
            />
          </RecordFieldSection>
        </RecordSections>
      </fieldset>
    </RecordAddSheet>
  )
}
