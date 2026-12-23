import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react"
import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import type { CalEvent, KloqChange } from "@/components/kloq"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import type { Translate } from "@/lib/i18n/i18n"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"

import {
  createCalendarEvent,
  removeCalendarEvent,
  updateCalendarEvent,
  type CalendarEventView,
} from "./calendar-api"
import { CalendarHistory } from "./calendar-history"
import { CalendarPlanError, type PlannedRequest } from "./calendar-mapping"
import { applyPending, CalendarSync } from "./calendar-sync"

/** kloq's `makeId`, in the shape the API accepts. */
export const newCalendarEventId = () => newIdempotencyKey("ev")

/** The one sentence a failed save shows. */
export function failureMessage(
  error: unknown,
  request: PlannedRequest | undefined,
  t: Translate
): string {
  if (error instanceof CalendarPlanError) {
    if (error.reason === "read_only") return t("calendar.error.readOnly")
    if (error.reason === "unknown_version")
      return t("calendar.error.changedElsewhere")
    return t("calendar.error.generic")
  }
  if (!isDefiniteRejection(error)) return t("calendar.error.uncertain")
  if (error instanceof ApiRequestError) {
    if (error.code === "version_conflict")
      return t("calendar.error.changedElsewhere")
    if (error.status === 404) return t("calendar.error.removed")
    if (error.status === 403 && request?.kind === "remove")
      return t("calendar.error.removeNotAllowed")
    if (error.message) return error.message
  }
  return t("calendar.error.generic")
}

const NO_VIEWS: readonly CalendarEventView[] = []

/**
 * The shop calendar's saving, wired to the API, toasts and the query cache.
 * `setTranslate` keeps its messages in the current language.
 */
function createShopCalendarSync(
  queryClient: QueryClient,
  initialTranslate: Translate
): {
  sync: CalendarSync
  history: CalendarHistory
  setTranslate: (translate: Translate) => void
} {
  let translate = initialTranslate
  const sync = new CalendarSync({
    transport: {
      create: createCalendarEvent,
      update: updateCalendarEvent,
      remove: removeCalendarEvent,
    },
    untitled: () => translate("calendar.untitled"),
    newIdempotencyKey: () => newIdempotencyKey("calendar-event"),
    onFailure: (error, request) =>
      toast.error(failureMessage(error, request, translate), {
        id: "calendar-save",
      }),
    reload: () => queryClient.invalidateQueries({ queryKey: keys.calendar }),
  })
  const history = new CalendarHistory({
    commit: sync.commit,
    current: sync.current,
    newEventId: newCalendarEventId,
    onConflict: () =>
      toast.error(translate("calendar.error.changedElsewhere"), {
        id: "calendar-save",
      }),
  })
  return {
    sync,
    history,
    setTranslate: (next) => {
      translate = next
    },
  }
}

/**
 * The calendar's saving: `events` is the server's list with every change
 * still saving (or saved but not yet reloaded) applied per id, and
 * `onCommit` is kloq's commit seam. A failed save toasts, and kloq reverts
 * it and every change queued after it. `onUndo` and `onRedo` are kloq's ⌘Z
 * and ⇧⌘Z, which do nothing on their own while the server owns the events.
 */
export function useCalendarSync({
  serverEvents,
  serverViews = NO_VIEWS,
  t,
}: {
  /** The current range as kloq events (staff events and record dates). */
  serverEvents: readonly CalEvent[]
  /** The current range's staff events as the API sent them (for versions). */
  serverViews?: readonly CalendarEventView[]
  t: Translate
}): {
  events: CalEvent[]
  onCommit: (change: KloqChange) => Promise<void>
  onUndo: () => void
  onRedo: () => void
} {
  const queryClient = useQueryClient()
  const [{ sync, history, setTranslate }] = useState(() =>
    createShopCalendarSync(queryClient, t)
  )
  useLayoutEffect(() => setTranslate(t), [setTranslate, t])

  useEffect(() => {
    sync.noteServerEvents(serverViews)
  }, [sync, serverViews])

  const pending = useSyncExternalStore(
    sync.subscribe,
    sync.getPending,
    sync.getPending
  )
  const events = useMemo(
    () => applyPending(serverEvents, pending),
    [serverEvents, pending]
  )
  return {
    events,
    onCommit: history.commit,
    onUndo: history.undo,
    onRedo: history.redo,
  }
}
