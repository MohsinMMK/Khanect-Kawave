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

/**
 * What the shop's activity can list (`docs/api.md`, Shop activity). A newer
 * server may send a kind this list does not have yet; it still shows.
 */
export const ACTIVITY_KINDS = [
  "sale",
  "sale_return",
  "customer_receipt",
  "customer_deposit",
  "customer_deposit_refund",
  "cash_movement",
  "warranty_claim",
  "supplier_purchase",
  "customer_purchase",
  "purchase_return",
  "supplier_payment",
  "supplier_advance",
  "supplier_advance_refund",
  "cash_expense",
  "card_settlement",
  "inventory_adjustment",
  "opening_balance",
  "accountant_journal",
  "trade_in_offset",
  "cash_variance",
  "sale_credit_note",
  "reversal",
  "invoice_corrected",
  "customer_added",
  "supplier_added",
  "product_added",
  "service_added",
  "product_edited",
  "service_edited",
  "quote_issued",
  "quote_approved",
  "quote_declined",
  "quote_cancelled",
  "purchase_order",
  "purchase_order_confirmed",
  "purchase_order_cancelled",
  "transfer",
  "transfer_dispatched",
  "transfer_received",
  "transfer_returned",
  "transfer_cancelled",
  "stocktake",
  "stocktake_approved",
  "till_opened",
  "till_closed",
  "period_opened",
  "period_closed",
  "period_reopened",
  "device_identifier_corrected",
  "device_hold_released",
  "warranty_claim_updated",
] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

/** How many things of one kind happened on one shop day. */
export type ActivityDayCount = { date: string; kind: string; count: number }

export type ActivityCounts = { days: ActivityDayCount[] }

/** One thing that happened; never carries an amount, cost, memo or note. */
export type ActivityEntry = {
  id: string
  kind: string
  at: string
  date: string
  label: string
  party_name: string | null
  actor_name: string | null
  location_name: string | null
  backdated: boolean
  target: { type: string; id: string } | null
}

export type ActivityDayPage = {
  entries: ActivityEntry[]
  next_cursor: string | null
}

export function fetchCalendarActivity(
  from: string,
  to: string,
  signal?: AbortSignal
): Promise<ActivityCounts> {
  const query = new URLSearchParams({ from, to })
  return apiRequest<ActivityCounts>("GET", `/api/calendar/activity?${query}`, {
    signal,
  })
}

/** One page of a day, newest first; no `kind` lists everything. */
export function fetchCalendarActivityDay(
  date: string,
  kind: string | undefined,
  cursor: string | undefined,
  signal?: AbortSignal
): Promise<ActivityDayPage> {
  const query = new URLSearchParams({ date })
  if (kind) query.set("kind", kind)
  if (cursor) query.set("cursor", cursor)
  return apiRequest<ActivityDayPage>(
    "GET",
    `/api/calendar/activity/day?${query}`,
    { signal }
  )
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
