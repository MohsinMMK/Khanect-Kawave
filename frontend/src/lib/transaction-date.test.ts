import { describe, expect, it, vi } from "vite-plus/test"
import {
  emptyTransactionDateDraft,
  isTransactionDate,
  transactionDateState,
  transactionDateInput,
  type TransactionDateRules,
} from "./transaction-date"

const testDateRules: TransactionDateRules = {
  businessToday: "2026-10-02",
  period: { startsOn: "2026-06-01", endsOn: "2026-10-31", isOpen: true },
  earliestAllowedDate: "2026-06-10",
  canBackdate: true,
  historicalUnsupportedReason: null,
  reasonCharacterLimit: 20,
}

describe("date-only validation", () => {
  it("accepts real calendar dates and rejects invalid or non date-only values", () => {
    for (const date of ["2026-06-01", "2024-02-29", "2000-02-29", "0001-01-01"])
      expect(isTransactionDate(date), date).toBe(true)
    for (const date of [
      "2026-02-29",
      "2100-02-29",
      "2026-06-31",
      "2026-13-01",
      "2026-01-00",
      "0000-01-01",
      "2026-6-1",
      "2026-06-01T12:00:00Z",
    ])
      expect(isTransactionDate(date), date).toBe(false)
  })
  it("uses server business today while preserving an omitted draft date and reason", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2030-01-01T00:00:00Z"))
      const draft = { ...emptyTransactionDateDraft }
      expect(transactionDateState(draft, testDateRules)).toMatchObject({
        effectiveDate: "2026-10-02",
        historical: false,
        valid: true,
      })
      expect(draft).toEqual({ date: "", reason: "" })
    } finally {
      vi.useRealTimers()
    }
  })
  it("requires a bounded reason only for an allowed earlier date", () => {
    expect(
      transactionDateState({ date: "2026-06-10", reason: "  " }, testDateRules)
        .reasonError
    ).toMatch(/Explain/)
    expect(
      transactionDateState(
        { date: "2026-06-10", reason: "😀".repeat(20) },
        testDateRules
      ).valid
    ).toBe(true)
    expect(
      transactionDateState(
        { date: "2026-06-10", reason: "😀".repeat(21) },
        testDateRules
      ).reasonError
    ).toMatch(/20 characters/)
  })
  it("rejects future, out-of-period and too-early dates without substituting today and accepts the inclusive boundaries", () => {
    for (const [date, message] of [
      ["2026-10-03", "future"],
      ["2026-05-31", "within the accounting period"],
      ["2026-06-09", "earlier than 2026-06-10"],
    ]) {
      const result = transactionDateState(
        { date, reason: "Earlier receipt" },
        testDateRules
      )
      expect(result.dateError, date).toContain(message)
      expect(result.effectiveDate, date).toBe(date)
      expect(result.valid, date).toBe(false)
    }

    const rules = {
      ...testDateRules,
      businessToday: "2026-06-30",
      period: { startsOn: "2026-06-01", endsOn: "2026-06-30", isOpen: true },
      earliestAllowedDate: "2026-06-01",
    }
    expect(
      transactionDateState(
        { date: "2026-06-01", reason: "Earlier receipt" },
        rules
      ).valid
    ).toBe(true)
    expect(
      transactionDateState({ date: "2026-06-30", reason: "" }, rules).valid
    ).toBe(true)
  })
  it("keeps closed period, permission and unsupported workflow errors distinct", () => {
    const draft = { date: "2026-06-15", reason: "Earlier receipt" }
    expect(
      transactionDateState(draft, {
        ...testDateRules,
        period: { ...testDateRules.period!, isOpen: false },
      }).dateError
    ).toMatch(/closed/)
    expect(
      transactionDateState(draft, { ...testDateRules, canBackdate: false })
        .dateError
    ).toMatch(/permission/)
    expect(
      transactionDateState(draft, {
        ...testDateRules,
        historicalUnsupportedReason: "Card settlement supports today only.",
      }).dateError
    ).toBe("Card settlement supports today only.")
  })
  it("does not guess missing or malformed business rules", () => {
    expect(transactionDateState(emptyTransactionDateDraft, null).valid).toBe(
      false
    )
    expect(
      transactionDateState(emptyTransactionDateDraft, {
        ...testDateRules,
        businessToday: "bad",
      }).valid
    ).toBe(false)
    expect(
      transactionDateState(emptyTransactionDateDraft, {
        ...testDateRules,
        period: null,
      }).dateError
    ).toMatch(/Choose an open accounting period/)
  })
})

describe("frozen v1 date envelope", () => {
  it("omits legacy/default payload keys, preserves an explicit date and reason including whitespace and counts that whitespace toward the reason limit", () => {
    expect(transactionDateInput({ date: "", reason: "" })).toEqual({})
    expect(
      JSON.stringify({
        idempotency_key: "same",
        ...transactionDateInput(emptyTransactionDateDraft),
      })
    ).toBe('{"idempotency_key":"same"}')

    expect(
      transactionDateInput({ date: "2026-06-10", reason: "  Recorded late  " })
    ).toEqual({
      transaction_date: "2026-06-10",
      backdate_reason: "  Recorded late  ",
    })

    expect(
      transactionDateState(
        { date: "2026-06-10", reason: " ".repeat(20) + "x" },
        testDateRules
      ).reasonError
    ).toMatch(/20 characters/)
    expect(
      transactionDateState(
        { date: "2026-06-10", reason: " ".repeat(20) },
        testDateRules
      ).reasonError
    ).toMatch(/Explain/)
  })
})

describe("HIST-P2-001 retained reason", () => {
  it("requires explicit reason clearing after moving to today or the default date", () => {
    for (const date of ["2026-10-02", ""]) {
      const label = JSON.stringify(date)
      const draft = { date, reason: "  Retained earlier-date explanation  " }
      const state = transactionDateState(draft, testDateRules)
      expect(state.historical, label).toBe(false)
      expect(state.valid, label).toBe(false)
      expect(state.reasonError, label).toMatch(/Clear the reason/)
      expect(draft.reason, label).toBe("  Retained earlier-date explanation  ")
      expect(
        transactionDateState({ ...draft, reason: "" }, testDateRules).valid,
        label
      ).toBe(true)
    }
  })
})
