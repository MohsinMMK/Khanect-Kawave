import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { AutosaveStatus } from "@/hooks/use-autosave"

const STATUS_TEXT: Record<AutosaveStatus, string> = {
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Unsaved changes",
  incomplete: "Draft incomplete",
  failed: "Not saved",
  conflict: "Changed elsewhere",
}

/** Statuses announced politely; transient ones stay silent to avoid noise. */
const ANNOUNCED: ReadonlySet<AutosaveStatus> = new Set([
  "saved",
  "failed",
  "conflict",
])

/**
 * Compact draft save state for an editor header: Saved, Saving…, Unsaved
 * changes, Draft incomplete, Not saved · Try again or Changed elsewhere · Review.
 * Saved, failed and conflict states are announced in a polite live region.
 */
export function AutosaveIndicator({
  status,
  onRetry,
  onReview,
  savedText,
}: {
  status: AutosaveStatus
  onRetry?: () => void
  onReview?: () => void
  /** Replaces "Saved", such as "Saved as you type" on a document canvas. */
  savedText?: string
}) {
  const text = status === "saved" && savedText ? savedText : STATUS_TEXT[status]
  const action =
    status === "failed" && onRetry
      ? { label: "Try again", onClick: onRetry }
      : status === "conflict" && onReview
        ? { label: "Review", onClick: onReview }
        : null
  return (
    <div
      data-slot="autosave-indicator"
      data-status={status}
      className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"
    >
      {status === "saving" ? <Spinner aria-hidden="true" /> : null}
      <span
        className={
          status === "failed" || status === "conflict"
            ? "text-destructive"
            : undefined
        }
      >
        {text}
      </span>
      {action ? (
        <>
          <span aria-hidden="true">·</span>
          <Button
            type="button"
            variant="link"
            size="text-link"
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        </>
      ) : null}
      <span className="sr-only" role="status" aria-live="polite">
        {ANNOUNCED.has(status) ? text : ""}
      </span>
    </div>
  )
}
