import { Badge } from "@/components/ui/badge"
import {
  documentStatusPresentation,
  paymentStatusPresentation,
  quoteStatusPresentation,
  type DocumentState,
  type QuoteRevisionState,
  type StatusPresentation,
} from "@/lib/document-status"
import type { SalesWorkStatus } from "@/lib/types"

function StatusPresentationBadge({
  presentation,
}: {
  presentation: StatusPresentation
}) {
  return <Badge variant={presentation.variant}>{presentation.label}</Badge>
}

/** Posting state of a sales document: Draft, Posted or Reversed. */
export function DocumentStatusBadge({ state }: { state: DocumentState }) {
  return (
    <StatusPresentationBadge presentation={documentStatusPresentation(state)} />
  )
}

/**
 * Receivable state of a posted invoice. Renders nothing for
 * `not_applicable`; a missing or unrecognized state reads Unavailable.
 */
export function PaymentStatusBadge({
  state,
}: {
  /** A `PaymentState`; other or missing values read Unavailable. */
  state: string | null | undefined
}) {
  const presentation = paymentStatusPresentation(state)
  return presentation ? (
    <StatusPresentationBadge presentation={presentation} />
  ) : null
}

/** Planned-sale lifecycle badge, with Declined for a declined revision. */
export function QuoteStatusBadge({
  status,
  revisionState,
  expired,
}: {
  status: SalesWorkStatus
  revisionState?: QuoteRevisionState | null
  /** Shows Expired for a sent quote past its validity date. */
  expired?: boolean
}) {
  return (
    <StatusPresentationBadge
      presentation={quoteStatusPresentation(status, revisionState, expired)}
    />
  )
}
