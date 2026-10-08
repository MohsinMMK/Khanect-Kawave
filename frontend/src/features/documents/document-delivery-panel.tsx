import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ErrorAlert } from "@/components/query-state"
import { newIdempotencyKey } from "@/lib/idempotency"
import { sessionRuntime } from "@/lib/session-runtime"
import { useRetainedCommand } from "@/lib/use-retained-command"
import {
  deliveryStatusLabel,
  requestDocumentDelivery,
  type ArtifactSelection,
  type DeliveryCommand,
} from "@/lib/document-delivery"
import type { DocumentView } from "@/lib/types"
import type { DocumentPrintPreference } from "@/lib/document-print-preferences"
import { DeliveryRecords } from "./delivery-history"
import { documentDeliveriesQueryKey } from "./document-query-keys"
import { useDocumentPdfDownload } from "./use-document-pdf-download"

/**
 * PDF and email delivery for non-sale documents. Sales invoices use the
 * Print / PDF dialog, EmailDocumentDialog and DeliveryHistory instead.
 */
export function DocumentDeliveryPanel({
  document,
  canExport,
  canSend,
  defaults,
  onReload,
}: {
  document: DocumentView
  canExport: boolean
  canSend: boolean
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
  const [sendOpen, setSendOpen] = useState(false)
  const [validation, setValidation] = useState<string | null>(null)
  const [sendNotice, setSendNotice] = useState("")
  const pdf = useDocumentPdfDownload(document, onReload)
  const delivery = useRetainedCommand((body: DeliveryCommand) =>
    requestDocumentDelivery(document.id, body)
  )
  // One reviewed operation at a time: the PDF and email requests lock each
  // other while pending or uncertain, and a conflict on either needs a refresh.
  const frozen = pdf.frozen || delivery.frozen
  const needsReview = pdf.needsReview || delivery.needsReview
  const commandError = delivery.error ?? pdf.error
  const notice = sendNotice || pdf.notice
  const snapshotAvailable = pdf.snapshotAvailable

  async function requestDelivery() {
    if (!document.render_document || !document.render_document_sha256) return
    const capture = sessionRuntime.capture()
    setValidation(null)
    pdf.clearMessages()
    setSendNotice("")
    let result: Awaited<ReturnType<typeof delivery.run>>
    if (delivery.uncertain) {
      result = await delivery.retry()
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setValidation("Enter the recipient email before queuing delivery.")
        return
      }
      result = await delivery.run({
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
    setSendOpen(false)
    setSendNotice(
      `${deliveryStatusLabel(result)}. PDF preparation, provider acceptance and receipt are separate states.`
    )
    await client.invalidateQueries({
      queryKey: documentDeliveriesQueryKey(document.id),
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>PDF and email delivery</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex min-w-0 flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Downloads and emails use the immutable issued snapshot. Email is
            optional for walk-in sales. Current contact profiles do not change
            past documents.
          </p>
          {commandError ? (
            <ErrorAlert
              error={commandError}
              recovery={
                pdf.uncertain || delivery.uncertain
                  ? "The response is uncertain. Retry preserves the original document, recipient, selection and request key."
                  : needsReview
                    ? "Refresh and review the current document before continuing."
                    : undefined
              }
            />
          ) : null}
          {pdf.downloadError ? (
            <ErrorAlert
              error={pdf.downloadError}
              title="PDF download unavailable"
            />
          ) : null}
          {notice ? (
            <p role="status" className="text-sm">
              {notice}
            </p>
          ) : null}
          {needsReview ? (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await onReload()
                  pdf.reviewed()
                  delivery.reviewed()
                } catch (failure) {
                  pdf.setDownloadError(failure)
                }
              }}
            >
              Refresh document for review
            </Button>
          ) : null}
          <fieldset disabled={frozen} className="flex flex-wrap gap-4">
            <Field>
              <FieldLabel htmlFor="artifact-template">PDF style</FieldLabel>
              <NativeSelect
                id="artifact-template"
                value={selection.template}
                onChange={(event) => {
                  if (
                    event.target.value === "simple" ||
                    event.target.value === "detailed"
                  )
                    setSelection({ ...selection, template: event.target.value })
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
              <FieldLabel htmlFor="artifact-paper">PDF paper</FieldLabel>
              <NativeSelect
                id="artifact-paper"
                value={selection.paper}
                onChange={(event) => {
                  if (["a4", "a5", "thermal"].includes(event.target.value))
                    setSelection({
                      ...selection,
                      paper: event.target.value as typeof selection.paper,
                    })
                }}
              >
                <NativeSelectOption value="a4">A4</NativeSelectOption>
                <NativeSelectOption value="a5">A5</NativeSelectOption>
                <NativeSelectOption value="thermal">
                  80 mm thermal
                </NativeSelectOption>
              </NativeSelect>
            </Field>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            {canExport ? (
              <Button
                variant="outline"
                disabled={
                  !snapshotAvailable ||
                  pdf.pending ||
                  needsReview ||
                  delivery.frozen
                }
                onClick={() => {
                  setValidation(null)
                  setSendNotice("")
                  void pdf.download(selection)
                }}
              >
                {pdf.pending
                  ? "Preparing…"
                  : pdf.uncertain
                    ? "Retry original PDF request"
                    : "Download verified PDF"}
              </Button>
            ) : null}
            {canSend ? (
              <Button
                variant="outline"
                disabled={!snapshotAvailable || frozen || needsReview}
                onClick={() => setSendOpen(true)}
              >
                Review email delivery
              </Button>
            ) : null}
          </div>
          {!snapshotAvailable ? (
            <p className="text-sm text-muted-foreground">
              The server snapshot is unavailable. Reload the document before
              requesting an artifact.
            </p>
          ) : null}
          {canSend ? <DeliveryRecords documentId={document.id} /> : null}
          <Dialog
            open={sendOpen}
            onOpenChange={(open) => {
              if (!delivery.frozen) setSendOpen(open)
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Queue document email</DialogTitle>
                <DialogDescription>
                  Review the recipient and selected PDF. This creates a separate
                  email request; queued or provider-accepted states do not prove
                  inbox receipt. An uncertain previous send requires
                  reconciliation.
                </DialogDescription>
              </DialogHeader>
              {delivery.error ? <ErrorAlert error={delivery.error} /> : null}
              {validation ? (
                <p role="alert" className="text-sm text-destructive">
                  {validation}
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
                    disabled={delivery.frozen}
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
                    disabled={delivery.frozen}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
                <p className="text-sm text-muted-foreground">
                  {selection.template === "simple"
                    ? "Simple receipt"
                    : "Detailed invoice"}{" "}
                  ·{" "}
                  {selection.paper === "thermal"
                    ? "80 mm thermal"
                    : selection.paper.toUpperCase()}{" "}
                  · snapshot version{" "}
                  {document.render_document?.snapshot_version}
                </p>
              </FieldGroup>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={delivery.frozen}
                  onClick={() => setSendOpen(false)}
                >
                  Back
                </Button>
                <Button
                  disabled={delivery.pending || needsReview}
                  onClick={() => void requestDelivery()}
                >
                  {delivery.pending
                    ? "Queuing…"
                    : delivery.uncertain
                      ? "Retry original email request"
                      : "Queue email"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardContent>
    </Card>
  )
}
