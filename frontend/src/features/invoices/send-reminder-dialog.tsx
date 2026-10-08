import { useState } from "react"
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
import { Textarea } from "@/components/ui/textarea"
import { documentBalancesQueryKey } from "@/features/documents/document-query-keys"
import {
  fetchParty,
  fetchPaymentReminders,
  sendPaymentReminder,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { formatQatar } from "@/lib/qatar"
import { sessionRuntime } from "@/lib/session-runtime"
import type { DocumentView } from "@/lib/types"
import { useRetainedCommand } from "@/lib/use-retained-command"
import {
  invoiceActivityQueryKey,
  invoiceRemindersQueryKey,
} from "./invoice-followup-keys"
import { deliveryStatusText } from "./invoice-followup"
import { formatDueDate } from "./invoice-terms"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const REMINDER_MESSAGE_LIMIT = 1000

type ReminderCommand = {
  idempotency_key: string
  recipient_email: string
  message?: string
}

/** Plain-language recovery for the reminder refusals. */
function refusalText(error: unknown): string | undefined {
  if (!(error instanceof ApiRequestError)) return undefined
  switch (error.code) {
    case "reminder_too_soon":
      return "A reminder to this recipient was queued within the last hour. Try again later or choose another recipient."
    case "reminder_not_eligible":
      return "This invoice has no open balance to remind about any more (paid, reversed or no receivable). Close and check the current balance."
    case "idempotency_mismatch":
      return "This request key was already used for a different reminder. Close the dialog and start again."
    default:
      return undefined
  }
}

/**
 * Reviewed payment reminder for a posted invoice with an open balance. The
 * request is a retained command: an uncertain result keeps the dialog and
 * offers only an identical retry (same recipient, message and key). Refusals
 * explain themselves; editing the recipient or message after a refusal
 * starts a new request.
 */
export function SendReminderDialog({
  document,
  open,
  onOpenChange,
  outstanding,
}: {
  document: DocumentView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Live outstanding amount shown in the preview; null when unknown. */
  outstanding: string | null
}) {
  const client = useQueryClient()
  const snapshot = document.render_document
  const party = useQuery({
    queryKey: keys.party(document.party_id ?? "none"),
    queryFn: () => fetchParty(document.party_id as string),
    enabled: open && Boolean(document.party_id),
    retry: false,
  })
  const reminders = useQuery({
    queryKey: invoiceRemindersQueryKey(document.id),
    queryFn: () => fetchPaymentReminders(document.id),
    enabled: open,
    retry: false,
  })
  const suggested =
    party.data?.email?.trim() ||
    party.data?.contact_email?.trim() ||
    snapshot?.customer?.email?.trim() ||
    ""
  // `null` until staff edit the field, so a late customer profile can fill it.
  const [typedEmail, setTypedEmail] = useState<string | null>(null)
  const email = typedEmail ?? suggested
  const [message, setMessage] = useState("")
  const [validation, setValidation] = useState<string | null>(null)
  const command = useRetainedCommand(async (body: ReminderCommand) => {
    try {
      return await sendPaymentReminder(document.id, body)
    } catch (failure) {
      // The balance changed under us: refresh it so the action explains why.
      if (
        failure instanceof ApiRequestError &&
        failure.code === "reminder_not_eligible"
      )
        void client.invalidateQueries({
          queryKey: documentBalancesQueryKey(document.id),
        })
      throw failure
    }
  })
  const refusal = refusalText(command.error)
  const notEligible =
    command.error instanceof ApiRequestError &&
    command.error.code === "reminder_not_eligible"

  function edited() {
    setValidation(null)
    // A refusal is final for that request; an edit starts a new one.
    if (command.needsReview && !notEligible) command.reviewed()
  }

  function close() {
    if (command.frozen) return
    // A refusal belongs to this visit; reopening starts a fresh request.
    if (command.needsReview) command.reviewed()
    setValidation(null)
    onOpenChange(false)
  }

  async function send() {
    const capture = sessionRuntime.capture()
    setValidation(null)
    let result: Awaited<ReturnType<typeof command.run>>
    if (command.uncertain) result = await command.retry()
    else {
      const recipient = email.trim()
      if (!EMAIL_PATTERN.test(recipient)) {
        setValidation("Enter the recipient email.")
        window.document.getElementById("reminder-recipient")?.focus()
        return
      }
      const trimmed = message.trim()
      result = await command.run({
        idempotency_key: newIdempotencyKey("payment-reminder"),
        recipient_email: recipient,
        ...(trimmed ? { message: trimmed } : {}),
      })
    }
    if (!result) return
    capture.assertCurrent()
    onOpenChange(false)
    setMessage("")
    toast.success(
      result.replayed
        ? `This reminder to ${result.recipient_email} was already queued.`
        : `Reminder queued for ${result.recipient_email}. Queued does not prove inbox delivery.`
    )
    await refreshFacts()
  }

  async function refreshFacts() {
    await Promise.all([
      client.invalidateQueries({
        queryKey: invoiceActivityQueryKey(document.id),
      }),
      client.invalidateQueries({
        queryKey: invoiceRemindersQueryKey(document.id),
      }),
    ])
  }

  const due = formatDueDate(snapshot?.terms.due_on)
  const latest = reminders.data?.[0]
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true)
        else close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send payment reminder</DialogTitle>
          <DialogDescription>
            Queues one email with the invoice PDF attached. Nothing repeats
            automatically, and one reminder per recipient each hour is allowed.
            If the balance changes before sending, the reminder is not sent.
          </DialogDescription>
        </DialogHeader>
        {command.error ? (
          <ErrorAlert
            error={command.error}
            title={
              command.uncertain
                ? "Reminder outcome unknown"
                : "Reminder not sent"
            }
            recovery={
              command.uncertain
                ? "The response is uncertain. Retry sends the same reminder with the same request key, so it cannot be queued twice."
                : refusal
            }
          />
        ) : null}
        {validation ? (
          <p role="alert" className="text-sm text-destructive">
            {validation}
          </p>
        ) : null}
        <FieldGroup density="form-compact">
          <Field>
            <FieldLabel htmlFor="reminder-recipient">
              Recipient email
            </FieldLabel>
            <Input
              id="reminder-recipient"
              type="email"
              autoComplete="off"
              value={email}
              maxLength={254}
              disabled={command.frozen}
              onChange={(event) => {
                setTypedEmail(event.target.value)
                edited()
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="reminder-message">
              Message (optional)
            </FieldLabel>
            <Textarea
              id="reminder-message"
              value={message}
              maxLength={REMINDER_MESSAGE_LIMIT}
              disabled={command.frozen}
              aria-describedby="reminder-message-hint"
              onChange={(event) => {
                setMessage(event.target.value)
                edited()
              }}
            />
            <FieldDescription id="reminder-message-hint">
              Added to the email text. {message.length}/{REMINDER_MESSAGE_LIMIT}{" "}
              characters.
            </FieldDescription>
          </Field>
          <section
            aria-label="Email summary"
            className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3 text-sm"
          >
            <p className="font-medium">
              Invoice <bdi>{document.doc_number}</bdi>
            </p>
            <p>
              Outstanding now:{" "}
              {outstanding ? <MoneyText value={outstanding} /> : "unavailable"}
            </p>
            <p>{due ? `Due ${due}` : "No due date recorded"}</p>
            {message.trim() ? (
              <p className="break-words whitespace-pre-line" dir="auto">
                {message.trim()}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              The server freezes the amount and due date when it queues the
              email.
            </p>
          </section>
          {latest ? (
            <p className="text-xs text-muted-foreground">
              Last reminder: <bdi>{latest.recipient_email}</bdi> ·{" "}
              {formatQatar(latest.created_at)} ·{" "}
              {deliveryStatusText(latest.delivery_status)}
            </p>
          ) : null}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" disabled={command.frozen} onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={command.pending || command.needsReview}
            onClick={() => void send()}
          >
            {command.pending
              ? "Queuing…"
              : command.uncertain
                ? "Retry same reminder"
                : "Send reminder"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
