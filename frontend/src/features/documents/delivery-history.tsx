import { useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { SectionTitle } from "@/components/workspace-heading"
import {
  deliveryCanRetry,
  deliveryStatusLabel,
  listDocumentDeliveries,
  retryDocumentDelivery,
  type DocumentDelivery,
} from "@/lib/document-delivery"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  UNCERTAIN_SEND_CHECK_MESSAGE,
  UNCERTAIN_SEND_MESSAGE,
} from "@/lib/plain-messages"
import { formatShop } from "@/lib/shop-time"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { documentDeliveriesQueryKey } from "./document-query-keys"

/** Recorded email delivery requests for one document, with reviewed retry. */
export function DeliveryRecords({ documentId }: { documentId: string }) {
  const query = useQuery({
    queryKey: documentDeliveriesQueryKey(documentId),
    queryFn: ({ signal }) => listDocumentDeliveries(documentId, signal),
    retry: false,
  })
  return (
    <>
      {query.isPending ? (
        <LoadingBlock label="Loading email history" />
      ) : query.isError ? (
        <ErrorAlert
          error={query.error}
          title="Email history unavailable"
          onRetry={() => void query.refetch()}
        />
      ) : query.data.length ? (
        <ul className="flex flex-col gap-3">
          {query.data.map((delivery) => (
            <li key={delivery.id}>
              <DeliveryRecord
                delivery={delivery}
                onChanged={async () => {
                  const latest = await query.refetch()
                  if (latest.error) throw latest.error
                }}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">No emails have been sent.</p>
      )}
      <Button
        variant="outline"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        Refresh emails
      </Button>
    </>
  )
}

/** Invoice summary section: email delivery history for staff who can send. */
export function DeliveryHistory({ documentId }: { documentId: string }) {
  return (
    <section
      className="no-print flex min-w-0 flex-col gap-3"
      aria-labelledby="delivery-history-heading"
    >
      <SectionTitle id="delivery-history-heading" size="sm">
        Email history
      </SectionTitle>
      <p className="text-sm text-muted-foreground">
        Waiting to send or handed to the email service does not mean it reached
        the inbox. Only Delivered is confirmed.
      </p>
      <div className="flex flex-col items-start gap-3">
        <DeliveryRecords documentId={documentId} />
      </div>
    </section>
  )
}

function DeliveryRecord({
  delivery,
  onChanged,
}: {
  delivery: DocumentDelivery
  onChanged: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const command = useRetainedCommand(
    (body: {
      expected_delivery_version: number
      idempotency_key: string
      reason: string
    }) => retryDocumentDelivery(delivery.document_id, delivery.id, body)
  )
  return (
    <div className="flex flex-col gap-2 text-sm">
      <Badge variant="outline">{deliveryStatusLabel(delivery)}</Badge>
      <p className="break-all">
        {delivery.recipient.display_name
          ? `${delivery.recipient.display_name} · `
          : ""}
        {delivery.recipient.email}
      </p>
      <p className="text-muted-foreground">
        {delivery.attempts} / {delivery.max_attempts} attempts ·{" "}
        {formatShop(delivery.updated_at)}
      </p>
      {delivery.status === "uncertain" ? (
        <p>{UNCERTAIN_SEND_CHECK_MESSAGE}</p>
      ) : null}
      {deliveryCanRetry(delivery) ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          Try sending again
        </Button>
      ) : null}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!command.frozen) setOpen(value)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send this email again</DialogTitle>
            <DialogDescription>
              We check your access and the original recipient again. This does
              not change the document or add a new recipient.
            </DialogDescription>
          </DialogHeader>
          {command.error ? (
            <ErrorAlert
              error={command.error}
              recovery={
                command.uncertain
                  ? UNCERTAIN_SEND_MESSAGE
                  : "Reload the latest email before another action."
              }
            />
          ) : null}
          {command.needsReview ? (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await onChanged()
                  command.reviewed()
                  setOpen(false)
                } catch {
                  // The records query shows the refresh error; do not unlock review.
                }
              }}
            >
              Reload email
            </Button>
          ) : null}
          <Field>
            <FieldLabel htmlFor={`delivery-reason-${delivery.id}`}>
              Reason
            </FieldLabel>
            <Textarea
              id={`delivery-reason-${delivery.id}`}
              value={reason}
              maxLength={1000}
              disabled={command.frozen}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={command.frozen}
              onClick={() => setOpen(false)}
            >
              Back
            </Button>
            <Button
              disabled={
                command.pending ||
                command.needsReview ||
                (!command.uncertain && !reason.trim())
              }
              onClick={async () => {
                const result = command.uncertain
                  ? await command.retry()
                  : await command.run({
                      expected_delivery_version: delivery.version,
                      idempotency_key: newIdempotencyKey("delivery-retry"),
                      reason: reason.trim(),
                    })
                if (result) {
                  setOpen(false)
                  await onChanged().catch(() => undefined)
                }
              }}
            >
              {command.pending
                ? "Working…"
                : command.uncertain
                  ? "Try again"
                  : "Send again"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
