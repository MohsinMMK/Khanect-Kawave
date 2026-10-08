import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  deliveryStatusLabel,
  requestDocumentDelivery,
  type ArtifactSelection,
  type DeliveryCommand,
} from "@/lib/document-delivery"
import type { DocumentPrintPreference } from "@/lib/document-print-preferences"
import { newIdempotencyKey } from "@/lib/idempotency"
import { sessionRuntime } from "@/lib/session-runtime"
import type { DocumentView } from "@/lib/types"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { documentDeliveriesQueryKey } from "./document-query-keys"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Reviewed email request for a document's issued snapshot. The request is a
 * retained command: an uncertain outcome keeps the dialog open and offers only
 * an identical retry; a conflict requires refreshing the document first.
 */
export function EmailDocumentDialog({
  document,
  open,
  onOpenChange,
  defaults,
  onReload,
}: {
  document: DocumentView
  open: boolean
  onOpenChange: (open: boolean) => void
  defaults?: DocumentPrintPreference
  onReload: () => Promise<unknown>
}) {
  const client = useQueryClient()
  const [selection, setSelection] = useState<ArtifactSelection>({
    template: defaults?.template ?? (document.party_id ? "detailed" : "simple"),
    template_version: 1,
    paper: defaults?.paper ?? "a4",
  })
  const [email, setEmail] = useState(
    document.render_document?.customer?.email ?? ""
  )
  const [name, setName] = useState(
    document.render_document?.customer?.name ?? ""
  )
  const [validation, setValidation] = useState<string | null>(null)
  const [reloadError, setReloadError] = useState<unknown>(null)
  const command = useRetainedCommand((body: DeliveryCommand) =>
    requestDocumentDelivery(document.id, body)
  )
  const snapshotAvailable = Boolean(
    document.render_document && document.render_document_sha256
  )

  async function queue() {
    if (!document.render_document || !document.render_document_sha256) return
    const capture = sessionRuntime.capture()
    setValidation(null)
    setReloadError(null)
    let result: Awaited<ReturnType<typeof command.run>>
    if (command.uncertain) {
      result = await command.retry()
    } else {
      if (!EMAIL_PATTERN.test(email.trim())) {
        setValidation("Enter the recipient email before queuing delivery.")
        return
      }
      result = await command.run({
        expected_snapshot_version: document.render_document.snapshot_version,
        selection,
        idempotency_key: newIdempotencyKey("document-delivery"),
        recipient: {
          email: email.trim(),
          display_name: name.trim() || null,
        },
      })
    }
    if (!result) return
    capture.assertCurrent()
    onOpenChange(false)
    toast.success(
      `${deliveryStatusLabel(result)}. PDF preparation, provider acceptance and receipt are separate states.`
    )
    await client.invalidateQueries({
      queryKey: documentDeliveriesQueryKey(document.id),
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!command.frozen) onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Email {document.doc_number}</DialogTitle>
          <DialogDescription>
            Review the recipient and selected PDF. This creates a separate email
            request; queued or provider-accepted states do not prove inbox
            receipt. An uncertain previous send requires reconciliation.
          </DialogDescription>
        </DialogHeader>
        {command.error ? (
          <ErrorAlert
            error={command.error}
            recovery={
              command.uncertain
                ? "The response is uncertain. Retry preserves the original document, recipient, selection and request key."
                : command.needsReview
                  ? "Refresh and review the current document before continuing."
                  : undefined
            }
          />
        ) : null}
        {reloadError ? (
          <ErrorAlert error={reloadError} title="Document refresh failed" />
        ) : null}
        {command.needsReview ? (
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await onReload()
                command.reviewed()
              } catch (failure) {
                setReloadError(failure)
              }
            }}
          >
            Refresh document for review
          </Button>
        ) : null}
        {validation ? (
          <p role="alert" className="text-sm text-destructive">
            {validation}
          </p>
        ) : null}
        {!snapshotAvailable ? (
          <p className="text-sm text-muted-foreground">
            The server snapshot is unavailable. Reload the document before
            requesting an email.
          </p>
        ) : null}
        <FieldGroup density="form-compact">
          <Field>
            <FieldLabel htmlFor="document-recipient">
              Recipient email
            </FieldLabel>
            <Input
              id="document-recipient"
              type="email"
              value={email}
              maxLength={254}
              disabled={command.frozen}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="document-recipient-name">
              Recipient name (optional)
            </FieldLabel>
            <Input
              id="document-recipient-name"
              value={name}
              maxLength={256}
              disabled={command.frozen}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <FieldGroup density="compact" layout="responsive-two-column">
            <Field>
              <FieldLabel htmlFor="email-template">PDF style</FieldLabel>
              <NativeSelect
                id="email-template"
                value={selection.template}
                disabled={command.frozen}
                onChange={(event) => {
                  const next = event.target.value
                  if (next === "simple" || next === "detailed")
                    setSelection({ ...selection, template: next })
                }}
              >
                <NativeSelectOption value="simple">
                  Simple receipt
                </NativeSelectOption>
                <NativeSelectOption value="detailed">
                  Detailed invoice
                </NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="email-paper">PDF paper</FieldLabel>
              <NativeSelect
                id="email-paper"
                value={selection.paper}
                disabled={command.frozen}
                onChange={(event) => {
                  const next = event.target.value
                  if (next === "a4" || next === "a5" || next === "thermal")
                    setSelection({ ...selection, paper: next })
                }}
              >
                <NativeSelectOption value="a4">A4</NativeSelectOption>
                <NativeSelectOption value="a5">A5</NativeSelectOption>
                <NativeSelectOption value="thermal">
                  80 mm thermal
                </NativeSelectOption>
              </NativeSelect>
            </Field>
          </FieldGroup>
          <p className="text-sm text-muted-foreground">
            Snapshot version {document.render_document?.snapshot_version ?? "—"}
            . Current contact profiles do not change past documents.
          </p>
        </FieldGroup>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={command.frozen}
            onClick={() => onOpenChange(false)}
          >
            Back
          </Button>
          <Button
            disabled={
              !snapshotAvailable || command.pending || command.needsReview
            }
            onClick={() => void queue()}
          >
            {command.pending
              ? "Queuing…"
              : command.uncertain
                ? "Retry original email request"
                : "Queue email"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
