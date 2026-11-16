import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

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
import { RecordPanel } from "@/components/ui/record-panel"
import { Textarea } from "@/components/ui/textarea"
import { documentBalancesQueryKey } from "@/features/documents/document-query-keys"
import { RecipientEmailInput } from "@/features/documents/recipient-email-input"
import {
  fetchParty,
  fetchPaymentReminders,
  sendPaymentReminder,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { UNCERTAIN_SEND_MESSAGE } from "@/lib/plain-messages"
import { keys } from "@/lib/query-keys"
import { formatShop } from "@/lib/shop-time"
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

/**
 * Next step for the reminder refusals. The alert shows the server's reason
 * above it, so a step does not repeat what the reason already says.
 */
function refusalText(error: unknown): string | undefined {
  if (!(error instanceof ApiRequestError)) return undefined
  switch (error.code) {
    case "reminder_too_soon":
      return "Try again later or choose another recipient."
    case "reminder_not_eligible":
      return "Nothing is still owed on this invoice (it may be paid or cancelled). Close and check the current balance."
    case "idempotency_mismatch":
      return "Close and start again."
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
/** Refusals that stay held until staff edit the reminder, like a conflict. */
const HELD_REMINDER_REFUSALS = [
  "reminder_not_eligible",
  "reminder_too_soon",
  "idempotency_mismatch",
] as const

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
  const command = useRetainedCommand(
    async (body: ReminderCommand) => {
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
    },
    false,
    HELD_REMINDER_REFUSALS
  )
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
        ? `A reminder to ${result.recipient_email} is already on its way.`
        : `Reminder will be sent to ${result.recipient_email}. Sending does not prove it reached their inbox.`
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
            Sends one email with the invoice PDF attached. Nothing repeats
            automatically, and each recipient can get one reminder an hour. If
            the balance changes before it is sent, the reminder is not sent.
          </DialogDescription>
        </DialogHeader>
        {command.error ? (
          <ErrorAlert
            error={command.error}
            title={
              command.uncertain
                ? "We couldn't confirm the reminder was sent"
                : "Reminder not sent"
            }
            recovery={command.uncertain ? UNCERTAIN_SEND_MESSAGE : refusal}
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
            <RecipientEmailInput
              id="reminder-recipient"
              value={email}
              partyId={document.party_id}
              disabled={command.frozen}
              onChange={(value) => {
                setTypedEmail(value)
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
          <RecordPanel
            render={<section />}
            aria-label="Email summary"
            variant="muted"
            padding="sm"
            spacing="xs"
            className="flex flex-col"
          >
            <p className="font-medium">
              Invoice <bdi>{document.doc_number}</bdi>
            </p>
            <p>
              Still owed now:{" "}
              {outstanding ? <MoneyText value={outstanding} /> : "unavailable"}
            </p>
            <p>{due ? `Due ${due}` : "No due date recorded"}</p>
            {message.trim() ? (
              <p className="break-words whitespace-pre-line" dir="auto">
                {message.trim()}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              The amount and due date are fixed when the email is sent.
            </p>
          </RecordPanel>
          {latest ? (
            <p className="text-xs text-muted-foreground">
              Last reminder: <bdi>{latest.recipient_email}</bdi> ·{" "}
              {formatShop(latest.created_at)} ·{" "}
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
              ? "Sending…"
              : command.uncertain
                ? "Try again"
                : "Send reminder"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
