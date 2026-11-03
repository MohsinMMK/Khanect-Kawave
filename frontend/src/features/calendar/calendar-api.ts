import { apiRequest } from "@/lib/http"

/** Event colours the API accepts; the same palette keys kloq draws. */
export const CALENDAR_COLORS = [
  "blue",
  "violet",
  "emerald",
  "amber",
  "rose",
] as const
export type CalendarColor = (typeof CALENDAR_COLORS)[number]

export type CalendarReminder = {
  minutes_before: number
  method?: "popup" | "email" | null
}

export type CalendarAttendee = {
  email: string
  name?: string | null
  status?: "accepted" | "declined" | "tentative" | "pending" | null
  optional?: boolean | null
}

/** The body of a create or an update (`docs/api.md`, Calendar). */
export type CalendarEventInput = {
  title: string
  description: string | null
  location: string | null
  meeting_url: string | null
  color: CalendarColor | null
  calendar_id: string | null
  busy: boolean | null
  all_day: boolean
  start: string
  end: string
  time_zone: string | null
  rrule: string | null
  exdates: string[] | null
  recurrence_id: string | null
  reminders: CalendarReminder[] | null
  attendees: CalendarAttendee[] | null
  organizer: string | null
  resource_user_id: string | null
}

/** A staff event as the API returns it: every key present, null when empty. */
export type CalendarEventView = Omit<
  CalendarEventInput,
  "color" | "reminders" | "attendees"
> & {
  id: string
  color: string | null
  reminders: CalendarReminder[] | null
  attendees: CalendarAttendee[] | null
  version: number
  created_by_user_id: string
  created_by_name: string
  created_at: string
  updated_by_name: string
  updated_at: string
}

export type CalendarPerson = { id: string; name: string }

export type AppDateKind =
  | "invoice_due"
  | "bill_due"
  | "quote_expiry"
  | "follow_up"
  | "warranty_end"
  | "lot_expiry"

export type AppDateTargetType =
  | "document"
  | "quote"
  | "party"
  | "warranty"
  | "lot"

/** A read-only date from another record; `id` is `<kind>:<source id>`. */
export type CalendarAppDate = {
  kind: AppDateKind
  date: string
  id: string
  label: string
  party_name: string | null
  target: { type: AppDateTargetType; id: string }
}

export type CalendarRange = {
  events: CalendarEventView[]
  events_truncated: boolean
  people: CalendarPerson[]
  dates: CalendarAppDate[]
  dates_truncated: boolean
}

export function fetchCalendarRange(
  from: string,
  to: string,
  signal?: AbortSignal
): Promise<CalendarRange> {
  const query = new URLSearchParams({ from, to })
  return apiRequest<CalendarRange>("GET", `/api/calendar?${query}`, { signal })
}

export function createCalendarEvent(
  id: string,
  input: CalendarEventInput,
  idempotencyKey: string
): Promise<CalendarEventView> {
  return apiRequest<CalendarEventView>("POST", "/api/calendar/events", {
    body: { ...input, id, idempotency_key: idempotencyKey },
  })
}

export function updateCalendarEvent(
  id: string,
  input: CalendarEventInput,
  expectedVersion: number
): Promise<CalendarEventView> {
  return apiRequest<CalendarEventView>(
    "POST",
    `/api/calendar/events/${encodeURIComponent(id)}/update`,
    { body: { ...input, expected_version: expectedVersion } }
  )
}

export async function removeCalendarEvent(
  id: string,
  expectedVersion: number
): Promise<void> {
  await apiRequest<undefined>(
    "POST",
    `/api/calendar/events/${encodeURIComponent(id)}/remove`,
    { body: { expected_version: expectedVersion } }
  )
}
