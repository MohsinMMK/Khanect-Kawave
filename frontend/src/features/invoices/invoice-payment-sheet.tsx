import {
  useEffect,
  useId,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  CreditCardIcon,
  Money01Icon,
  MoneyReceive01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fetchOpenPeriods, postReceipt } from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { moneyAtLeast, parseStaffMoney } from "@/lib/money"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import type { SettlementInput } from "@/lib/types"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { useTransactionDate } from "@/lib/use-transaction-date"
import type { PayableInvoice } from "./invoice-payment"
import { qatarToday } from "@/lib/qatar"

type PaymentMethod = "cash" | "card_terminal" | "bank_transfer"

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "card_terminal", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
]

const CARD_REFERENCE_LIMIT = 80

type InvoicePaymentCommand = {
  transaction_date?: string
  backdate_reason?: string
  period_id: string
  party_id: string
  settlements: SettlementInput[]
  allocations: { document_id: string; amount: string }[]
  idempotency_key: string
}

/** Enter in a text box never saves the payment. */
function stopEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") event.preventDefault()
}

/**
 * Take payment for one invoice in one sheet over the invoice or the board:
 * the amount still owed is filled in and can be lowered for a part payment.
 * It posts the same customer receipt as Cash & payments, applied to this
 * invoice. The command is retained, so an uncertain result offers only an
 * identical retry.
 */
export function InvoicePaymentSheet({
  invoice,
  onOpenChange,
}: {
  /** The invoice being paid; null keeps the sheet closed. */
  invoice: PayableInvoice | null
  onOpenChange: (open: boolean) => void
}) {
  const open = invoice !== null
  const client = useQueryClient()
  const fieldId = useId()
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const [shown, setShown] = useState(invoice)
  const [wasOpen, setWasOpen] = useState(open)
  const [amount, setAmount] = useState(invoice?.owed ?? "")
  const [method, setMethod] = useState<PaymentMethod>("cash")
  const [reference, setReference] = useState("")
  const [periodId, setPeriodId] = useState("")
  const [showErrors, setShowErrors] = useState(false)
  // Every opening, and another invoice, starts a fresh payment for the amount
  // still owed (after a part payment, the new amount); a closing sheet keeps
  // the last invoice on screen.
  if (open !== wasOpen) setWasOpen(open)
  if (invoice && (!wasOpen || invoice.id !== shown?.id)) {
    setShown(invoice)
    setAmount(invoice.owed)
    setMethod("cash")
    setReference("")
    setShowErrors(false)
  }
  const payable = invoice ?? shown
  const transactionDate = useTransactionDate(periodId, {
    workflow: "customer_receipt",
    unsupportedReason:
      method !== "bank_transfer"
        ? "Past-dated payments must be made by bank transfer."
        : null,
  })
  const command = useRetainedCommand((body: InvoicePaymentCommand) =>
    postReceipt(body)
  )
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriod,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: transactionDate.state.effectiveDate ?? qatarToday(),
    value: periodId,
    onChange: setPeriodId,
    locked: command.frozen || !open,
  })
  // A new opening follows the date's period again, so an untouched sheet
  // never counts the last payment's choice as a change.
  useEffect(() => {
    if (open) resetPeriod()
  }, [open, resetPeriod])

  const parsed = parseStaffMoney(amount)
  const amountError =
    parsed === null && amount.trim() !== ""
      ? "Enter an amount with up to 2 decimals."
      : parsed === null || parsed === "0.00" || parsed.startsWith("-")
        ? "Enter an amount above zero."
        : payable && !moneyAtLeast(payable.owed, parsed)
          ? `The amount is more than the ${payable.owed} still owed.`
          : null
  const referenceError =
    method === "card_terminal" && !reference.trim()
      ? "Enter the card terminal reference."
      : null
  const periodError = periodId ? null : "Choose an open accounting period."
  // Every opening starts afresh, so closing with a changed payment asks first.
  const dirty = Boolean(
    payable &&
    (transactionDate.dirty ||
      (periodId && !periodIsDefault) ||
      amount !== payable.owed ||
      method !== "cash" ||
      reference.trim())
  )

  function edited() {
    if (command.needsReview) command.reviewed()
  }

  function close() {
    if (command.frozen) return
    // A closed sheet drops the last refusal with the typed payment.
    command.reviewed()
    setShowErrors(false)
    transactionDate.reset()
    onOpenChange(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!payable || command.pending) return
    const capture = sessionRuntime.capture()
    let result: Awaited<ReturnType<typeof command.run>>
    if (command.uncertain) result = await command.retry()
    else {
      setShowErrors(true)
      markPeriodTouched()
      if (
        amountError ||
        referenceError ||
        periodError ||
        !parsed ||
        !transactionDate.canPost
      )
        return
      const paid = parsed
      const cardReference = reference.trim()
      const settlement: SettlementInput =
        method === "card_terminal"
          ? { method, amount: paid, terminal_reference: cardReference }
          : { method, amount: paid }
      let date: ReturnType<typeof transactionDate.prepare>
      try {
        date = transactionDate.prepare()
      } catch {
        return
      }
      result = await command.run({
        ...date,
        period_id: periodId,
        party_id: payable.partyId,
        settlements: [settlement],
        allocations: [{ document_id: payable.id, amount: paid }],
        idempotency_key: newIdempotencyKey("board-payment"),
      })
    }
    if (!result) return
    capture.assertCurrent()
    toast.success("Payment saved.")
    setShowErrors(false)
    transactionDate.reset()
    onOpenChange(false)
    const refreshed = await refreshAfterPosting(client)
    if (!refreshed)
      toast.error("Payment saved. Reload the page to see the latest details.")
  }

  return (
    <RecordAddSheet
      icon={MoneyReceive01Icon}
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      title="Take payment"
      description={
        payable ? `${payable.docNumber} · ${payable.customer}` : undefined
      }
      keepMounted
      dirty={dirty}
      pending={command.frozen}
      form={{ onSubmit: (event) => void save(event), noValidate: true }}
      footer={
        <RecordAddFooter
          summary={
            <>
              Still owed {payable ? <MoneyText value={payable.owed} /> : null}
            </>
          }
        >
          <Button
            type="submit"
            disabled={command.pending || command.needsReview}
          >
            {command.pending ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : command.uncertain ? (
              "Try again"
            ) : (
              "Save payment"
            )}
          </Button>
        </RecordAddFooter>
      }
    >
      <fieldset disabled={command.frozen} className="m-0 min-w-0 border-0 p-0">
        <RecordSections>
          <RecordFieldSection title="Payment">
            <RecordFieldRow
              icon={Money01Icon}
              label="Amount"
              htmlFor={`${fieldId}-amount`}
              labelWidth="wide"
              invalid={showErrors && Boolean(amountError)}
            >
              <Input
                id={`${fieldId}-amount`}
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                aria-invalid={showErrors && amountError ? true : undefined}
                aria-describedby={
                  showErrors && amountError
                    ? `${fieldId}-amount-error`
                    : undefined
                }
                onKeyDown={stopEnter}
                onChange={(event) => {
                  setAmount(event.target.value)
                  edited()
                }}
              />
              {showErrors && amountError ? (
                <FieldError id={`${fieldId}-amount-error`}>
                  {amountError}
                </FieldError>
              ) : null}
            </RecordFieldRow>
            <RecordFieldRow
              icon={CreditCardIcon}
              label="Paid by"
              htmlFor={`${fieldId}-method`}
              labelId={`${fieldId}-method-label`}
              labelWidth="wide"
            >
              <ToggleGroup
                id={`${fieldId}-method`}
                variant="outline"
                aria-labelledby={`${fieldId}-method-label`}
                value={[method]}
                onValueChange={(next) => {
                  const chosen = next[0] as PaymentMethod | undefined
                  if (!chosen) return
                  setMethod(chosen)
                  edited()
                }}
              >
                {METHODS.map((item) => (
                  <ToggleGroupItem key={item.value} value={item.value}>
                    {item.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </RecordFieldRow>
            {method === "card_terminal" ? (
              <RecordFieldRow
                icon={Tag01Icon}
                label="Terminal reference"
                htmlFor={`${fieldId}-reference`}
                labelWidth="wide"
                invalid={showErrors && Boolean(referenceError)}
              >
                <Input
                  id={`${fieldId}-reference`}
                  autoComplete="off"
                  value={reference}
                  maxLength={CARD_REFERENCE_LIMIT}
                  placeholder="Never the card number"
                  aria-invalid={showErrors && referenceError ? true : undefined}
                  onKeyDown={stopEnter}
                  onChange={(event) => {
                    setReference(event.target.value)
                    edited()
                  }}
                />
                {showErrors && referenceError ? (
                  <FieldError>{referenceError}</FieldError>
                ) : null}
              </RecordFieldRow>
            ) : null}
            <PostingDateRows
              date={transactionDate}
              idPrefix={`${fieldId}-payment`}
              pending={command.frozen}
              showErrors={showErrors}
              period={{
                value: periodId,
                onChange: (value) => {
                  markPeriodTouched()
                  setPeriodId(value)
                  edited()
                },
                periods: periods.data,
                automatic: periodIsDefault,
                error: showErrors ? periodError : null,
              }}
            />
          </RecordFieldSection>
          {command.error ? (
            <ErrorAlert
              error={command.error}
              title={
                command.uncertain
                  ? "We couldn't confirm the payment was saved"
                  : "Payment not saved"
              }
              recovery={
                command.uncertain ? UNCERTAIN_OUTCOME_MESSAGE : undefined
              }
            />
          ) : null}
        </RecordSections>
      </fieldset>
    </RecordAddSheet>
  )
}
