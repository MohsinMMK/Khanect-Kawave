import { useQuery } from "@tanstack/react-query"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { deliveryStatusLabel } from "@/lib/document-delivery"
import { listQuoteDeliveries, type QuoteRevision } from "@/lib/quote-approval"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"

/** The revision facts that bind delivery records and PDFs to one offer. */
export type QuoteArtifactRevision = Pick<
  QuoteRevision,
  "quote_id" | "revision_id" | "revision_number" | "snapshot_hash" | "snapshot"
>

/**
 * Email delivery requests for one frozen revision. Records that do not match
 * this revision's number and hash are refused before any recipient is shown.
 * Queued, locally captured, provider-accepted and confirmed states stay
 * separate; nothing here claims inbox receipt or offers an unsupported retry.
 */
export function QuoteDeliveryHistory({
  quote,
  canReadHistory,
}: {
  quote: QuoteArtifactRevision
  canReadHistory: boolean
}) {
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
          "These email records do not match this quote. Reload before continuing."
        )
      return records
    },
    enabled: canReadHistory,
    retry: false,
  })
  if (!canReadHistory) return null
  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-label={`Email delivery · version ${quote.revision_number}`}
    >
      <h3 className="text-sm font-medium">
        Email delivery · version {quote.revision_number}
      </h3>
      {deliveries.isPending ? (
        <LoadingBlock label="Loading quote emails" />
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
                {formatQatarPostedOn(record.updated_at)}
              </p>
              {record.status === "uncertain" ? (
                <p>
                  Check whether the first email was sent before trying again.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">No emails have been sent for this quote.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Shows up to the latest 100 emails for this quote. Each shows whether it
        is waiting to send, handed to the email service or confirmed.
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={deliveries.isFetching}
        onClick={() => void deliveries.refetch()}
      >
        Refresh quote emails
      </Button>
    </section>
  )
}
