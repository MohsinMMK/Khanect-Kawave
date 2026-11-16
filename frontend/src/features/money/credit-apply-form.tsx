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
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchOpenPeriods,
  fetchParties,
  fetchPartyOpenDocuments,
} from "@/lib/api"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  formatMoney,
  moneyAtLeast,
  moneyDecimalsRule,
  moneyPositive,
  parseStaffMoney,
  sumMoney,
  zeroMoney,
} from "@/lib/money"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import { shopMoneyScale } from "@/lib/shop-location"
import { fetchTransactionDateReadiness } from "@/lib/transaction-date-api"
import type { CreditApplicationRequest, DocumentView } from "@/lib/types"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"

export type CreditApplyFormProps = {
  title: string
  icon: IconSvgElement
  /** Customer credit pays invoices; a supplier advance pays purchases. */
  side: "customer" | "supplier"
  submitLabel: string
  /** The toast after a save, e.g. "Credit used." */
  savedMessage: string
  initialPartyId?: string
  open?: boolean
  onClose?: () => void
  onCloseComplete?: () => void
  onSaved?: (document: DocumentView) => void
  onSubmit: (payload: CreditApplicationRequest) => Promise<DocumentView>
}

const SIDE = {
  customer: {
    partyLabel: "Customer",
    creditKind: "customer_deposit",
    targetKind: "receivable",
    creditLabel: "Credit to use",
    targetLabel: "Unpaid invoice",
    noCredit: "This customer has no credit to use.",
    noTarget: "This customer owes nothing.",
    chooseTarget: "Choose the invoice to pay.",
  },
  supplier: {
    partyLabel: "Supplier",
    creditKind: "supplier_advance",
    targetKind: "payable",
    creditLabel: "Advance to use",
    targetLabel: "Unpaid purchase",
    noCredit: "This supplier has no advance to use.",
    noTarget: "Nothing is owed to this supplier.",
    chooseTarget: "Choose the purchase to pay.",
  },
} as const

/** The smaller of two money amounts. */
function smallerMoney(left: string, right: string): string {
  return moneyAtLeast(left, right) ? right : left
}

/**
 * Spend credit a party already holds: a customer's deposits and store credit
 * against one open invoice, or a supplier's advances against one open
 * purchase. Posts today. The command is frozen at dispatch: an unconfirmed
 * outcome locks the fields and retries the same payload and key.
 */
export function CreditApplyForm({
  title,
  icon,
  side,
  submitLabel,
  savedMessage,
  initialPartyId,
  open = true,
  onClose,
  onCloseComplete,
  onSaved,
  onSubmit,
}: CreditApplyFormProps) {
  const text = SIDE[side]
  const queryClient = useQueryClient()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const businessDate = useQuery({
    queryKey: keys.transactionDate,
    queryFn: fetchTransactionDateReadiness,
  })
  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState(initialPartyId ?? "")
  const [targetId, setTargetId] = useState("")
  const [amount, setAmount] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const pendingRef = useRef(false)
  const taskEpoch = useRef(sessionRuntime.getSnapshot().epoch)
  const attemptedCommand = useRef<CreditApplicationRequest | null>(null)
  const commandKey = useIdempotencyKey("ca")
  // Credit use always posts today, so the date rules are not asked for.
  const transactionDate = useTransactionDate(periodId, {})
  const fieldId = title.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const editsLocked = () =>
    pendingRef.current || attemptedCommand.current !== null

  const credit = useQuery({
    queryKey: keys.partyOpenDocuments(partyId, text.creditKind),
    queryFn: () => fetchPartyOpenDocuments(partyId, text.creditKind),
    enabled: Boolean(partyId),
  })
  const targets = useQuery({
    queryKey: keys.partyOpenDocuments(partyId, text.targetKind),
    queryFn: () => fetchPartyOpenDocuments(partyId, text.targetKind),
    enabled: Boolean(partyId),
  })

  useRetainedPostingGuard(editsLocked)

  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: businessDate.data?.today,
    value: periodId,
    onChange: setPeriodId,
    locked: pending || uncertain,
  })

  const isPartyChoice = (party: {
    is_active: boolean
    is_customer: boolean
    is_supplier: boolean
  }) =>
    party.is_active &&
    (side === "customer" ? party.is_customer : party.is_supplier)

  if (
    !pending &&
    !uncertain &&
    partyId &&
    parties.isSuccess &&
    !parties.data.some((party) => party.id === partyId && isPartyChoice(party))
  ) {
    setPartyId("")
    setTargetId("")
    setAmount("")
  }

  const available = credit.data
    ? sumMoney(credit.data.map((row) => row.open_amount))
    : null
  const target = (targets.data ?? []).find(
    (row) => row.document_id === targetId
  )
  const parsed = parseStaffMoney(amount)
  const amountError = (() => {
    if (!targetId) return null
    if (!target) return "That is no longer owed. Choose another one."
    if (!amount.trim()) return "Enter the amount to use."
    if (parsed === null)
      return shopMoneyScale() === 0
        ? "Enter a whole amount."
        : `Enter an amount ${moneyDecimalsRule()}.`
    if (!moneyPositive(parsed)) return "The amount must be more than zero."
    if (available !== null && !moneyAtLeast(available, parsed))
      return `Only ${formatMoney(available)} is available.`
    if (!moneyAtLeast(target.open_amount, parsed))
      return `The amount is more than the ${formatMoney(target.open_amount)} still owed.`
    return null
  })()
  const canPost = Boolean(
    transactionDate.canPost &&
    periodId &&
    partyId &&
    target &&
    available !== null &&
    moneyPositive(available) &&
    parsed !== null &&
    !amountError
  )
  const dirty = Boolean(
    (periodId && !periodIsDefault) ||
    partyId !== (initialPartyId ?? "") ||
    targetId ||
    amount
  )

  const chooseParty = (next: string) => {
    if (editsLocked()) return
    setPartyId(next)
    setTargetId("")
    setAmount("")
  }

  const chooseTarget = (next: string) => {
    if (editsLocked()) return
    setTargetId(next)
    const row = (targets.data ?? []).find((item) => item.document_id === next)
    setAmount(
      row
        ? available !== null
          ? smallerMoney(available, row.open_amount)
          : row.open_amount
        : ""
    )
  }

  const reset = () => {
    setPeriodId("")
    resetPeriodDefault()
    setPartyId(initialPartyId ?? "")
    setTargetId("")
    setAmount("")
    setSubmitted(false)
  }

  const submit = async () => {
    if (
      pendingRef.current ||
      sessionRuntime.getSnapshot().epoch !== taskEpoch.current
    )
      return
    setSubmitted(true)
    if (!attemptedCommand.current && !canPost) {
      setError(null)
      return
    }
    setError(null)
    pendingRef.current = true
    setPending(true)
    const dispatchEpoch = taskEpoch.current
    const retrying = attemptedCommand.current !== null
    let dispatched = false
    let succeeded = false
    try {
      const command: CreditApplicationRequest = attemptedCommand.current ?? {
        period_id: periodId,
        party_id: partyId,
        allocations: [{ document_id: targetId, amount: parsed ?? amount }],
        idempotency_key: commandKey.key,
      }
      command.allocations.forEach(Object.freeze)
      Object.freeze(command.allocations)
      Object.freeze(command)
      attemptedCommand.current = command
      dispatched = true
      const document = await onSubmit(command)
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      if (!document?.id || !document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      succeeded = true
      attemptedCommand.current = null
      setUncertain(false)
      reset()
      commandKey.rotate()
      queryClient.setQueryData(keys.document(document.id), document)
      // Invoice balances, the party's credit and statement, registers and
      // reports all changed.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed && sessionRuntime.getSnapshot().epoch === dispatchEpoch)
          toast.warning(
            "Credit used. Reload the page to see the latest details."
          )
      })
      toast.success(savedMessage)
      onSaved?.(document)
    } catch (err) {
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      if (succeeded) {
        toast.warning("Credit used. Reload the page to see the latest details.")
      } else {
        const keepCommand =
          dispatched && (retrying || !isDefiniteRejection(err))
        if (!keepCommand) attemptedCommand.current = null
        setUncertain(keepCommand)
        setError(errorMessage(err, "The credit wasn't used. Try again."))
      }
    } finally {
      pendingRef.current = false
      if (sessionRuntime.getSnapshot().epoch === dispatchEpoch)
        setPending(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submit()
  }

  const discardDraft = () => {
    if (editsLocked()) return
    reset()
    setError(null)
  }

  const locked = pending || uncertain
  const partyMissing = submitted && !partyId
  const targetMissing = submitted && Boolean(partyId) && !targetId
  const periodMissing = submitted && !periodId
  const partyOptions = (parties.data ?? [])
    .filter(isPartyChoice)
    .map((party) => ({ value: party.id, label: party.display_name }))
  const footerSummary =
    target && parsed && moneyPositive(parsed)
      ? `${formatMoney(parsed)} to ${target.doc_number}`
      : null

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
              <AlertTitle>We couldn’t confirm the credit was used</AlertTitle>
              <AlertDescription>
                {error ? <span className="block">{error}</span> : null}
                Editing and closing are locked. Use {submitLabel} to try again —
                it won’t be used twice.
              </AlertDescription>
            </Alert>
          ) : error ? (
            <Alert variant="destructive">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <RecordFieldSection title={text.partyLabel}>
            <RecordFieldRow
              label={text.partyLabel}
              htmlFor={`${fieldId}-party`}
              invalid={partyMissing}
            >
              <AppSelect
                id={`${fieldId}-party`}
                value={partyId}
                onChange={chooseParty}
                placeholder={`Choose ${side}`}
                options={partyOptions}
                aria-invalid={partyMissing}
              />
              {parties.isError ? (
                <FieldError>
                  {text.partyLabel}s could not be loaded. Close and try again.
                </FieldError>
              ) : partyMissing ? (
                <FieldError>Choose a {side}.</FieldError>
              ) : null}
            </RecordFieldRow>
            {partyId ? (
              <RecordFieldRow
                label={text.creditLabel}
                htmlFor={`${fieldId}-credit`}
              >
                <output id={`${fieldId}-credit`} className="text-sm">
                  {credit.isPending
                    ? "Loading…"
                    : credit.isError
                      ? "Could not be loaded."
                      : available !== null && moneyPositive(available)
                        ? formatMoney(available)
                        : text.noCredit}
                </output>
              </RecordFieldRow>
            ) : null}
          </RecordFieldSection>

          <RecordFieldSection title="Pay">
            <RecordFieldRow
              label={text.targetLabel}
              htmlFor={`${fieldId}-target`}
              invalid={targetMissing}
            >
              <AppSelect
                id={`${fieldId}-target`}
                value={targetId}
                onChange={chooseTarget}
                placeholder="Choose"
                options={(targets.data ?? []).map((row) => ({
                  value: row.document_id,
                  label: `${row.doc_number} · still owed ${formatMoney(row.open_amount)}`,
                }))}
                aria-invalid={targetMissing}
              />
              {targets.isError ? (
                <FieldError>
                  Could not be loaded. Close and try again.
                </FieldError>
              ) : partyId && targets.isSuccess && targets.data.length === 0 ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {text.noTarget}
                </p>
              ) : targetMissing ? (
                <FieldError>{text.chooseTarget}</FieldError>
              ) : null}
            </RecordFieldRow>
            <RecordFieldRow
              label="Amount to use"
              htmlFor={`${fieldId}-amount`}
              invalid={amountError != null}
            >
              <Input
                id={`${fieldId}-amount`}
                value={amount}
                onChange={(event) => {
                  if (!editsLocked()) setAmount(event.target.value)
                }}
                inputMode="decimal"
                autoComplete="off"
                placeholder={zeroMoney()}
                aria-invalid={amountError != null}
                aria-describedby={
                  amountError ? `${fieldId}-amount-error` : undefined
                }
              />
              {amountError ? (
                <FieldError id={`${fieldId}-amount-error`}>
                  {amountError}
                </FieldError>
              ) : null}
            </RecordFieldRow>
          </RecordFieldSection>

          <RecordFieldSection title="Date">
            <PostingDateRows
              date={transactionDate}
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
