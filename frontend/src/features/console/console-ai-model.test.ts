import { describe, expect, it } from "vite-plus/test"

import { translate } from "@/lib/i18n/i18n"

import {
  addAiMonths,
  aiAllowanceState,
  aiAmount,
  aiCost,
  aiLastDay,
  aiPaidUntil,
  aiPlainAmount,
  aiPlanPrice,
  aiPlanTerms,
  aiQuestionsLeft,
  aiReversalMoves,
  aiReversedIds,
  aiShopRows,
  aiStatusLabel,
  aiTermDates,
  aiTypedAmount,
} from "./console-ai-model"
import type {
  ConsoleAiAllowance,
  ConsoleAiPayment,
  ConsoleAiPlan,
  ConsoleAiRequest,
  ConsoleAiShop,
} from "./console-api"

const at = (iso: string) => Date.parse(iso)
const iso = (instant: number) => new Date(instant).toISOString()

function allowance(
  overrides: Partial<ConsoleAiAllowance> = {}
): ConsoleAiAllowance {
  return {
    id: "al-1",
    source: "plan",
    plan_name: "Standard",
    questions: 1000,
    used: 360,
    starts_at: "2026-12-01T09:00:00Z",
    ends_at: "2027-01-01T09:00:00Z",
    payment_id: "pay-1",
    cancelled_at: null,
    ...overrides,
  }
}

const PLAN: ConsoleAiPlan = {
  id: "standard",
  kind: "plan",
  name: "Standard",
  questions: 1000,
  currency: "QAR",
  price_1: "10.000",
  price_6: null,
  price_12: "100.000",
  offered: true,
  position: 1,
  version: 1,
}

describe("Console AI terms", () => {
  it("counts months on the shop’s clock, ending short months on their last", () => {
    const months = (start: string, count: number, zone = "UTC") =>
      iso(addAiMonths(at(start), count, zone))
    expect(months("2027-01-31T09:30:15Z", 1)).toBe("2027-02-28T09:30:15.000Z")
    expect(months("2027-01-31T09:30:00Z", 2)).toBe("2027-03-31T09:30:00.000Z")
    expect(months("2027-01-31T09:30:00Z", 12)).toBe("2028-01-31T09:30:00.000Z")
    expect(months("2027-08-31T00:00:00Z", 6)).toBe("2028-02-29T00:00:00.000Z")
    // Already the 31st in Qatar, so February ends it on the 28th there.
    expect(months("2027-01-30T22:00:00Z", 1, "Asia/Qatar")).toBe(
      "2027-02-27T22:00:00.000Z"
    )
  })

  it("starts a term after the paid days, or now", () => {
    const now = at("2027-02-10T08:00:00Z")
    const january = allowance({
      starts_at: "2026-12-31T09:00:00Z",
      ends_at: "2027-01-31T09:00:00Z",
    })
    const february = allowance({
      starts_at: "2027-01-31T09:00:00Z",
      ends_at: "2027-02-28T09:00:00Z",
    })
    const term = (
      overrides: Partial<Parameters<typeof aiTermDates>[0]> = {}
    ) => {
      const { starts, ends } = aiTermDates({
        kind: "plan",
        months: 1,
        start: "after_current",
        allowances: [february, january],
        now,
        timeZone: "UTC",
        ...overrides,
      })
      return [iso(starts), iso(ends)]
    }
    // Counted from the first start, the 31st comes back in March.
    expect(term()).toEqual([
      "2027-02-28T09:00:00.000Z",
      "2027-03-31T09:00:00.000Z",
    ])
    const today = ["2027-02-10T08:00:00.000Z", "2027-03-10T08:00:00.000Z"]
    expect(term({ start: "now" })).toEqual(today)
    expect(term({ allowances: [] })).toEqual(today)
    expect(term({ allowances: [january] })).toEqual(today)
    // A pack starts at once and lasts 12 months.
    expect(term({ kind: "extra" })).toEqual([
      "2027-02-10T08:00:00.000Z",
      "2028-02-10T08:00:00.000Z",
    ])
  })

  it("keeps the first day after a term in the middle was reversed", () => {
    // Paid from 31 January; the month after it was reversed, then paid again.
    const first = allowance({
      starts_at: "2027-01-31T09:00:00Z",
      ends_at: "2027-02-28T09:00:00Z",
    })
    const reversed = allowance({
      starts_at: first.ends_at,
      ends_at: "2027-03-31T09:00:00Z",
      cancelled_at: "2027-02-05T09:00:00Z",
    })
    const { starts, ends } = aiTermDates({
      kind: "plan",
      months: 1,
      start: "after_current",
      allowances: [first, reversed],
      now: at("2027-02-10T08:00:00Z"),
      timeZone: "UTC",
    })
    expect([iso(starts), iso(ends)]).toEqual([
      "2027-02-28T09:00:00.000Z",
      "2027-03-31T09:00:00.000Z",
    ])
  })

  // The cases of the server's own test (`backend/src/ai/plans.rs`).
  const day = (n: number) => Date.UTC(2027, 0, 1) + n * 86_400_000
  const month = (id: string, from: number, to: number) =>
    allowance({
      id: `${id}-${from}`,
      payment_id: id,
      starts_at: iso(day(from)),
      ends_at: iso(day(to)),
    })

  it("follows only the plan that runs now, without a gap", () => {
    const until = (months: ConsoleAiAllowance[], now: number) => {
      const end = aiPaidUntil(months, day(now))
      return end === null ? null : (end - day(0)) / 86_400_000
    }
    const joined = [month("c", 60, 90), month("b", 30, 60), month("a", 0, 30)]
    expect(until(joined, 10)).toBe(90)
    expect(until(joined, 30)).toBe(90)
    expect(until(joined, 90)).toBeNull()
    const gap = [month("a", 0, 30), month("far", 31, 60)]
    expect(until(gap, 10)).toBe(30)
    expect(until(gap, 30)).toBeNull()
    expect(until([month("far", 31, 60)], 10)).toBeNull()
    // A long term runs beside a short one; the next waits for both.
    expect(until([month("long", 0, 90), month("short", 5, 35)], 10)).toBe(90)
  })

  it("starts now when the only paid term has not started", () => {
    const now = day(10)
    const far = month("far", 31, 61)
    const { starts, ends } = aiTermDates({
      kind: "plan",
      months: 1,
      start: "after_current",
      allowances: [far],
      now,
      timeZone: "UTC",
    })
    expect([iso(starts), iso(ends)]).toEqual([
      "2027-01-11T00:00:00.000Z",
      "2027-02-11T00:00:00.000Z",
    ])
  })

  it("counts from the running plan’s first start, beside a shorter one", () => {
    const plan = (
      payment_id: string,
      starts_at: string,
      ends_at: string
    ): ConsoleAiAllowance =>
      allowance({ id: starts_at, payment_id, starts_at, ends_at })
    const { starts, ends } = aiTermDates({
      kind: "plan",
      months: 6,
      start: "after_current",
      allowances: [
        plan("long", "2027-01-31T09:00:00Z", "2027-02-28T09:00:00Z"),
        plan("long", "2027-02-28T09:00:00Z", "2027-03-31T09:00:00Z"),
        plan("short", "2027-02-01T10:00:00Z", "2027-03-01T10:00:00Z"),
      ],
      now: at("2027-02-10T08:00:00Z"),
      timeZone: "UTC",
    })
    expect([iso(starts), iso(ends)]).toEqual([
      "2027-03-31T09:00:00.000Z",
      "2027-09-30T09:00:00.000Z",
    ])
  })

  it("knows when a reversal moves later plans forward", () => {
    const [first, second, third] = [
      month("a", 0, 30),
      month("b", 30, 60),
      month("c", 60, 90),
    ]
    const all = [third, second, first]
    const moves = (
      id: string,
      now: number,
      allowances: ConsoleAiAllowance[] = all
    ) => aiReversalMoves(allowances, id, day(now))
    expect(moves("a", 10)).toBe(true)
    expect(moves("b", 10)).toBe(true)
    expect(moves("c", 10)).toBe(false)
    // The month after it has started, so it and what joins it stay.
    expect(moves("a", 30)).toBe(false)
    // Another plan runs up to the same day, so there is no gap.
    expect(moves("a", 10, [...all, month("beside", 5, 35)])).toBe(false)
    expect(moves("a", 10, [...all, month("beside", 5, 25)])).toBe(true)
    // A pack or a payment already reversed gives no plan months.
    expect(moves("extra", 10)).toBe(false)
    expect(
      moves("a", 10, [
        { ...first, cancelled_at: iso(day(5)) },
        second,
        { ...month("extra", 0, 365), source: "extra" },
      ])
    ).toBe(false)
  })

  it("takes paid days from plan months that still stand", () => {
    const now = at("2026-12-17T08:00:00Z")
    const later = allowance({
      starts_at: "2027-01-01T09:00:00Z",
      ends_at: "2027-02-01T09:00:00Z",
    })
    expect(aiPaidUntil([allowance(), later], now)).toBe(at(later.ends_at))
    expect(
      aiPaidUntil(
        [allowance(), { ...later, cancelled_at: "2026-12-10T00:00:00Z" }],
        now
      )
    ).toBe(at("2027-01-01T09:00:00Z"))
    expect(aiPaidUntil([allowance({ source: "gift" })], now)).toBeNull()
    expect(
      aiPaidUntil([allowance({ ends_at: "2026-12-16T00:00:00Z" })], now)
    ).toBeNull()
  })

  it("shows the last usable day in the operator’s own time zone", () => {
    // Midnight in Qatar: the day before is the last one.
    expect(aiLastDay("2027-01-31T21:00:00Z", "en", "Asia/Qatar")).toBe(
      "31 Jan 2027"
    )
    expect(aiLastDay("2027-01-31T21:00:01Z", "en", "Asia/Qatar")).toBe(
      "1 Feb 2027"
    )
  })
})

describe("Console AI questions", () => {
  const now = at("2026-12-17T08:00:00Z")

  it("says where each allowance stands and counts only running ones", () => {
    const used = allowance({ used: 1000 })
    const later = allowance({ starts_at: "2026-12-20T00:00:00Z" })
    const ended = allowance({ ends_at: "2026-12-17T08:00:00Z" })
    const cancelled = allowance({ cancelled_at: "2026-12-10T00:00:00Z" })
    expect(
      [allowance(), used, later, ended, cancelled].map((item) =>
        aiAllowanceState(item, now)
      )
    ).toEqual(["running", "used", "later", "ended", "cancelled"])
    expect(
      aiQuestionsLeft(
        { allowances: [allowance(), used, later, ended, cancelled] },
        now
      )
    ).toBe(640)
    // The plan's own count, whether or not its month has a row yet.
    const included = { plan_name: "Starter", questions: 100, used: 30 }
    expect(aiQuestionsLeft({ allowances: [], included }, now)).toBe(70)
    expect(
      aiQuestionsLeft(
        { allowances: [allowance({ source: "included" })], included },
        now
      )
    ).toBe(70)
  })

  it("finds the payments a reversal corrected", () => {
    expect([
      ...aiReversedIds([
        { reverses_payment_id: null },
        { reverses_payment_id: "pay-1" },
      ] as ConsoleAiPayment[]),
    ]).toEqual(["pay-1"])
  })
})

describe("Console AI money", () => {
  it("keeps each currency’s own decimals", () => {
    expect(aiPlainAmount("90.000", "QAR")).toBe("90.00")
    expect(aiPlainAmount("9.5", "KWD")).toBe("9.500")
    expect(aiPlainAmount("900.000", "JPY")).toBe("900")
    expect(aiAmount("1250.000", "QAR")).toMatch(/QAR.1,250\.00/)
    // A reversal's amount is below zero.
    expect(aiAmount("-90.000", "QAR")).toMatch(/[-−].*90\.00/)
  })

  it("takes a typed amount only above zero and at the right decimals", () => {
    expect(aiTypedAmount("1250.5", "QAR")).toBe("1250.50")
    expect(aiTypedAmount("0", "QAR")).toBeNull()
    expect(aiTypedAmount("-5", "QAR")).toBeNull()
    expect(aiTypedAmount("5.123", "QAR")).toBeNull()
    expect(aiTypedAmount("5.123", "KWD")).toBe("5.123")
    expect(aiTypedAmount("", "QAR")).toBeNull()
  })

  it("turns millionths of a dollar into dollars", () => {
    expect(aiCost(12_340_000, "en")).toMatch(/\$12\.34/)
    expect(aiCost(1_200, "en")).toMatch(/\$0\.0012/)
    expect(aiCost(0, "en")).toMatch(/\$0\.00/)
  })

  it("offers only the lengths that have a price", () => {
    expect(aiPlanTerms(PLAN)).toEqual([1, 12])
    expect(aiPlanPrice(PLAN, 6)).toBeNull()
    expect(aiPlanTerms({ ...PLAN, kind: "extra" })).toEqual([])
    expect(aiPlanPrice({ ...PLAN, kind: "extra" }, 12)).toBe("10.000")
  })
})

describe("Console AI shops", () => {
  const shop = (id: string): ConsoleAiShop => ({
    business_id: id,
    shop_name: id,
    payer: "kawave",
    plan_name: "Standard",
    months: 1,
    starts_at: "2026-12-01T09:00:00Z",
    ends_at: "2027-01-01T09:00:00Z",
    left: 10,
    questions: 1000,
    status: "active",
  })
  const request = (id: string, requested_at: string) =>
    ({
      business_id: id,
      shop_name: id,
      id: `rq-${id}`,
      requested_at,
    }) as ConsoleAiRequest

  it("counts the days to the last paid one on the calendar", () => {
    const label = (ends_at: string, now: string, lang: "en" | "ar" = "en") =>
      aiStatusLabel(
        {
          ...aiShopRows([{ ...shop("a"), status: "ending", ends_at }], [])[0]!,
        },
        at(now),
        (key, values) => translate(lang, key, values),
        "Asia/Qatar"
      )
    // Paid until 20 December, read early and late on the 17th.
    const ends = "2026-12-20T09:00:00Z"
    expect(label(ends, "2026-12-17T05:00:00Z")).toBe("Ends in 3 days")
    expect(label(ends, "2026-12-17T20:00:00Z")).toBe("Ends in 3 days")
    expect(label(ends, "2026-12-19T05:00:00Z")).toBe("Ends in 1 day")
    expect(label(ends, "2026-12-20T05:00:00Z")).toBe("Ends today")
    expect(label(ends, "2026-12-20T05:00:00Z", "ar")).toBe("ينتهي اليوم")
  })

  it("puts open requests first, longest waiting on top, each shop once", () => {
    const rows = aiShopRows(
      [shop("a"), shop("b")],
      [
        request("b", "2026-12-16T00:00:00Z"),
        request("c", "2026-12-15T00:00:00Z"),
      ]
    )
    expect(rows.map((row) => [row.business_id, row.status])).toEqual([
      ["c", "waiting"],
      ["b", "waiting"],
      ["a", "active"],
    ])
    expect(rows[0].shop).toBeNull()
    expect(rows[1].shop?.plan_name).toBe("Standard")
  })
})
