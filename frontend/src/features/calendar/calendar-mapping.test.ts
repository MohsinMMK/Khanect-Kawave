import { describe, expect, it } from "vite-plus/test"

import {
  applyPlan,
  type CalEvent,
  editOccurrence,
  type KloqChange,
  nextOccurrence,
} from "@/components/kloq"
import { controlledStore } from "@/components/kloq/lib/calendar-store"
import { calendarAr } from "@/lib/i18n/messages/calendar-ar"
import { calendarEn } from "@/lib/i18n/messages/calendar-en"

import type { CalendarAppDate, CalendarEventView } from "./calendar-api"
import {
  appDateDestination,
  appDateToCalEvent,
  calEventToInput,
  CalendarPlanError,
  nextDay,
  planChange,
  rangeToQuery,
  serverEventToCalEvent,
  shopLaneAdapter,
  shopLanes,
  type ShopCalEvent,
  UNASSIGNED_LANE_ID,
} from "./calendar-mapping"

const SERVER_BASE: CalendarEventView = {
  id: "ev-0001aaaa",
  title: "Stock count",
  description: null,
  location: null,
  meeting_url: null,
  color: null,
  calendar_id: null,
  busy: null,
  all_day: false,
  start: "2026-11-03T09:00:00+03:00",
  end: "2026-11-03T10:00:00+03:00",
  time_zone: null,
  rrule: null,
  exdates: null,
  recurrence_id: null,
  reminders: null,
  attendees: null,
  organizer: null,
  resource_user_id: null,
  version: 3,
  created_by_user_id: "user-1",
  created_by_name: "Amal",
  created_at: "2026-11-01T08:00:00Z",
  updated_by_name: "Amal",
  updated_at: "2026-11-01T08:00:00Z",
}

describe("serverEventToCalEvent", () => {
  it("keeps only kloq fields and leaves nulls out", () => {
    expect(serverEventToCalEvent(SERVER_BASE)).toEqual({
      id: "ev-0001aaaa",
      title: "Stock count",
      start: "2026-11-03T09:00:00+03:00",
      end: "2026-11-03T10:00:00+03:00",
    })
  })

  it("reads the saved stand-in title as no title", () => {
    for (const title of [
      calendarEn["calendar.untitled"],
      calendarAr["calendar.untitled"],
    ])
      expect(serverEventToCalEvent({ ...SERVER_BASE, title }).title).toBe("")
  })

  it("maps an all-day recurring event with its lane, reminders and attendees", () => {
    const event = serverEventToCalEvent({
      ...SERVER_BASE,
      all_day: true,
      start: "2026-11-03",
      end: "2026-11-04",
      color: "rose",
      calendar_id: "shop",
      busy: false,
      time_zone: "Asia/Qatar",
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      exdates: ["2026-11-10"],
      reminders: [{ minutes_before: 30, method: "popup" }],
      attendees: [{ email: "a@shop.qa", name: null, status: "accepted" }],
      organizer: "owner@shop.qa",
      resource_user_id: "user-2",
    })
    expect(event).toEqual({
      id: "ev-0001aaaa",
      title: "Stock count",
      allDay: true,
      start: "2026-11-03",
      end: "2026-11-04",
      color: "rose",
      calendarId: "shop",
      busy: false,
      timeZone: "Asia/Qatar",
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      exdates: ["2026-11-10"],
      reminders: [{ minutesBefore: 30, method: "popup" }],
      attendees: [{ email: "a@shop.qa", status: "accepted" }],
      organizer: "owner@shop.qa",
      resourceId: "user-2",
    })
    expect(event).not.toHaveProperty("version")
  })

  it("drops a colour kloq cannot draw", () => {
    expect(
      serverEventToCalEvent({ ...SERVER_BASE, color: "teal" })
    ).not.toHaveProperty("color")
  })
})

describe("calEventToInput", () => {
  it("round-trips an all-day recurring event", () => {
    const server: CalendarEventView = {
      ...SERVER_BASE,
      all_day: true,
      start: "2026-11-03",
      end: "2026-11-05",
      color: "amber",
      rrule: "FREQ=MONTHLY",
      exdates: ["2026-12-03"],
      recurrence_id: null,
      reminders: [{ minutes_before: 1440, method: null }],
      resource_user_id: "user-2",
    }
    const input = calEventToInput(serverEventToCalEvent(server), "Untitled")
    expect(input).toEqual({
      title: "Stock count",
      description: null,
      location: null,
      meeting_url: null,
      color: "amber",
      calendar_id: null,
      busy: null,
      all_day: true,
      start: "2026-11-03",
      end: "2026-11-05",
      time_zone: null,
      rrule: "FREQ=MONTHLY",
      exdates: ["2026-12-03"],
      recurrence_id: null,
      reminders: [{ minutes_before: 1440, method: null }],
      attendees: null,
      organizer: null,
      resource_user_id: "user-2",
    })
  })

  it("sends a detached occurrence with its recurrence id", () => {
    const occurrence: ShopCalEvent = {
      id: "ev-0002bbbb",
      title: "  Delivery  ",
      start: "2026-11-10T09:00:00+03:00",
      end: "2026-11-10T09:30:00+03:00",
      recurrenceId: "2026-11-10T09:00:00+03:00",
      exdates: [],
      description: "   ",
      readOnly: false,
    }
    const input = calEventToInput(occurrence, "Untitled")
    expect(input.title).toBe("Delivery")
    expect(input.all_day).toBe(false)
    expect(input.recurrence_id).toBe("2026-11-10T09:00:00+03:00")
    expect(input.exdates).toBeNull()
    expect(input.description).toBeNull()
    expect(input).not.toHaveProperty("readOnly")
    expect(input).not.toHaveProperty("id")
  })

  it("names a blank title", () => {
    const blank: CalEvent = {
      id: "ev-0003cccc",
      title: " ",
      start: "2026-11-03T09:00:00+03:00",
      end: "2026-11-03T10:00:00+03:00",
    }
    expect(calEventToInput(blank, "Untitled").title).toBe("Untitled")
  })
})

describe("app dates", () => {
  const invoiceDue: CalendarAppDate = {
    kind: "invoice_due",
    date: "2026-12-31",
    id: "invoice_due:doc-1",
    label: "INV-0042",
    party_name: "Ali",
    target: { type: "document", id: "doc-1" },
  }

  it("become read-only all-day events on their own calendar", () => {
    expect(appDateToCalEvent(invoiceDue, "Invoice INV-0042 due")).toEqual({
      id: "app:invoice_due:doc-1",
      title: "Invoice INV-0042 due",
      allDay: true,
      start: "2026-12-31",
      end: "2027-01-01",
      readOnly: true,
      busy: false,
      calendarId: "app-dates",
      color: "emerald",
    })
  })

  it("open their record", () => {
    expect(appDateDestination(invoiceDue.target)).toEqual({
      to: "/documents/$documentId",
      params: { documentId: "doc-1" },
    })
    expect(appDateDestination({ type: "warranty", id: "w-1" })).toEqual({
      to: "/warranties",
      search: { tab: "devices", warranty: "w-1" },
    })
    expect(appDateDestination({ type: "lot", id: "lot-1" })).toEqual({
      to: "/lots",
      search: { batch: "lot-1" },
    })
  })

  it("step across month and leap days", () => {
    expect(nextDay("2028-02-28")).toBe("2028-02-29")
    expect(nextDay("2026-02-28")).toBe("2026-03-01")
  })
})

describe("planChange", () => {
  const event: ShopCalEvent = {
    id: "ev-0004dddd",
    title: "Supplier visit",
    start: "2026-11-03T09:00:00+03:00",
    end: "2026-11-03T10:00:00+03:00",
  }

  it("plans add, update and remove", () => {
    expect(planChange({ type: "add", event })).toEqual([
      { kind: "create", id: event.id, event },
    ])
    expect(
      planChange({
        type: "update",
        id: event.id,
        patch: { resourceId: "user-3" } as Partial<CalEvent>,
        prev: event,
      })
    ).toEqual([
      {
        kind: "update",
        id: event.id,
        event: { ...event, resourceId: "user-3" },
      },
    ])
    expect(planChange({ type: "remove", event })).toEqual([
      { kind: "remove", id: event.id },
    ])
  })

  it("saves a batch's creates, then updates, then removals, each in kloq's order", () => {
    const other: ShopCalEvent = { ...event, id: "ev-0006ffff" }
    const added: ShopCalEvent = { ...event, id: "ev-0007gggg" }
    const change: KloqChange = {
      type: "batch",
      changes: [
        { type: "remove", event: other },
        { type: "update", id: event.id, patch: { title: "A" }, prev: event },
        { type: "add", event: added },
        { type: "update", id: other.id, patch: { title: "B" }, prev: other },
        { type: "add", event: { ...added, id: "ev-0008hhhh" } },
      ],
    }
    expect(
      planChange(change).map((request) => `${request.kind} ${request.id}`)
    ).toEqual([
      "create ev-0007gggg",
      "create ev-0008hhhh",
      "update ev-0004dddd",
      "update ev-0006ffff",
      "remove ev-0006ffff",
    ])
  })

  /** The change kloq's own store commits for a recurring edit at `scope`. */
  function recurringEdit(
    master: ShopCalEvent,
    scope: "this" | "following"
  ): KloqChange {
    const second = nextOccurrence(master, master.start)
    if (!second) throw new Error("The series has no second occurrence.")
    const commits: KloqChange[] = []
    const store = controlledStore([master], () => undefined, {
      onCommit: (change) => {
        commits.push(change)
      },
    })
    applyPlan(
      store,
      editOccurrence(master, second, { title: "Moved delivery" }, scope, {
        makeId: () => "ev-0009split",
      })
    )
    expect(commits).toHaveLength(1)
    return commits[0]
  }

  const series: ShopCalEvent = {
    ...event,
    id: "ev-000aseries",
    rrule: "FREQ=DAILY;COUNT=5",
  }

  it("adds a detached occurrence before it trims the series ('this')", () => {
    const change = recurringEdit(series, "this")
    // kloq lists the master's EXDATE first.
    expect(
      change.type === "batch" && change.changes.map((c) => c.type)
    ).toEqual(["update", "add"])
    const [create, update] = planChange(change)
    expect(create).toMatchObject({ kind: "create", id: "ev-0009split" })
    expect(create.kind === "create" && create.event).toMatchObject({
      title: "Moved delivery",
      recurrenceId: expect.any(String),
    })
    expect(update).toMatchObject({ kind: "update", id: series.id })
    expect(update.kind === "update" && update.event.exdates).toHaveLength(1)
  })

  it("adds the new tail before it shortens the series ('following')", () => {
    const change = recurringEdit(series, "following")
    expect(
      change.type === "batch" && change.changes.map((c) => c.type)
    ).toEqual(["update", "add"])
    const [create, update] = planChange(change)
    expect(create).toMatchObject({ kind: "create", id: "ev-0009split" })
    expect(create.kind === "create" && create.event.rrule).toBe(
      "FREQ=DAILY;COUNT=4"
    )
    expect(update).toMatchObject({ kind: "update", id: series.id })
    expect(update.kind === "update" && update.event.rrule).toBe(
      "FREQ=DAILY;COUNT=1"
    )
  })

  it("rejects a reset, record dates and ids the API refuses", () => {
    expect(() => planChange({ type: "reset" })).toThrow(CalendarPlanError)
    expect(() =>
      planChange({
        type: "batch",
        changes: [{ type: "add", event }, { type: "reset" }],
      })
    ).toThrow(CalendarPlanError)
    expect(() =>
      planChange({
        type: "remove",
        event: { ...event, id: "app:invoice_due:doc-1", readOnly: true },
      })
    ).toThrow(CalendarPlanError)
    expect(() =>
      planChange({ type: "add", event: { ...event, id: "short" } })
    ).toThrow(CalendarPlanError)
    // A copy of a record date has a fresh, valid id but is still read-only.
    expect(() =>
      planChange({ type: "add", event: { ...event, readOnly: true } })
    ).toThrow(CalendarPlanError)
  })
})

describe("timeline lanes", () => {
  const people = [
    { id: "user-1", name: "Amal" },
    { id: "user-2", name: "Badr" },
  ]
  const adapter = shopLaneAdapter(new Set(people.map((person) => person.id)))
  const staffEvent: ShopCalEvent = {
    id: "ev-000blanes",
    title: "Shelf count",
    start: "2026-11-03T09:00:00+03:00",
    end: "2026-11-03T10:00:00+03:00",
  }

  it("lists staff, then Unassigned", () => {
    expect(shopLanes(people, "Unassigned")).toEqual([
      { id: "user-1", label: "Amal" },
      { id: "user-2", label: "Badr" },
      { id: UNASSIGNED_LANE_ID, label: "Unassigned" },
    ])
  })

  it("puts events with no person, or one no longer listed, on Unassigned", () => {
    expect(
      adapter.laneOf({ ...staffEvent, resourceId: "user-2" } as CalEvent)
    ).toBe("user-2")
    expect(adapter.laneOf(staffEvent)).toBe(UNASSIGNED_LANE_ID)
    expect(adapter.laneOf({ ...staffEvent, resourceId: "" } as CalEvent)).toBe(
      UNASSIGNED_LANE_ID
    )
    expect(
      adapter.laneOf({ ...staffEvent, resourceId: "user-gone" } as CalEvent)
    ).toBe(UNASSIGNED_LANE_ID)
  })

  it("keeps record dates off the Timeline", () => {
    const due = appDateToCalEvent(
      {
        kind: "invoice_due",
        date: "2026-11-03",
        id: "invoice_due:doc-1",
        label: "INV-1",
        party_name: null,
        target: { type: "document", id: "doc-1" },
      },
      "Invoice INV-1 due"
    )
    expect(adapter.laneOf(due)).toEqual([])
  })

  it("saves a drop on Unassigned as no person, and a drop on a person as them", () => {
    const assigned = { ...staffEvent, resourceId: "user-1" } as ShopCalEvent
    const unassign = adapter.assign(assigned, UNASSIGNED_LANE_ID)
    expect(unassign).toEqual({ resourceId: undefined })
    const unassigned = planChange({
      type: "update",
      id: assigned.id,
      patch: unassign,
      prev: assigned,
    })[0]
    expect(
      unassigned.kind === "update" &&
        calEventToInput(unassigned.event, "Untitled").resource_user_id
    ).toBeNull()

    const assign = adapter.assign(staffEvent, "user-2")
    expect(assign).toEqual({ resourceId: "user-2" })
    const reassigned = planChange({
      type: "update",
      id: staffEvent.id,
      patch: assign,
      prev: staffEvent,
    })[0]
    expect(
      reassigned.kind === "update" &&
        calEventToInput(reassigned.event, "Untitled").resource_user_id
    ).toBe("user-2")
  })

  it("leaves a former staff member on an event moved inside Unassigned", () => {
    expect(
      adapter.assign(
        { ...staffEvent, resourceId: "user-gone" } as CalEvent,
        UNASSIGNED_LANE_ID
      )
    ).toEqual({})
  })
})

describe("rangeToQuery", () => {
  it("uses local days and an exclusive end", () => {
    expect(rangeToQuery(new Date(2026, 9, 26), new Date(2026, 11, 14))).toEqual(
      { from: "2026-10-26", to: "2026-12-14" }
    )
  })

  it("covers a partial last day and clamps to 400 days", () => {
    expect(
      rangeToQuery(new Date(2026, 10, 3), new Date(2026, 10, 3, 12))
    ).toEqual({ from: "2026-11-03", to: "2026-11-04" })
    expect(rangeToQuery(new Date(2026, 0, 1), new Date(2028, 0, 1)).to).toBe(
      "2027-02-05"
    )
  })
})
