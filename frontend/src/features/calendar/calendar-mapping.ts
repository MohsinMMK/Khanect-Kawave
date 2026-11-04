/**
 * Pure conversions between the calendar API and kloq's event model, plus the
 * plan that turns one kloq change into API requests. No React, no I/O.
 */
import type {
  CalEvent,
  CalEventPatch,
  EventColor,
  KloqChange,
  Lane,
  LaneAdapter,
} from "@/components/kloq"
import { calendarAr, calendarEn } from "@/lib/i18n/messages/calendar"

import {
  CALENDAR_COLORS,
  type AppDateKind,
  type CalendarAppDate,
  type CalendarColor,
  type CalendarEventInput,
  type CalendarEventView,
} from "./calendar-api"

/** A kloq event that may sit on a staff lane (`byResourceId()` reads it). */
export type ShopCalEvent = CalEvent & { resourceId?: string }

/** Calendar id of the read-only record dates, so they never mix with staff events. */
export const APP_DATES_CALENDAR_ID = "app-dates"
/** Prefix that marks a read-only record date's event id. */
export const APP_DATE_ID_PREFIX = "app:"

/** The event ids the API accepts (`docs/api.md`, Calendar). */
const EVENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 86_400_000
/** `to` may be at most this many days after `from`. */
export const MAX_RANGE_DAYS = 400

export const APP_DATE_COLORS: Readonly<Record<AppDateKind, CalendarColor>> = {
  invoice_due: "emerald",
  bill_due: "amber",
  quote_expiry: "violet",
  follow_up: "blue",
  warranty_end: "rose",
  lot_expiry: "amber",
}

function isCalendarColor(value: unknown): value is CalendarColor {
  return (
    typeof value === "string" &&
    (CALENDAR_COLORS as readonly string[]).includes(value)
  )
}

function blankToNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  return value.trim() === "" ? null : value
}

function emptyToNull<T>(values: readonly T[] | null | undefined): T[] | null {
  return values && values.length > 0 ? [...values] : null
}

/** Drops keys whose value is undefined, so optional kloq fields stay absent. */
function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined)
  ) as T
}

/**
 * The stand-in titles an untitled event is saved with (the API needs a
 * title). They read back as no title, so kloq shows its own placeholder and
 * an event drawn and then named does not start with this word.
 */
const UNTITLED_TITLES: ReadonlySet<string> = new Set([
  calendarEn["calendar.untitled"],
  calendarAr["calendar.untitled"],
])

/** A server event as a kloq event. Server bookkeeping (version, authors) stays out. */
export function serverEventToCalEvent(view: CalendarEventView): ShopCalEvent {
  const core = withoutUndefined({
    id: view.id,
    title: UNTITLED_TITLES.has(view.title) ? "" : view.title,
    description: view.description ?? undefined,
    location: view.location ?? undefined,
    meetingUrl: view.meeting_url ?? undefined,
    color: isCalendarColor(view.color)
      ? (view.color satisfies EventColor)
      : undefined,
    calendarId: view.calendar_id ?? undefined,
    busy: view.busy ?? undefined,
    timeZone: view.time_zone ?? undefined,
    rrule: view.rrule ?? undefined,
    exdates: view.exdates ?? undefined,
    recurrenceId: view.recurrence_id ?? undefined,
    reminders: view.reminders?.map((reminder) =>
      withoutUndefined({
        minutesBefore: reminder.minutes_before,
        method: reminder.method ?? undefined,
      })
    ),
    attendees: view.attendees?.map((attendee) =>
      withoutUndefined({
        email: attendee.email,
        name: attendee.name ?? undefined,
        status: attendee.status ?? undefined,
        optional: attendee.optional ?? undefined,
      })
    ),
    organizer: view.organizer ?? undefined,
    resourceId: view.resource_user_id ?? undefined,
    start: view.start,
    end: view.end,
  })
  return view.all_day ? { ...core, allDay: true } : core
}

/**
 * A kloq event as the create/update body. Every field is sent (the update
 * replaces the whole event); kloq-only keys such as `readOnly` are dropped.
 */
export function calEventToInput(
  event: ShopCalEvent,
  untitled: string
): CalendarEventInput {
  const title = event.title.trim()
  return {
    title: title === "" ? untitled : title,
    description: blankToNull(event.description),
    location: blankToNull(event.location),
    meeting_url: blankToNull(event.meetingUrl),
    color: isCalendarColor(event.color) ? event.color : null,
    calendar_id: blankToNull(event.calendarId),
    busy: event.busy ?? null,
    all_day: event.allDay === true,
    start: event.start,
    end: event.end,
    time_zone: blankToNull(event.timeZone),
    rrule: blankToNull(event.rrule),
    exdates: emptyToNull(event.exdates),
    recurrence_id: blankToNull(event.recurrenceId),
    reminders: emptyToNull(
      event.reminders?.map((reminder) => ({
        minutes_before: reminder.minutesBefore,
        method: reminder.method ?? null,
      }))
    ),
    attendees: emptyToNull(
      event.attendees?.map((attendee) => ({
        email: attendee.email,
        name: blankToNull(attendee.name),
        status: attendee.status ?? null,
        optional: attendee.optional ?? null,
      }))
    ),
    organizer: blankToNull(event.organizer),
    resource_user_id: blankToNull(event.resourceId),
  }
}

/** The day after a `YYYY-MM-DD` date, as `YYYY-MM-DD` (calendar arithmetic, no zone). */
export function nextDay(date: string): string {
  const match = DATE_ONLY_PATTERN.exec(date)
  if (!match) throw new Error(`Not a date: ${date}`)
  const next = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) +
      MS_PER_DAY
  )
  return next.toISOString().slice(0, 10)
}

/** A record date as a read-only all-day event, titled by the caller (translated). */
export function appDateToCalEvent(
  date: CalendarAppDate,
  title: string
): ShopCalEvent {
  return {
    id: `${APP_DATE_ID_PREFIX}${date.id}`,
    title,
    allDay: true,
    start: date.date,
    end: nextDay(date.date),
    readOnly: true,
    busy: false,
    calendarId: APP_DATES_CALENDAR_ID,
    color: APP_DATE_COLORS[date.kind],
  }
}

export function isAppDateEventId(id: string): boolean {
  return id.startsWith(APP_DATE_ID_PREFIX)
}

/** Where a record date opens: the record's own page or register sheet. */
export type AppDateDestination =
  | { to: "/documents/$documentId"; params: { documentId: string } }
  | { to: "/quotes/$workId"; params: { workId: string } }
  | { to: "/parties/$partyId"; params: { partyId: string } }
  | {
      to: "/warranties"
      search: { tab: "devices"; warranty: string }
    }
  | { to: "/lots"; search: { batch: string } }

export function appDateDestination(
  target: CalendarAppDate["target"]
): AppDateDestination {
  switch (target.type) {
    case "document":
      return { to: "/documents/$documentId", params: { documentId: target.id } }
    case "quote":
      return { to: "/quotes/$workId", params: { workId: target.id } }
    case "party":
      return { to: "/parties/$partyId", params: { partyId: target.id } }
    case "warranty":
      return {
        to: "/warranties",
        search: { tab: "devices", warranty: target.id },
      }
    case "lot":
      return { to: "/lots", search: { batch: target.id } }
  }
}

/** Why a kloq change cannot be saved; the screen words it for staff. */
export type CalendarPlanErrorReason =
  | "reset"
  | "read_only"
  | "invalid_id"
  /** An update or removal of an event this screen has no version for. */
  | "unknown_version"

export class CalendarPlanError extends Error {
  readonly reason: CalendarPlanErrorReason
  constructor(reason: CalendarPlanErrorReason, message: string) {
    super(message)
    this.name = "CalendarPlanError"
    this.reason = reason
  }
}

/** One API request a kloq change needs, in the order they must run. */
export type PlannedRequest =
  | { kind: "create"; id: string; event: ShopCalEvent }
  | { kind: "update"; id: string; event: ShopCalEvent }
  | { kind: "remove"; id: string }

function checkWritableId(id: string): void {
  if (isAppDateEventId(id))
    throw new CalendarPlanError(
      "read_only",
      "Dates from other records can't be changed here."
    )
  if (!EVENT_ID_PATTERN.test(id))
    throw new CalendarPlanError("invalid_id", `Unsupported event id: ${id}`)
}

/** Creates, then updates, then removals; see {@link planChange}. */
const REQUEST_ORDER: Readonly<Record<PlannedRequest["kind"], number>> = {
  create: 0,
  update: 1,
  remove: 2,
}

/**
 * The requests that save one kloq change; a reset (kloq's "restore the demo
 * events") is never sent to the shop calendar.
 *
 * A batch saves its creates first, then its updates, then its removals,
 * keeping kloq's order inside each group. kloq lists a recurring edit as
 * "trim the series, then add the detached occurrence or the new tail"; saved
 * in that order, a failed add would lose that occurrence or the whole tail.
 * With the add first, a failure leaves the series as it was.
 */
export function planChange(change: KloqChange): PlannedRequest[] {
  if (change.type !== "batch") return planSingle(change)
  return change.changes
    .flatMap(planChange)
    .map((request, index) => ({ request, index }))
    .sort(
      (a, b) =>
        REQUEST_ORDER[a.request.kind] - REQUEST_ORDER[b.request.kind] ||
        a.index - b.index
    )
    .map(({ request }) => request)
}

function planSingle(
  change: Exclude<KloqChange, { type: "batch" }>
): PlannedRequest[] {
  switch (change.type) {
    case "add":
      checkWritableId(change.event.id)
      if (change.event.readOnly)
        throw new CalendarPlanError(
          "read_only",
          "Read-only events can't be changed."
        )
      return [{ kind: "create", id: change.event.id, event: change.event }]
    case "update": {
      checkWritableId(change.id)
      if (change.prev.readOnly)
        throw new CalendarPlanError(
          "read_only",
          "Read-only events can't be changed."
        )
      const event = { ...change.prev, ...change.patch } as ShopCalEvent
      return [{ kind: "update", id: change.id, event }]
    }
    case "remove":
      checkWritableId(change.event.id)
      return [{ kind: "remove", id: change.event.id }]
    case "reset":
      throw new CalendarPlanError(
        "reset",
        "The shop calendar can't be reset from here."
      )
  }
}

/** The Timeline lane for staff events with no person, or a person no longer listed. */
export const UNASSIGNED_LANE_ID = "kawave:unassigned"

/** Timeline lanes: one per active staff member, then "Unassigned" last. */
export function shopLanes(
  people: readonly { id: string; name: string }[],
  unassignedLabel: string
): Lane[] {
  return [
    ...people.map((person) => ({ id: person.id, label: person.name })),
    { id: UNASSIGNED_LANE_ID, label: unassignedLabel },
  ]
}

function resourceIdOf(event: CalEvent): string | null {
  const value = (event as ShopCalEvent).resourceId
  return typeof value === "string" && value !== "" ? value : null
}

/**
 * kloq's lane adapter for the staff Timeline, extending `byResourceId()`: a
 * staff event with no person, or with a person who is not a listed lane (no
 * longer active), sits on the "Unassigned" lane instead of vanishing. Record
 * dates stay off the Timeline; they belong to no one.
 */
export function shopLaneAdapter(personIds: ReadonlySet<string>): LaneAdapter {
  return {
    laneOf(event) {
      if (
        isAppDateEventId(event.id) ||
        event.calendarId === APP_DATES_CALENDAR_ID
      )
        return []
      const person = resourceIdOf(event)
      return person !== null && personIds.has(person)
        ? person
        : UNASSIGNED_LANE_ID
    },
    assign(event, laneId) {
      if (laneId !== UNASSIGNED_LANE_ID)
        return { resourceId: laneId } as CalEventPatch
      // kloq merges this on every move, even inside one lane, so a person who
      // is no longer listed stays on the event until someone picks a lane.
      const person = resourceIdOf(event)
      return person !== null && personIds.has(person)
        ? ({ resourceId: undefined } as CalEventPatch)
        : {}
    },
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** A Date's own local calendar day; kloq hands display-zone proxies, so local fields are the shop's day. */
export function localDateString(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function dayNumber(date: string): number {
  const match = DATE_ONLY_PATTERN.exec(date)
  if (!match) throw new Error(`Not a date: ${date}`)
  return (
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) /
    MS_PER_DAY
  )
}

function dateOfDayNumber(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10)
}

/**
 * kloq's visible (padded) range as the API's `from`/`to` days: `to` is
 * exclusive, at least one day after `from` and at most 400 days after it.
 */
export function rangeToQuery(
  start: Date,
  end: Date
): { from: string; to: string } {
  const from = localDateString(start)
  const fromDay = dayNumber(from)
  const endDate = localDateString(end)
  const endsAtMidnight =
    end.getHours() === 0 &&
    end.getMinutes() === 0 &&
    end.getSeconds() === 0 &&
    end.getMilliseconds() === 0
  // A range ending inside a day still needs that whole day.
  let toDay = dayNumber(endDate) + (endsAtMidnight ? 0 : 1)
  toDay = Math.min(Math.max(toDay, fromDay + 1), fromDay + MAX_RANGE_DAYS)
  return { from, to: dateOfDayNumber(toDay) }
}
