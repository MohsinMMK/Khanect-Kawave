import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  createQuoteArtifact,
  downloadQuoteArtifact,
  listQuoteDeliveries,
  type QuoteRevision,
} from "@/lib/quote-approval"
import {
  assertArtifactIdentity,
  deliveryStatusLabel,
  requestPdfDownload,
  verifyArtifactBlob,
  type ArtifactCommand,
  type ArtifactSelection,
  type DocumentArtifact,
} from "@/lib/document-delivery"
import { sessionRuntime, businessQueryKey } from "@/lib/session-runtime"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { newIdempotencyKey } from "@/lib/idempotency"

export type QuoteArtifactRevision = Pick<
  QuoteRevision,
  "quote_id" | "revision_id" | "revision_number" | "snapshot_hash" | "snapshot"
>

/** Staff revision endpoints reuse S5 records without pretending a quote is a ledger document. */
export function QuoteArtifactsPanel({
  quote,
  canExport,
  canReadHistory,
  onReload,
}: {
  quote: QuoteArtifactRevision
  canExport: boolean
  canReadHistory: boolean
  onReload: () => Promise<QuoteArtifactRevision>
}) {
  const [paper, setPaper] = useState<ArtifactSelection["paper"]>("a4")
  const [artifact, setArtifact] = useState<DocumentArtifact | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState("")
  const [downloading, setDownloading] = useState(false)
  const lock = useRef(false)
  const selection: ArtifactSelection = {
    template: "detailed",
    template_version: 1,
    paper,
  }
  const command = useRetainedCommand((body: ArtifactCommand) =>
    createQuoteArtifact(quote.quote_id, quote.revision_id, body)
  )
  const deliveries = useQuery({
    queryKey: businessQueryKey([
      "quote-deliveries",
      quote.quote_id,
      quote.revision_id,
    ]),
    queryFn: async ({ signal }) => {
      const records = await listQuoteDeliveries(
        quote.quote_id,
        quote.revision_id,
        signal
      )
      if (
        records.some(
          (record) =>
            record.document_id !== quote.quote_id ||
            record.snapshot_version !== quote.revision_number ||
            record.snapshot_checksum !== quote.snapshot_hash
        )
      )
        throw new Error(
          "Delivery records do not match this quotation revision. Reload before continuing."
        )
      return records
    },
    enabled: canReadHistory,
    retry: false,
  })
  async function download() {
    if (lock.current) return
    lock.current = true
    setDownloading(true)
    setError(null)
    setNotice("")
    const capture = sessionRuntime.capture()
    try {
      capture.assertCurrent()
      const result =
        artifact ??
        (command.uncertain
          ? await command.retry()
          : await command.run({
              expected_snapshot_version: quote.revision_number,
              selection,
              idempotency_key: newIdempotencyKey("quote-pdf"),
            }))
      if (!result) return
      capture.assertCurrent()
      // S3's offer hash is the published quote artifact binding, unlike S2 ledger render digests.
      assertArtifactIdentity(result, {
        documentId: quote.quote_id,
        revision: quote.revision_number,
        checksum: quote.snapshot_hash,
        selection,
      })
      setArtifact(result)
      const blob = await downloadQuoteArtifact(
        quote.quote_id,
        quote.revision_id,
        result.id,
        {
          assertCurrent: capture.assertCurrent,
          headers: capture.contextKey
            ? { "X-Kawave-Business-Context": capture.contextKey }
            : undefined,
        }
      )
      await verifyArtifactBlob(blob, result)
      capture.assertCurrent()
      requestPdfDownload(
        blob,
        `${quote.snapshot.quote_number}-revision-${quote.revision_number}-${paper}`
      )
      setNotice(
        "Verified quotation PDF download requested. It preserves this frozen revision."
      )
    } catch (failure) {
      setError(failure)
    } finally {
      lock.current = false
      setDownloading(false)
    }
  }
  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-label={`Artifacts and delivery for revision ${quote.revision_number}`}
    >
      {canExport ? (
        <>
          <Field>
            <FieldLabel htmlFor={`quote-pdf-paper-${quote.revision_id}`}>
              Quotation PDF paper
            </FieldLabel>
            <NativeSelect
              id={`quote-pdf-paper-${quote.revision_id}`}
              value={paper}
              disabled={downloading || command.frozen}
              onChange={(event) => {
                if (["a4", "a5", "thermal"].includes(event.target.value)) {
                  setPaper(event.target.value as ArtifactSelection["paper"])
                  setArtifact(null)
                  setNotice("")
                  setError(null)
                }
              }}
            >
              <NativeSelectOption value="a4">A4</NativeSelectOption>
              <NativeSelectOption value="a5">A5</NativeSelectOption>
              <NativeSelectOption value="thermal">
                80 mm thermal
              </NativeSelectOption>
            </NativeSelect>
          </Field>
          <Button
            variant="outline"
            disabled={downloading || command.pending || command.needsReview}
            onClick={() => void download()}
          >
            {downloading
              ? "Preparing quotation PDF…"
              : command.uncertain
                ? "Retry original quotation PDF request"
                : artifact && error
                  ? "Retry verified quotation download"
                  : "Download quotation PDF"}
          </Button>
        </>
      ) : null}
      {command.error ? (
        <ErrorAlert
          error={command.error}
          recovery={
            command.uncertain
              ? "Retry keeps the original revision, output selection and request key."
              : command.needsReview
                ? "Refresh this frozen revision and review it before a new request."
                : undefined
          }
        />
      ) : null}
      {command.needsReview ? (
        <Button
          variant="outline"
          onClick={async () => {
            try {
              const latest = await onReload()
              if (
                latest.revision_id !== quote.revision_id ||
                latest.snapshot_hash !== quote.snapshot_hash
              )
                throw new Error(
                  "The current revision changed. Review the latest quotation before another artifact request."
                )
              setArtifact(null)
              command.reviewed()
              setError(null)
            } catch (failure) {
              setError(failure)
            }
          }}
        >
          Review this frozen revision again
        </Button>
      ) : null}
      {error ? (
        <ErrorAlert error={error} title="Quotation artifact unavailable" />
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {canReadHistory ? (
        <>
          <h3 className="text-sm font-medium">
            Email delivery · revision {quote.revision_number}
          </h3>
          {deliveries.isPending ? (
            <LoadingBlock label="Loading quotation delivery records" />
          ) : deliveries.isError ? (
            <ErrorAlert
              error={deliveries.error}
              onRetry={() => void deliveries.refetch()}
            />
          ) : deliveries.data.length ? (
            <ul className="flex flex-col gap-3 text-sm">
              {deliveries.data.map((record) => (
                <li key={record.id} className="flex flex-col gap-2">
                  <Badge variant="outline">{deliveryStatusLabel(record)}</Badge>
                  <p className="break-all">
                    {record.recipient.display_name
                      ? `${record.recipient.display_name} · `
                      : ""}
                    {record.recipient.email}
                  </p>
                  <p className="text-muted-foreground">
                    {record.attempts} / {record.max_attempts} attempts ·{" "}
                    {new Date(record.updated_at).toLocaleString()}
                  </p>
                  {record.status === "uncertain" ? (
                    <p>
                      Reconcile the original send with the provider before
                      another request.
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">
              No email delivery requests are recorded for this revision.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Shows the latest up to 100 requests for this revision. Queued,
            locally captured, provider-accepted and confirmed outcomes remain
            separate.
          </p>
          <Button
            variant="outline"
            disabled={deliveries.isFetching}
            onClick={() => void deliveries.refetch()}
          >
            Refresh quotation deliveries
          </Button>
        </>
      ) : null}
    </section>
  )
}
