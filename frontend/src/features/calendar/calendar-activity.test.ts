import { describe, expect, it } from "vite-plus/test"

import type { PlacedEvent } from "@/components/kloq"
import { layoutMonth } from "@/components/kloq/lib/month-grid"
import type { Translate } from "@/lib/i18n/i18n"
import { calendarAr } from "@/lib/i18n/messages/calendar-ar"
import { calendarEn } from "@/lib/i18n/messages/calendar-en"

import {
  activityDayToCalEvent,
  activityDestination,
  activityKindLabel,
  parseActivityEventId,
} from "./calendar-activity"
import { ACTIVITY_KINDS } from "./calendar-api"
import { shopLaneAdapter } from "./calendar-mapping"
import { showsWithDates, validateCalendarSearch } from "./calendar-search"

const words: Translate = (key) => key

describe("kloq's month layout", () => {
  const allDay = (id: string, title: string): PlacedEvent =>
    ({
      id,
      title,
      allDay: true,
      dayIndex: 0,
      endDayIndex: 0,
      startMin: 0,
      segment: { i: 0, n: 1 },
    }) as PlacedEvent

  it("keeps the host's order for all-day events, not the alphabet", () => {
    const { byDay, chips, overflow } = layoutMonth(
      [
        allDay("sale", "Sale · 6"),
        allDay("payment", "Customer payment · 1"),
        allDay("bill", "Bill KW-PO-00000001 due"),
      ],
      { dayCount: 1, slots: 2 }
    )

    expect(byDay[0].map((event) => event.id)).toEqual([
      "sale",
      "payment",
      "bill",
    ])
    expect(chips.map((chip) => chip.event.id)).toContain("sale")
    expect(chips.map((chip) => chip.event.id)).not.toContain("bill")
    expect(overflow[0]).toBeGreaterThan(0)
  })
})

describe("activityDayToCalEvent", () => {
  const chip = activityDayToCalEvent(
    { date: "2026-11-30", kind: "sale", count: 2 },
    "Sale · 2"
  )

  it("is a read-only, one-day, all-day chip", () => {
    expect(chip).toMatchObject({
      id: "app:activity:2026-11-30:sale",
      title: "Sale · 2",
      allDay: true,
      start: "2026-11-30",
      end: "2026-12-01",
      readOnly: true,
      busy: false,
      color: "emerald",
    })
  })

  it("stays off the Timeline, like the record dates", () => {
    expect(shopLaneAdapter(new Set(["person-1"])).laneOf(chip)).toEqual([])
  })

  it("draws a kind it does not know in the plain colour", () => {
    expect(
      activityDayToCalEvent(
        { date: "2026-11-30", kind: "future_kind", count: 1 },
        "x"
      ).color
    ).toBe("blue")
  })
})

describe("parseActivityEventId", () => {
  it("reads the day and kind back", () => {
    expect(parseActivityEventId("app:activity:2026-11-03:sale_return")).toEqual(
      {
        date: "2026-11-03",
        kind: "sale_return",
      }
    )
  })

  it("is null for every other event", () => {
    expect(parseActivityEventId("app:invoice_due:doc-1")).toBeNull()
    expect(parseActivityEventId("ev-0001")).toBeNull()
    expect(parseActivityEventId("app:activity:soon:sale")).toBeNull()
  })
})

describe("activityKindLabel", () => {
  it("has a label in both languages for every kind", () => {
    for (const kind of ACTIVITY_KINDS) {
      const key = activityKindLabel(kind, words) as keyof typeof calendarEn
      expect(key).not.toBe("calendar.activity.kind.other")
      expect(calendarEn[key]).toBeTruthy()
      expect(calendarAr[key]).toBeTruthy()
    }
  })

  it("still names a kind newer than this screen", () => {
    expect(activityKindLabel("future_kind", words)).toBe(
      "calendar.activity.kind.other"
    )
  })
})

describe("activityDestination", () => {
  it.each([
    ["document", { to: "/documents/$documentId", params: { documentId: "x" } }],
    ["party", { to: "/parties/$partyId", params: { partyId: "x" } }],
    ["quote", { to: "/quotes/$workId", params: { workId: "x" } }],
    ["device", { to: "/devices/$deviceId", params: { deviceId: "x" } }],
    ["product", { to: "/catalog", search: { product: "x" } }],
    ["service", { to: "/catalog", search: { service: "x" } }],
    ["purchase_order", { to: "/purchase-orders", search: { order: "x" } }],
    ["transfer", { to: "/transfers", search: { transfer: "x" } }],
    ["stocktake", { to: "/stocktakes", search: { stocktake: "x" } }],
    [
      "warranty_claim",
      { to: "/warranties", search: { tab: "claims", claim: "x" } },
    ],
  ])("opens a %s on its own page", (type, destination) => {
    expect(activityDestination({ type, id: "x" })).toEqual(destination)
  })

  it("opens someone added as a supplier on the supplier sheet", () => {
    expect(
      activityDestination({ type: "party", id: "x" }, "supplier_added")
    ).toEqual({
      to: "/parties/$partyId",
      params: { partyId: "x" },
      search: { from: "supplier" },
    })
  })

  it("gives no link without a target or for an unknown one", () => {
    expect(activityDestination(null)).toBeNull()
    expect(activityDestination({ type: "future", id: "x" })).toBeNull()
  })
})

describe("validateCalendarSearch", () => {
  it("keeps real days, views and kinds", () => {
    expect(
      validateCalendarSearch({
        date: "2026-11-03",
        view: "month",
        day: "2026-11-04",
        activity: "future_kind",
      })
    ).toEqual({
      date: "2026-11-03",
      view: "month",
      day: "2026-11-04",
      activity: "future_kind",
    })
    expect(validateCalendarSearch({ view: 3 }).view).toBe(3)
  })

  it("drops anything else", () => {
    expect(
      validateCalendarSearch({
        date: "2026-02-31",
        view: "decade",
        day: "soon",
        activity: "DROP TABLE",
      })
    ).toEqual({
      date: undefined,
      view: undefined,
      day: undefined,
      activity: undefined,
    })
    expect(validateCalendarSearch({ view: 1 }).view).toBeUndefined()
    expect(validateCalendarSearch({ view: 15 }).view).toBeUndefined()
    expect(validateCalendarSearch({ view: 2.5 }).view).toBeUndefined()
  })

  it("keeps a register's record-date filter only for a known kind", () => {
    expect(validateCalendarSearch({ dates: "invoice_due" }).dates).toBe(
      "invoice_due"
    )
    expect(validateCalendarSearch({ dates: "sale" }).dates).toBeUndefined()
    expect(validateCalendarSearch({ dates: 3 }).dates).toBeUndefined()
  })
})

describe("showsWithDates", () => {
  it("shows staff events and that kind of record date, and hides the rest", () => {
    const shown = [
      "ev-1",
      "app:invoice_due:doc-1",
      "app:bill_due:doc-2",
      "app:activity:2026-11-03:sale",
    ].filter((id) => showsWithDates(id, "invoice_due"))
    expect(shown).toEqual(["ev-1", "app:invoice_due:doc-1"])
    expect(showsWithDates("app:activity:2026-11-03:sale", undefined)).toBe(true)
  })
})
