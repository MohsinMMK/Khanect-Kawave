import { describe, expect, it } from "vite-plus/test"

import type { DocumentBalance } from "@/lib/document-balances"
import {
  deriveInvoicePaymentState,
  formatDueDate,
  invoiceDueText,
  invoiceReceivable,
  qatarToday,
} from "./invoice-terms"

function receivable(original: string, open: string): DocumentBalance {
  return {
    entry_id: `entry-${original}-${open}`,
    entry_kind: "receivable",
    original_amount: original,
    open_amount: open,
    allocated_amount: "0.00",
    allocations: [],
  }
}

describe("due date and terms", () => {
  it("formats recorded due dates without shifting the calendar day", () => {
    expect(formatDueDate("2026-10-14")).toBe("14 Oct 2026")
    expect(formatDueDate("2026-01-01")).toBe("1 Jan 2026")
    expect(formatDueDate("2026-13-01")).toBeNull()
    expect(formatDueDate("14/10/2026")).toBeNull()
    expect(formatDueDate(null)).toBeNull()
  })

  it("states both facts, one fact, or that no due date was recorded", () => {
    const provenance = "recorded"
    expect(
      invoiceDueText({
        due_on: "2026-10-14",
        payment_terms_days: 14,
        provenance,
      })
    ).toBe("Due 14 Oct 2026 · 14-day terms")
    expect(
      invoiceDueText({
        due_on: "2026-10-14",
        payment_terms_days: null,
        provenance,
      })
    ).toBe("Due 14 Oct 2026")
    expect(
      invoiceDueText({ due_on: null, payment_terms_days: 30, provenance })
    ).toBe("30-day terms · No due date recorded")
    expect(
      invoiceDueText({ due_on: null, payment_terms_days: null, provenance })
    ).toBe("No due date recorded")
    expect(invoiceDueText(undefined)).toBe("No due date recorded")
  })

  it("reads today's date in Asia/Qatar", () => {
    // 22:30 UTC is already the next day in Qatar (UTC+3).
    expect(qatarToday(new Date("2026-10-13T22:30:00Z"))).toBe("2026-10-14")
    expect(qatarToday(new Date("2026-10-13T20:59:00Z"))).toBe("2026-10-13")
  })
})

describe("current payment state", () => {
  const base = {
    reversed: false,
    total: "100.00",
    originalOnAccount: "100.00",
    dueOn: "2026-10-14",
    today: "2026-10-10",
  }

  it("sums only receivable entries", () => {
    expect(
      invoiceReceivable({
        balances: [
          receivable("60.00", "60.00"),
          receivable("40.00", "10.00"),
          { ...receivable("5.00", "5.00"), entry_kind: "payable" },
        ],
      })
    ).toEqual({ original: "100.00", outstanding: "70.00" })
    expect(invoiceReceivable({ balances: [] })).toBeNull()
  })

  it("derives paid, partly paid, unpaid and overdue from live balances", () => {
    expect(
      deriveInvoicePaymentState({
        ...base,
        balances: { balances: [receivable("100.00", "0.00")] },
      })
    ).toBe("paid")
    expect(
      deriveInvoicePaymentState({
        ...base,
        balances: { balances: [receivable("100.00", "100.00")] },
      })
    ).toBe("unpaid")
    expect(
      deriveInvoicePaymentState({
        ...base,
        balances: { balances: [receivable("100.00", "40.00")] },
      })
    ).toBe("partially_paid")
    // Tender at posting already paid part of the total.
    expect(
      deriveInvoicePaymentState({
        ...base,
        originalOnAccount: "60.00",
        balances: { balances: [receivable("60.00", "60.00")] },
      })
    ).toBe("partially_paid")
    expect(
      deriveInvoicePaymentState({
        ...base,
        today: "2026-10-15",
        balances: { balances: [receivable("100.00", "40.00")] },
      })
    ).toBe("overdue")
    // Due today is not overdue yet.
    expect(
      deriveInvoicePaymentState({
        ...base,
        today: "2026-10-14",
        balances: { balances: [receivable("100.00", "100.00")] },
      })
    ).toBe("unpaid")
  })

  it("treats a fully tendered invoice without a receivable as paid", () => {
    expect(
      deriveInvoicePaymentState({
        ...base,
        originalOnAccount: "0.00",
        balances: { balances: [] },
      })
    ).toBe("paid")
  })

  it("returns no state when the facts are not clearly available", () => {
    expect(
      deriveInvoicePaymentState({ ...base, balances: undefined })
    ).toBeNull()
    expect(
      deriveInvoicePaymentState({ ...base, balances: { balances: [] } })
    ).toBeNull()
    expect(
      deriveInvoicePaymentState({
        ...base,
        balances: { balances: [receivable("100.00", "-5.00")] },
      })
    ).toBeNull()
  })

  it("is not applicable once reversed", () => {
    expect(
      deriveInvoicePaymentState({
        ...base,
        reversed: true,
        balances: { balances: [receivable("100.00", "0.00")] },
      })
    ).toBe("not_applicable")
  })

  it("never calls an undated open invoice overdue", () => {
    expect(
      deriveInvoicePaymentState({
        ...base,
        dueOn: null,
        today: "2030-01-01",
        balances: { balances: [receivable("100.00", "100.00")] },
      })
    ).toBe("unpaid")
  })
})
