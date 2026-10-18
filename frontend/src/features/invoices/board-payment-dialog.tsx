import { useId, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fetchOpenPeriods, postReceipt } from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import type { DocumentSummary, SettlementInput } from "@/lib/types"
import { defaultPeriodId } from "@/lib/use-default-period"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { formatBusinessDate, registerCustomerName } from "./invoice-register"
import { qatarToday } from "./invoice-terms"

type BoardPaymentMethod = "cash" | "card_terminal" | "bank_transfer"

const METHODS: { value: BoardPaymentMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "card_terminal", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
]

const CARD_REFERENCE_LIMIT = 80

type BoardPaymentCommand = {
  period_id: string
  party_id: string
  settlements: SettlementInput[]
  allocations: { document_id: string; amount: string }[]
  idempotency_key: string
}

/**
 * Confirms a payment for the whole amount still owed on an invoice dropped on
 * the board's Paid column. It posts the same customer receipt as Cash &
 * payments, dated today in the open period that covers today; part payments
 * and earlier dates stay in Cash & payments. The command is retained, so an
 * uncertain result offers only an identical retry.
 */
export function BoardPaymentDialog({
  row,
  onOpenChange,
}: {
  /** The invoice being paid; null keeps the dialog closed. */
  row: DocumentSummary | null
  onOpenChange: (open: boolean) => void
}) {
  const open = row !== null
  const client = useQueryClient()
  const fieldId = useId()
  const today = qatarToday()
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const periodId = defaultPeriodId(periods.data, today)
  const [method, setMethod] = useState<BoardPaymentMethod>("cash")
  const [reference, setReference] = useState("")
  const [validation, setValidation] = useState<string | null>(null)
  const command = useRetainedCommand((body: BoardPaymentCommand) =>
    postReceipt(body)
  )
  const owed = row?.outstanding_amount ?? null

  function close() {
    if (command.frozen) return
    if (command.needsReview) command.reviewed()
    setValidation(null)
    setReference("")
    setMethod("cash")
    onOpenChange(false)
  }

  async function confirm() {
    if (!row || !owed || !row.party_id) return
    const capture = sessionRuntime.capture()
    setValidation(null)
    let result: Awaited<ReturnType<typeof command.run>>
    if (command.uncertain) result = await command.retry()
    else {
      if (!periodId) {
        setValidation(
          "No single open accounting period covers today. Record this payment in Cash & payments."
        )
        return
      }
      const cardReference = reference.trim()
      if (method === "card_terminal" && !cardReference) {
        setValidation("Enter the card terminal reference.")
        window.document.getElementById(`${fieldId}-reference`)?.focus()
        return
      }
      const settlement: SettlementInput =
        method === "card_terminal"
          ? { method, amount: owed, terminal_reference: cardReference }
          : { method, amount: owed }
      result = await command.run({
        period_id: periodId,
        party_id: row.party_id,
        settlements: [settlement],
        allocations: [{ document_id: row.id, amount: owed }],
        idempotency_key: newIdempotencyKey("board-payment"),
      })
    }
    if (!result) return
    capture.assertCurrent()
    toast.success(`Payment recorded. ${row.doc_number} is paid.`)
    setReference("")
    setMethod("cash")
    onOpenChange(false)
    const refreshed = await refreshAfterPosting(client)
    if (!refreshed)
      toast.error("Payment saved. Reload the page to see the latest details.")
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            Records the full amount still owed, dated today. For a part payment
            or an earlier date, use Cash & payments.
          </DialogDescription>
        </DialogHeader>
        {command.error ? (
          <ErrorAlert
            error={command.error}
            title={
              command.uncertain
                ? "We couldn't confirm the payment was saved"
                : "Payment not recorded"
            }
            recovery={command.uncertain ? UNCERTAIN_OUTCOME_MESSAGE : undefined}
          />
        ) : null}
        {validation ? (
          <p role="alert" className="text-sm text-destructive">
            {validation}
          </p>
        ) : null}
        {row ? (
          <FieldGroup density="form-compact">
            <RecordPanel
              render={<section />}
              aria-label="Payment summary"
              variant="muted"
              padding="sm"
              spacing="xs"
              className="flex flex-col"
            >
              <p className="font-medium">
                <bdi>{row.doc_number}</bdi> ·{" "}
                <bdi dir="auto">{registerCustomerName(row)}</bdi>
              </p>
              <p>Amount: {owed ? <MoneyText value={owed} /> : "unavailable"}</p>
              <p>Date: today, {formatBusinessDate(today)}</p>
            </RecordPanel>
            <Field>
              <FieldLabel id={`${fieldId}-method`}>Paid by</FieldLabel>
              <ToggleGroup
                variant="outline"
                aria-labelledby={`${fieldId}-method`}
                value={[method]}
                disabled={command.frozen}
                onValueChange={(next) => {
                  const chosen = next[0] as BoardPaymentMethod | undefined
                  if (!chosen) return
                  setMethod(chosen)
                  setValidation(null)
                  if (command.needsReview) command.reviewed()
                }}
              >
                {METHODS.map((item) => (
                  <ToggleGroupItem key={item.value} value={item.value}>
                    {item.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            {method === "card_terminal" ? (
              <Field>
                <FieldLabel htmlFor={`${fieldId}-reference`}>
                  Terminal reference
                </FieldLabel>
                <Input
                  id={`${fieldId}-reference`}
                  autoComplete="off"
                  value={reference}
                  maxLength={CARD_REFERENCE_LIMIT}
                  disabled={command.frozen}
                  aria-describedby={`${fieldId}-reference-hint`}
                  onChange={(event) => {
                    setReference(event.target.value)
                    setValidation(null)
                    if (command.needsReview) command.reviewed()
                  }}
                />
                <FieldDescription id={`${fieldId}-reference-hint`}>
                  The approval or slip number from the terminal. Never the card
                  number.
                </FieldDescription>
              </Field>
            ) : null}
          </FieldGroup>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={command.frozen} onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={
              command.pending ||
              command.needsReview ||
              periods.isPending ||
              !owed
            }
            onClick={() => void confirm()}
          >
            {command.pending
              ? "Saving…"
              : command.uncertain
                ? "Try again"
                : "Record payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
