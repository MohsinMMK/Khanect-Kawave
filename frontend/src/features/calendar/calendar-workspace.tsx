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
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "@/lib/toast"

import {
  type CalEvent,
  DEFAULT_COMPONENTS,
  type EventPanelProps,
  Kloq,
  type KloqComponents,
  type KloqView,
  masterIdOf,
} from "@/components/kloq"
import { Button } from "@/components/ui/button"
import { DirectionProvider } from "@/components/ui/direction"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { AskAgentButton } from "@/features/agents/ask-agent-button"
import {
  useOptionalAppearance,
  useWeekStartsOn,
} from "@/lib/appearance-context"
import { useAuth } from "@/lib/auth"
import { formatDateOnly, parseDateOnly } from "@/lib/date-only"
import { useT, type MessageKey, type Translate } from "@/lib/i18n/i18n"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { shopTimeZone } from "@/lib/shop-location"

import { CalendarActivitySheet } from "./calendar-activity-sheet"
import {
  activityDayToCalEvent,
  byActivityOrder,
  activityKindLabel,
  parseActivityEventId,
} from "./calendar-activity"
import {
  fetchCalendarActivity,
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
import {
  ALL_ACTIVITY,
  showsWithDates,
  type CalendarSearch,
} from "./calendar-search"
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
/**
 * A sale rung up on another till reaches an open calendar within this long.
 */
const ACTIVITY_REFRESH_MS = 60_000

/**
 * kloq opens its event panel on any chip click. A record date or an activity
 * chip opens its record or its day's list instead, so kloq's panel stays shut.
 */
function ShopEventPanel(props: EventPanelProps) {
  return isAppDateEventId(props.event.source.id) ? null : (
    <DEFAULT_COMPONENTS.EventPanel {...props} />
  )
}
const CALENDAR_COMPONENTS: Partial<KloqComponents> = {
  EventPanel: ShopEventPanel,
}

const APP_DATE_TITLES: Readonly<Record<AppDateKind, MessageKey>> = {
  invoice_due: "calendar.date.invoiceDue",
  bill_due: "calendar.date.billDue",
  quote_expiry: "calendar.date.quoteExpiry",
  follow_up: "calendar.date.followUp",
  warranty_end: "calendar.date.warrantyEnd",
  lot_expiry: "calendar.date.lotExpiry",
}

/** The toolbar's name for a register's "Show on calendar" filter. */
const ONLY_DATES_LABELS: Readonly<Record<AppDateKind, MessageKey>> = {
  invoice_due: "calendar.only.invoiceDue",
  bill_due: "calendar.only.billDue",
  quote_expiry: "calendar.only.quoteExpiry",
  follow_up: "calendar.only.followUp",
  warranty_end: "calendar.only.warrantyEnd",
  lot_expiry: "calendar.only.lotExpiry",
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
 * expiry, follow-ups…) show read-only and open their record, and each day's
 * activity shows as read-only chips that open that day's list.
 */
export function CalendarWorkspace({
  search,
  onSearchChange,
}: {
  search: CalendarSearch
  onSearchChange: (patch: Partial<CalendarSearch>) => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const { user } = useAuth()
  const weekStartsOn = useWeekStartsOn()
  // kloq follows the app's light or dark choice, never the OS's on its own.
  const scheme = useOptionalAppearance()?.resolvedTheme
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
    refetchOnMount: "always",
  })
  const data: CalendarRange | undefined = calendar.data
  // Whatever was added on another screen, or by someone else, shows on arrival.
  const activity = useQuery({
    queryKey: range
      ? keys.calendarActivity(range.from, range.to)
      : keys.calendarActivity("", ""),
    queryFn: ({ signal }) => {
      if (!range) throw new Error("The calendar range is not known yet.")
      return fetchCalendarActivity(range.from, range.to, signal)
    },
    enabled: range !== null,
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: ACTIVITY_REFRESH_MS,
  })
  const activityDays = activity.data?.days

  const onlyDates = search.dates
  const serverEvents = useMemo<CalEvent[]>(
    () =>
      data
        ? [
            // kloq draws all-day events in this order and hides the rest
            // behind "+N more", so what happened comes before what is due.
            ...[...(activityDays ?? [])].sort(byActivityOrder).map((day) =>
              activityDayToCalEvent(
                day,
                t("calendar.activity.chip", {
                  label: activityKindLabel(day.kind, t),
                  count: day.count.toLocaleString("en-US"),
                })
              )
            ),
            ...data.events.map(serverEventToCalEvent),
            ...data.dates.map((date) =>
              appDateToCalEvent(date, appDateTitle(date, t))
            ),
          ].filter((event) => showsWithDates(event.id, onlyDates))
        : NO_EVENTS,
    [data, activityDays, onlyDates, t]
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

  const date = useMemo(() => parseDateOnly(search.date ?? ""), [search.date])
  const onDateChange = (next: Date) =>
    onSearchChange({ date: formatDateOnly(next) })
  const onViewChange = (view: KloqView) => onSearchChange({ view })

  // Record dates open their record and activity chips their day's list. kloq
  // reports clicks in the day and week grids; month, agenda, timeline and the
  // "+N more" lists are read from the page's own click.
  const lastOpened = useRef({ id: "", at: 0 })
  const openAppDate = useCallback(
    (eventId: string) => {
      const id = masterIdOf(eventId)
      if (!isAppDateEventId(id)) return
      const chip = parseActivityEventId(id)
      const record = appDates.get(id)
      if (!chip && !record) return
      const now = Date.now()
      if (
        lastOpened.current.id === id &&
        now - lastOpened.current.at < CLICK_DEDUPE_MS
      )
        return
      lastOpened.current = { id, at: now }
      if (chip) onSearchChange({ day: chip.date, activity: chip.kind })
      else if (record) void navigate(appDateDestination(record.target))
    },
    [appDates, navigate, onSearchChange]
  )
  const onEventClick = useCallback(
    (event: CalEvent) => openAppDate(event.id),
    [openAppDate]
  )
  function eventIdOf(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null
    const element = target.closest<HTMLElement>(
      "[data-cal-event], [data-cal-overflow-event]"
    )
    return (
      element?.dataset.calEvent ?? element?.dataset.calOverflowEvent ?? null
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

  // A background refresh that fails keeps what is showing, without a message.
  // Each failed try counts, so a retry that fails again says so again.
  const loadFailures =
    (calendar.isError ? calendar.errorUpdateCount : 0) +
    (activity.isLoadingError ? activity.errorUpdateCount : 0)
  const { refetch } = calendar
  const { refetch: refetchActivity } = activity
  useEffect(() => {
    if (loadFailures === 0) return
    toast.error(t("calendar.loadFailed"), {
      id: "calendar-load",
      action: {
        label: t("calendar.retry"),
        onClick: () => {
          void refetch()
          void refetchActivity()
        },
      },
    })
  }, [loadFailures, refetch, refetchActivity, t])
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
    <>
      <DirectionProvider direction="ltr">
        {/* Clicks and Enter bubble here from kloq's own event buttons; this box only routes record dates and activity chips. */}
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
            scheme={scheme}
            components={CALENDAR_COMPONENTS}
            date={date}
            onDateChange={onDateChange}
            view={search.view}
            onViewChange={onViewChange}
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
            <Kloq.Toolbar className="min-h-(--header-band)">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {/* The calendar is LTR in an Arabic app too: keep the panel icon
                    unmirrored (the primitive's `rtl:rotate-180` matches any
                    element under html[dir=rtl]; this rule is more specific). */}
                <SidebarTrigger className="shrink-0 md:hidden [&_svg]:rotate-0" />
                <Kloq.Nav className="min-w-0 flex-1" />
                {onlyDates ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    aria-label={`${t(ONLY_DATES_LABELS[onlyDates])}. ${t("calendar.only.showAll")}`}
                    title={t("calendar.only.showAll")}
                    onClick={() => onSearchChange({ dates: undefined })}
                  >
                    {t(ONLY_DATES_LABELS[onlyDates])}
                    <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                  </Button>
                ) : null}
                <AskAgentButton />
              </div>
            </Kloq.Toolbar>
          </Kloq>
        </div>
      </DirectionProvider>
      <CalendarActivitySheet
        day={search.day}
        kind={search.day ? search.activity : undefined}
        onShowEverything={() => onSearchChange({ activity: ALL_ACTIVITY })}
        onClose={() => onSearchChange({ day: undefined, activity: undefined })}
      />
    </>
  )
}
