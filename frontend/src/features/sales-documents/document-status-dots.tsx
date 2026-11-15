import { DatabaseStatusChip } from "@/components/database/database-cells"
import type { StatusTone } from "@/lib/status-tones"
import {
  documentStatusPresentation,
  paymentStatusPresentation,
  quoteStatusPresentation,
  type DocumentState,
  type QuoteRevisionState,
  type StatusBadgeVariant,
  type StatusPresentation,
} from "@/lib/document-status"
import type { SalesWorkStatus } from "@/lib/types"

/** Badge roles as register dots: neutral roles share the muted dot. */
const DOT_TONES: Record<StatusBadgeVariant, StatusTone> = {
  success: "success",
  warning: "warning",
  destructive: "destructive",
  secondary: "muted",
  outline: "muted",
}

function PresentationDot({
  presentation,
}: {
  presentation: StatusPresentation
}) {
  return (
    <DatabaseStatusChip tone={DOT_TONES[presentation.variant]}>
      {presentation.label}
    </DatabaseStatusChip>
  )
}

/**
 * Posting state of a sales document as registers and record sheets show
 * it: a dot and its word (Draft, Saved, Cancelled), never a chip.
 */
export function DocumentStatusDot({ state }: { state: DocumentState }) {
  return <PresentationDot presentation={documentStatusPresentation(state)} />
}

/**
 * Receivable state of a posted invoice as a dot and word. Renders nothing
 * for `not_applicable`; a missing or unknown state reads Unavailable.
 */
export function PaymentStatusDot({
  state,
}: {
  state: string | null | undefined
}) {
  const presentation = paymentStatusPresentation(state)
  return presentation ? <PresentationDot presentation={presentation} /> : null
}

/** Planned-sale lifecycle as a dot and word, with Declined and Expired. */
export function QuoteStatusDot({
  status,
  revisionState,
  expired,
}: {
  status: SalesWorkStatus
  revisionState?: QuoteRevisionState | null
  expired?: boolean
}) {
  return (
    <PresentationDot
      presentation={quoteStatusPresentation(status, revisionState, expired)}
    />
  )
}
