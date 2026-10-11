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
  it.each(["2026-06-01", "2024-02-29", "2000-02-29", "0001-01-01"])(
    "accepts calendar date %s",
    (date) => expect(isTransactionDate(date)).toBe(true)
  )
  it.each([
    "2026-02-29",
    "2100-02-29",
    "2026-06-31",
    "2026-13-01",
    "2026-01-00",
    "0000-01-01",
    "2026-6-1",
    "2026-06-01T12:00:00Z",
  ])("rejects %s", (date) => expect(isTransactionDate(date)).toBe(false))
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
  it.each([
    ["2026-10-03", "future"],
    ["2026-05-31", "within the accounting period"],
    ["2026-06-09", "earlier than 2026-06-10"],
  ])("rejects %s without substituting today", (date, message) => {
    const result = transactionDateState(
      { date, reason: "Earlier receipt" },
      testDateRules
    )
    expect(result.dateError).toContain(message)
    expect(result.effectiveDate).toBe(date)
    expect(result.valid).toBe(false)
  })
  it("accepts inclusive period boundaries and the server chronology boundary", () => {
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
  it("leaves legacy/default payload keys omitted before and after server midnight", () => {
    expect(transactionDateInput({ date: "", reason: "" })).toEqual({})
    expect(
      JSON.stringify({
        idempotency_key: "same",
        ...transactionDateInput(emptyTransactionDateDraft),
      })
    ).toBe('{"idempotency_key":"same"}')
  })
  it("preserves explicit date and reason including whitespace for canonical request hashing", () => {
    expect(
      transactionDateInput({ date: "2026-06-10", reason: "  Recorded late  " })
    ).toEqual({
      transaction_date: "2026-06-10",
      backdate_reason: "  Recorded late  ",
    })
  })
  it("counts whitespace as Unicode scalar values while requiring some non-whitespace content", () => {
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
  it.each(["2026-10-02", ""])(
    "requires explicit reason clearing after moving to today/default %j",
    (date) => {
      const draft = { date, reason: "  Retained earlier-date explanation  " }
      const state = transactionDateState(draft, testDateRules)
      expect(state.historical).toBe(false)
      expect(state.valid).toBe(false)
      expect(state.reasonError).toMatch(/Clear the reason/)
      expect(draft.reason).toBe("  Retained earlier-date explanation  ")
      expect(
        transactionDateState({ ...draft, reason: "" }, testDateRules).valid
      ).toBe(true)
    }
  )
})
