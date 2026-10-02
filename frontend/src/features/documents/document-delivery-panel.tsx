import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { newIdempotencyKey } from "@/lib/idempotency"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { useRetainedCommand } from "@/lib/use-retained-command"
import {
  createDocumentArtifact,
  deliveryCanRetry,
  deliveryStatusLabel,
  downloadDocumentArtifact,
  listDocumentDeliveries,
  requestDocumentDelivery,
  retryDocumentDelivery,
  verifyArtifactBlob,
  type ArtifactCommand,
  type ArtifactSelection,
  type DeliveryCommand,
  type DocumentDelivery,
} from "@/lib/document-delivery"
import type { DocumentView } from "@/lib/types"
import type { DocumentPrintPreference } from "@/lib/document-print-preferences"
type Operation =
  | { kind: "artifact"; body: ArtifactCommand }
  | { kind: "delivery"; body: DeliveryCommand }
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
  const [downloadError, setDownloadError] = useState<unknown>(null)
  const [notice, setNotice] = useState("")
  const query = useQuery({
    queryKey: businessQueryKey(["document-deliveries", document.id]),
    queryFn: ({ signal }) => listDocumentDeliveries(document.id, signal),
    enabled: canSend,
    retry: false,
  })
  const command = useRetainedCommand(async (operation: Operation) =>
    operation.kind === "artifact"
      ? createDocumentArtifact(document.id, operation.body)
      : requestDocumentDelivery(document.id, operation.body)
  )
  async function complete(
    result: Awaited<ReturnType<typeof command.run>>,
    capture: ReturnType<typeof sessionRuntime.capture>
  ) {
    if (!result) return
    if ("pdf_checksum" in result) {
      try {
        capture.assertCurrent()
        if (
          result.document_id !== document.id ||
          result.snapshot_version !==
            document.render_document?.snapshot_version ||
          result.snapshot_checksum !== document.render_document_sha256 ||
          result.selection.template !== selection.template ||
          result.selection.template_version !== selection.template_version ||
          result.selection.paper !== selection.paper
        )
          throw new Error(
            "The artifact does not match this document snapshot. Reload before downloading."
          )
        const blob = await downloadDocumentArtifact(document.id, result.id, {
          assertCurrent: capture.assertCurrent,
          headers: capture.contextKey
            ? { "X-Kawave-Business-Context": capture.contextKey }
            : undefined,
        })
        await verifyArtifactBlob(blob, result)
        capture.assertCurrent()
        const url = URL.createObjectURL(blob)
        const link = window.document.createElement("a")
        link.href = url
        link.download = `${document.doc_number.replace(/[^A-Za-z0-9_-]/g, "_")}-${result.selection.paper}.pdf`
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
        setNotice(
          "Verified PDF download requested. Artifact bytes preserve this issued snapshot."
        )
      } catch (failure) {
        setDownloadError(failure)
      }
    } else {
      capture.assertCurrent()
      setSendOpen(false)
      setNotice(
        `${deliveryStatusLabel(result)}. PDF preparation, provider acceptance and receipt are separate states.`
      )
      await client.invalidateQueries({
        queryKey: businessQueryKey(["document-deliveries", document.id]),
      })
    }
  }
  async function request(kind: Operation["kind"]) {
    if (!document.render_document || !document.render_document_sha256) return
    const capture = sessionRuntime.capture()
    setValidation(null)
    setDownloadError(null)
    setNotice("")
    if (command.uncertain) {
      await complete(await command.retry(), capture)
      return
    }
    if (
      kind === "delivery" &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
      setValidation("Enter the recipient email before queuing delivery.")
      return
    }
    const body = {
      expected_snapshot_version: document.render_document.snapshot_version,
      selection,
      idempotency_key: newIdempotencyKey(`document-${kind}`),
    }
    const operation: Operation =
      kind === "artifact"
        ? { kind, body }
        : {
            kind,
            body: {
              ...body,
              recipient: {
                email: email.trim(),
                display_name: name.trim() || null,
              },
            },
          }
    await complete(await command.run(operation), capture)
  }
  const snapshotAvailable = Boolean(
    document.render_document && document.render_document_sha256
  )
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
          {downloadError ? (
            <ErrorAlert
              error={downloadError}
              title="PDF download unavailable"
            />
          ) : null}
          {notice ? (
            <p role="status" className="text-sm">
              {notice}
            </p>
          ) : null}
          {command.needsReview ? (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await onReload()
                  command.reviewed()
                } catch (failure) {
                  setDownloadError(failure)
                }
              }}
            >
              Refresh document for review
            </Button>
          ) : null}
          <fieldset disabled={command.frozen} className="flex flex-wrap gap-4">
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
                  command.pending ||
                  command.needsReview ||
                  (command.uncertain && sendOpen)
                }
                onClick={() => void request("artifact")}
              >
                {command.pending && !sendOpen
                  ? "Preparing…"
                  : command.uncertain && !sendOpen
                    ? "Retry original PDF request"
                    : "Download verified PDF"}
              </Button>
            ) : null}
            {canSend ? (
              <Button
                variant="outline"
                disabled={
                  !snapshotAvailable || command.frozen || command.needsReview
                }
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
          {canSend ? (
            <>
              {query.isPending ? (
                <LoadingBlock label="Loading delivery records" />
              ) : query.isError ? (
                <ErrorAlert
                  error={query.error}
                  title="Delivery records unavailable"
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
                <p className="text-sm">
                  No email delivery requests are recorded.
                </p>
              )}
              <Button
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                Refresh deliveries
              </Button>
            </>
          ) : null}
          <Dialog
            open={sendOpen}
            onOpenChange={(open) => {
              if (!command.frozen) setSendOpen(open)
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
              {command.error ? <ErrorAlert error={command.error} /> : null}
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
                  disabled={command.frozen}
                  onClick={() => setSendOpen(false)}
                >
                  Back
                </Button>
                <Button
                  disabled={command.pending || command.needsReview}
                  onClick={() => void request("delivery")}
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
        </div>
      </CardContent>
    </Card>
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
        {new Date(delivery.updated_at).toLocaleString()}
      </p>
      {delivery.status === "uncertain" ? (
        <p>
          Do not resend automatically. Reconcile the recorded request with the
          provider before another send.
        </p>
      ) : null}
      {deliveryCanRetry(delivery) ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          Review delivery retry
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
            <DialogTitle>Retry this delivery</DialogTitle>
            <DialogDescription>
              The server rechecks current authority, state, limits and the
              original recipient. This does not change the document or create a
              new recipient.
            </DialogDescription>
          </DialogHeader>
          {command.error ? (
            <ErrorAlert
              error={command.error}
              recovery="Reload the latest delivery before another action."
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
              Reload delivery for review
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
                  ? "Retry original command"
                  : "Confirm retry"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
