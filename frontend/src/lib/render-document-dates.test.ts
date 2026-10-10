import { describe, expect, it, vi } from "vite-plus/test"
import { documentDateFacts } from "./render-document-dates"
import { formatQatarPostedOn } from "./posted-on"

const recorded = "2026-10-02T22:30:00Z"
const snapshot = {
  snapshot_version: 1,
  issued_at: recorded,
  transaction_date: "2026-06-01",
  transaction_date_source: "explicit" as const,
}
describe("immutable document transaction-date presentation v1", () => {
  it("uses the frozen date and actual issue instant separately across Qatar midnight", () => {
    const facts = documentDateFacts({
      render_document: snapshot,
      posted_at: "2030-01-01T00:00:00Z",
    })
    expect(facts.transactionDate).toBe("1 June 2026")
    expect(facts.transactionDateNote).toBe("Transaction date entered by staff.")
    expect(facts.recordedAt).toBe(formatQatarPostedOn(recorded))
    expect(facts.recordedAt).toContain("01:30")
    expect(facts.recordedAt).not.toContain("2030")
  })
  it("labels server_today as server admission rather than staff entry", () => {
    expect(
      documentDateFacts({
        render_document: {
          ...snapshot,
          transaction_date: "2026-10-03",
          transaction_date_source: "server_today",
        },
        posted_at: recorded,
      }).transactionDateNote
    ).toBe("Qatar business date chosen when posted.")
  })
  it.each([
    { snapshot_version: 1, issued_at: recorded },
    { ...snapshot, transaction_date: null, transaction_date_source: null },
    { ...snapshot, snapshot_version: 0 },
    { ...snapshot, transaction_date: "2026-02-29" },
    { ...snapshot, transaction_date_source: null },
  ])(
    "does not enrich absent/invalid/legacy frozen effective dates %j",
    (render_document) => {
      expect(
        documentDateFacts({ render_document, posted_at: recorded })
          .transactionDate
      ).toBe("Original transaction date unavailable")
    }
  )
  it("does not substitute a live posted timestamp for sealed null issue time", () => {
    expect(
      documentDateFacts({
        render_document: { ...snapshot, issued_at: null },
        posted_at: recorded,
      }).recordedAt
    ).toBe("Recorded time unavailable")
  })
  it("shows the known actual posted instant for snapshot-less data without claiming an effective date", () => {
    const facts = documentDateFacts({ posted_at: recorded })
    expect(facts.transactionDate).toBe("Original transaction date unavailable")
    expect(facts.recordedAt).toBe(formatQatarPostedOn(recorded))
  })
  it("does not manufacture an actual time from an issued calendar date", () => {
    expect(
      documentDateFacts({
        render_document: { ...snapshot, issued_at: "2026-06-01" },
        posted_at: recorded,
      }).recordedAt
    ).toBe("Recorded time unavailable")
  })
  it("does not mutate frozen bytes or use the browser clock", () => {
    const before = JSON.stringify(snapshot)
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2040-12-31T23:59:00Z"))
      expect(
        documentDateFacts({ render_document: snapshot, posted_at: null })
          .transactionDate
      ).toBe("1 June 2026")
      expect(JSON.stringify(snapshot)).toBe(before)
    } finally {
      vi.useRealTimers()
    }
  })
})
