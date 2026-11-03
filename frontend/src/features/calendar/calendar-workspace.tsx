import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { type CalEvent, Kloq, masterIdOf } from "@/components/kloq"
import { DirectionProvider } from "@/components/ui/direction"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { useWeekStartsOn } from "@/lib/appearance-context"
import { useAuth } from "@/lib/auth"
import { useT, type MessageKey, type Translate } from "@/lib/i18n/i18n"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { shopTimeZone } from "@/lib/shop-location"

import {
  fetchCalendarRange,
  type AppDateKind,
  type CalendarAppDate,
  type CalendarRange,
} from "./calendar-api"
import {
  appDateDestination,
  appDateToCalEvent,
  isAppDateEventId,
  rangeToQuery,
  serverEventToCalEvent,
  shopLaneAdapter,
  shopLanes,
} from "./calendar-mapping"
import { useCalendarSync } from "./use-calendar-sync"
import "./calendar.css"

/** kloq's controls stay English and LTR whatever the app language (owner decision, 3 Nov 2026). */
const CALENDAR_LOCALE = "en-US"
/** Days fetched either side of the visible range, so a step back or forward is already loaded. */
const RANGE_PADDING = 7
/** The most staff events one range returns (`docs/api.md`, Calendar). */
const MAX_RANGE_EVENTS = 2000
const NO_EVENTS: CalEvent[] = []
/**
 * kloq's controlled list is `useCalendarSync`'s: every change also reaches
 * `onCommit`, which shows it at once and drops it again if the save fails.
 */
const IGNORE_EVENTS_CHANGE = () => undefined
/** A click that kloq reports and the page also sees opens the record once. */
const CLICK_DEDUPE_MS = 400

const APP_DATE_TITLES: Readonly<Record<AppDateKind, MessageKey>> = {
  invoice_due: "calendar.date.invoiceDue",
  bill_due: "calendar.date.billDue",
  quote_expiry: "calendar.date.quoteExpiry",
  follow_up: "calendar.date.followUp",
  warranty_end: "calendar.date.warrantyEnd",
  lot_expiry: "calendar.date.lotExpiry",
}

function appDateTitle(date: CalendarAppDate, t: Translate): string {
  const title = t(APP_DATE_TITLES[date.kind], { label: date.label })
  return date.party_name
    ? t("calendar.date.withParty", { title, party: date.party_name })
    : title
}

/**
 * `/calendar`: the shop's one shared calendar. Staff events are saved
 * optimistically through a serial queue; record dates (invoice due, quote
 * expiry, follow-ups…) show read-only and open their record.
 */
export function CalendarWorkspace() {
  const t = useT()
  const navigate = useNavigate()
  const { user } = useAuth()
  const weekStartsOn = useWeekStartsOn()
  const timeZone = shopTimeZone()

  const [range, setRange] = useState<{ from: string; to: string } | null>(null)
  const calendar = useQuery({
    queryKey: range
      ? keys.calendarRange(range.from, range.to)
      : keys.calendarRange("", ""),
    queryFn: ({ signal }) => {
      if (!range) throw new Error("The calendar range is not known yet.")
      return fetchCalendarRange(range.from, range.to, signal)
    },
    enabled: range !== null,
    placeholderData: keepPreviousData,
  })
  const data: CalendarRange | undefined = calendar.data

  const serverEvents = useMemo<CalEvent[]>(
    () =>
      data
        ? [
            ...data.events.map(serverEventToCalEvent),
            ...data.dates.map((date) =>
              appDateToCalEvent(date, appDateTitle(date, t))
            ),
          ]
        : NO_EVENTS,
    [data, t]
  )
  const appDates = useMemo(
    () => new Map((data?.dates ?? []).map((date) => [`app:${date.id}`, date])),
    [data]
  )
  // One lane per active staff member, then "Unassigned" for events with no
  // one (or someone no longer active). Record dates stay off the Timeline.
  const people = data?.people
  const lanes = useMemo(
    () => shopLanes(people ?? [], t("calendar.lane.unassigned")),
    [people, t]
  )
  const laneAdapter = useMemo(
    () => shopLaneAdapter(new Set((people ?? []).map((person) => person.id))),
    [people]
  )

  const { events, onCommit } = useCalendarSync({
    serverEvents,
    serverViews: data?.events,
    t,
  })

  const onRangeChange = useCallback((start: Date, end: Date) => {
    const next = rangeToQuery(start, end)
    setRange((current) =>
      current && current.from === next.from && current.to === next.to
        ? current
        : next
    )
  }, [])

  // Record dates open their record. kloq reports clicks in the day and week
  // grids; month, agenda and timeline are read from the page's own click.
  const lastOpened = useRef({ id: "", at: 0 })
  const openAppDate = useCallback(
    (eventId: string) => {
      const id = masterIdOf(eventId)
      if (!isAppDateEventId(id)) return
      const date = appDates.get(id)
      if (!date) return
      const now = Date.now()
      if (
        lastOpened.current.id === id &&
        now - lastOpened.current.at < CLICK_DEDUPE_MS
      )
        return
      lastOpened.current = { id, at: now }
      void navigate(appDateDestination(date.target))
    },
    [appDates, navigate]
  )
  const onEventClick = useCallback(
    (event: CalEvent) => openAppDate(event.id),
    [openAppDate]
  )
  function eventIdOf(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null
    return (
      target.closest<HTMLElement>("[data-cal-event]")?.dataset.calEvent ?? null
    )
  }
  function onPageClick(event: MouseEvent<HTMLDivElement>) {
    const id = eventIdOf(event.target)
    if (id) openAppDate(id)
  }
  function onPageKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter") return
    const id = eventIdOf(event.target)
    if (id) openAppDate(id)
  }

  const loadFailed = calendar.isError
  const { refetch } = calendar
  useEffect(() => {
    if (!loadFailed) return
    toast.error(t("calendar.loadFailed"), {
      id: "calendar-load",
      action: {
        label: t("calendar.retry"),
        onClick: () => void refetch(),
      },
    })
  }, [loadFailed, refetch, t])
  // A range past the API's limits says so once, the way registers and
  // downloads say "Showing first N".
  const datesTruncated = data?.dates_truncated === true
  useEffect(() => {
    if (datesTruncated)
      toast.info(t("calendar.datesTruncated"), { id: "calendar-truncated" })
  }, [datesTruncated, t])
  const eventsTruncated = data?.events_truncated === true
  useEffect(() => {
    if (eventsTruncated)
      toast.info(
        t("calendar.eventsTruncated", {
          count: MAX_RANGE_EVENTS.toLocaleString("en-US"),
        }),
        { id: "calendar-events-truncated" }
      )
  }, [eventsTruncated, t])

  return (
    <DirectionProvider direction="ltr">
      {/* Clicks and Enter bubble here from kloq's own event buttons; this box only routes record dates. */}
      <div
        dir="ltr"
        lang="en"
        data-calendar-page=""
        className="flex min-h-0 flex-1 flex-col"
        onClick={onPageClick}
        onKeyDown={onPageKeyDown}
      >
        <Kloq
          className="min-h-0 flex-1"
          locale={CALENDAR_LOCALE}
          displayTimeZone={timeZone}
          weekStartsOn={weekStartsOn}
          currentUserEmail={user?.identity?.email ?? undefined}
          storage={false}
          designMode={false}
          commandPalette={false}
          makeId={() => newIdempotencyKey("ev")}
          lanes={lanes}
          laneAdapter={laneAdapter}
          events={events}
          onEventsChange={IGNORE_EVENTS_CHANGE}
          onCommit={onCommit}
          onRangeChange={onRangeChange}
          rangePadding={RANGE_PADDING}
          onEventClick={onEventClick}
        >
          <Kloq.Toolbar>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {/* The calendar is LTR in an Arabic app too: keep the panel icon
                  unmirrored (the primitive's `rtl:rotate-180` matches any
                  element under html[dir=rtl]; this rule is more specific). */}
              <SidebarTrigger className="size-11 shrink-0 md:hidden [&_svg]:rotate-0" />
              <Kloq.Nav className="min-w-0 flex-1" />
            </div>
          </Kloq.Toolbar>
        </Kloq>
      </div>
    </DirectionProvider>
  )
}
