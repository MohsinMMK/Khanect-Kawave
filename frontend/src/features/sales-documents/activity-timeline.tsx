import { useId, useState } from "react"
import { useQuery, type QueryKey } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CreditCardIcon,
  Download01Icon,
  Edit02Icon,
  FileAddIcon,
  FileEditIcon,
  FileValidationIcon,
  Invoice01Icon,
  Link01Icon,
  Mail01Icon,
  MoneyReceive01Icon,
  Notification01Icon,
  PencilEdit02Icon,
  Pdf01Icon,
  ReturnRequestIcon,
  SentIcon,
  UndoIcon,
  Unlink01Icon,
  ViewIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button, buttonVariants } from "@/components/ui/button"
import { SectionTitle } from "@/components/workspace-heading"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { formatShop } from "@/lib/shop-time"
import type { ActivityEvent } from "@/lib/types"

/** Events shown before "Show earlier activity". */
const VISIBLE_EVENTS = 5

const KIND_ICONS: Record<ActivityEvent["kind"], IconSvgElement> = {
  draft_created: FileEditIcon,
  posted: FileValidationIcon,
  corrected: PencilEdit02Icon,
  pdf_generated: Pdf01Icon,
  emailed: Mail01Icon,
  reminder_sent: Notification01Icon,
  public_link_created: Link01Icon,
  public_link_viewed: ViewIcon,
  public_pdf_downloaded: Download01Icon,
  public_link_revoked: Unlink01Icon,
  payment_received: MoneyReceive01Icon,
  deposit_applied: Wallet01Icon,
  credit_applied: CreditCardIcon,
  return_posted: ReturnRequestIcon,
  credit_note_issued: Invoice01Icon,
  reversed: UndoIcon,
  created: FileAddIcon,
  issued: FileValidationIcon,
  sent: SentIcon,
  accepted: CheckmarkCircle02Icon,
  declined: Cancel01Icon,
  revised: Edit02Icon,
  link_shared: Link01Icon,
  link_revoked: Unlink01Icon,
  cancelled: Cancel01Icon,
  converted: Invoice01Icon,
}

type DotTone = "info" | "success" | "destructive" | "muted"

/**
 * The dot of each event on the document pages' timeline: seen by the
 * customer in the accent's info tone, money and agreement in green, an
 * undo or refusal as a red ring, the rest muted.
 */
const KIND_TONES: Partial<Record<string, DotTone>> = {
  public_link_viewed: "info",
  quote_viewed: "info",
  public_pdf_downloaded: "info",
  emailed: "success",
  reminder_sent: "success",
  sent: "success",
  posted: "success",
  issued: "success",
  accepted: "success",
  converted: "success",
  payment_received: "success",
  deposit_applied: "success",
  credit_applied: "success",
  reversed: "destructive",
  declined: "destructive",
  cancelled: "destructive",
  public_link_revoked: "destructive",
  link_revoked: "destructive",
}

const DOT_CLASSES: Record<DotTone, string> = {
  info: "bg-info",
  success: "bg-success",
  destructive: "border-2 border-destructive bg-background",
  muted: "bg-muted-foreground",
}

/** API order is oldest first; the timeline reads newest first. */
function newestFirst(events: readonly ActivityEvent[]): ActivityEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((left, right) => {
      const byTime = Date.parse(right.event.at) - Date.parse(left.event.at)
      // Same instant: keep the server's order, reversed.
      return byTime || right.index - left.index
    })
    .map(({ event }) => event)
}

function ActivityItem({
  event,
  dots,
}: {
  event: ActivityEvent
  dots: boolean
}) {
  const icon = KIND_ICONS[event.kind] ?? Clock01Icon
  return (
    <li
      className={
        dots ? "flex min-w-0 gap-3 pb-4 last:pb-0" : "flex min-w-0 gap-3 py-2"
      }
    >
      {dots ? (
        <span
          aria-hidden="true"
          className="flex h-5 w-3 shrink-0 items-center justify-center"
        >
          <span
            className={`size-2.5 rounded-full ${DOT_CLASSES[KIND_TONES[event.kind] ?? "muted"]}`}
          />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <HugeiconsIcon icon={icon} className="size-4" />
        </span>
      )}
      <span className="flex min-w-0 flex-col gap-1 text-sm">
        {event.document_id ? (
          <Link
            to="/documents/$documentId"
            params={{ documentId: event.document_id }}
            className={buttonVariants({
              variant: "link",
              size: "text-link",
              className:
                "justify-start text-start break-words whitespace-normal",
            })}
          >
            {event.label}
          </Link>
        ) : (
          <span className="font-medium break-words" dir="auto">
            {event.label}
          </span>
        )}
        {event.detail ? (
          <span className="break-words text-muted-foreground" dir="auto">
            {event.detail}
          </span>
        ) : null}
        <span className="text-xs text-muted-foreground">
          <time dateTime={event.at}>{formatShop(event.at)}</time>
          {event.actor_name ? (
            <>
              {" · "}
              <bdi>{event.actor_name}</bdi>
            </>
          ) : null}
        </span>
      </span>
    </li>
  )
}

/**
 * Read-only activity for an invoice or quote, derived by the server from
 * existing records. Newest first; the five latest show and the rest sit in a
 * collapsible list. Related documents link only when the server says the
 * viewer may open them.
 */
export function ActivityTimeline({
  queryKey,
  queryFn,
  emptyText = "No activity recorded yet.",
  variant = "icons",
}: {
  queryKey: QueryKey
  queryFn: (signal: AbortSignal) => Promise<ActivityEvent[]>
  emptyText?: string
  /**
   * "dots": the document pages' timeline, a coloured dot per event and
   * no dividers.
   */
  variant?: "icons" | "dots"
}) {
  const dots = variant === "dots"
  const listClass = dots ? "flex flex-col" : "flex flex-col divide-y"
  const headingId = useId()
  const [showEarlier, setShowEarlier] = useState(false)
  const activity = useQuery({
    queryKey,
    queryFn: ({ signal }) => queryFn(signal),
    retry: false,
  })
  const events = activity.data ? newestFirst(activity.data) : []
  const latest = events.slice(0, VISIBLE_EVENTS)
  const earlier = events.slice(VISIBLE_EVENTS)
  return (
    <section
      className="no-print flex min-w-0 flex-col gap-2"
      aria-labelledby={headingId}
    >
      <SectionTitle id={headingId} size="sm">
        Activity
      </SectionTitle>
      {activity.isPending ? (
        <LoadingBlock label="Loading activity" />
      ) : activity.isError ? (
        <ErrorAlert
          error={activity.error}
          title="Activity unavailable"
          onRetry={() => void activity.refetch()}
          isRetrying={activity.isFetching}
        />
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <Collapsible open={showEarlier} onOpenChange={setShowEarlier}>
          <ol aria-label="Latest activity" className={listClass}>
            {latest.map((event, index) => (
              <ActivityItem
                key={`${event.at}-${index}`}
                event={event}
                dots={dots}
              />
            ))}
          </ol>
          {earlier.length ? (
            <>
              <CollapsibleContent>
                <ol
                  aria-label="Earlier activity"
                  className={
                    dots ? `${listClass} pt-4` : `${listClass} border-t`
                  }
                >
                  {earlier.map((event, index) => (
                    <ActivityItem
                      key={`${event.at}-${index}`}
                      event={event}
                      dots={dots}
                    />
                  ))}
                </ol>
              </CollapsibleContent>
              <CollapsibleTrigger
                render={<Button variant="ghost" size="sm" className="mt-1" />}
              >
                {showEarlier
                  ? "Hide earlier activity"
                  : `Show ${earlier.length} earlier ${earlier.length === 1 ? "event" : "events"}`}
              </CollapsibleTrigger>
            </>
          ) : null}
        </Collapsible>
      )}
    </section>
  )
}
