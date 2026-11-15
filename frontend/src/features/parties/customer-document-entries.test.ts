import { describe, expect, it } from "vite-plus/test"

import type { DocumentSummary, SalesWorkSummary } from "@/lib/types"

import { invoiceEntry, quoteEntry } from "./customer-document-entries"

// The default shop is in Asia/Qatar (UTC+3): 22:30 UTC is 01:30 next day.
const LATE_UTC = "2026-11-13T22:30:00Z"

describe("customer document entries", () => {
  it("dates a quote by its shop day, not its UTC day", () => {
    const quote = { id: "q-1", created_at: LATE_UTC } as SalesWorkSummary
    expect(quoteEntry(quote).day).toBe("2026-11-14")
  })

  it("dates an invoice by its transaction date, else its shop posting day", () => {
    const dated = {
      id: "i-1",
      posted_at: LATE_UTC,
      transaction_date: "2026-11-10",
    } as DocumentSummary
    expect(invoiceEntry(dated).day).toBe("2026-11-10")
    const legacy = {
      id: "i-2",
      posted_at: LATE_UTC,
      transaction_date: null,
    } as unknown as DocumentSummary
    expect(invoiceEntry(legacy).day).toBe("2026-11-14")
  })
})
