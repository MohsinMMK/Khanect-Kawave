import { describe, expect, it } from "vite-plus/test"

import type { RenderDocument } from "@/lib/render-document"
import type { DocumentView, SettlementView } from "@/lib/types"
import {
  correctionAccess,
  PAID_CUSTOMER_LOCKED,
} from "./invoice-correction-model"

const render: RenderDocument = {
  contract_version: 1,
  document_id: "sale-1",
  document_type: "sale",
  document_number: "SI-1",
  snapshot_version: 1,
  identity_provenance: "recorded_at_issue",
  issuer: { name: "Shop", address: null, phone: null, email: null },
  party_id: "cust-1",
  customer: { name: "Maya Stores", address: null, phone: null, email: null },
  currency: "QAR",
  issued_at: "2026-10-08T09:00:00Z",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [],
  amounts: {
    subtotal: "150.00",
    discount: "0.00",
    tax: "0.00",
    total: "150.00",
  },
  original_on_account: "150.00",
  terms: {
    payment_terms_days: 30,
    due_on: "2026-11-07",
    provenance: "captured_at_posting",
  },
  presentation: null,
  transaction_date: "2026-10-08",
  references: { originating_document_id: null, linked_document_id: null },
}

function sale(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    period_id: "p1",
    party_id: "cust-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-10-08T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [],
    journal_lines: [],
    settlements: [],
    original_on_account: "150.00",
    render_document: render,
    render_document_sha256: "a".repeat(64),
    ...overrides,
  }
}

function settlement(method: string, amount: string): SettlementView {
  return {
    id: `settle-${method}`,
    method,
    amount,
    terminal_reference: method === "card_terminal" ? "T-1" : null,
    cash_session_id: method === "cash" ? "till-1" : null,
  }
}

const owner = { role: "owner" as const }

describe("correctionAccess", () => {
  it("offers every field on an untouched invoice owed in full", () => {
    expect(
      correctionAccess({
        user: owner,
        document: sale(),
        outstanding: "150.00",
        reversed: false,
      })
    ).toEqual({
      any: true,
      customer: true,
      customerLocked: null,
      date: true,
      due: true,
    })
  })

  it("offers nothing to anyone but the owner", () => {
    expect(
      correctionAccess({
        user: { role: "accountant" },
        document: sale(),
        outstanding: "150.00",
        reversed: false,
      }).any
    ).toBe(false)
  })

  it("offers nothing once a later payment reduces the amount owed", () => {
    expect(
      correctionAccess({
        user: owner,
        document: sale(),
        outstanding: "50.00",
        reversed: false,
      }).any
    ).toBe(false)
  })

  it("keeps the customer of a sale paid in full when sold", () => {
    const access = correctionAccess({
      user: owner,
      document: sale({
        settlements: [settlement("card_terminal", "150.00")],
        original_on_account: "0.00",
      }),
      outstanding: "0.00",
      reversed: false,
    })
    expect(access.any).toBe(true)
    expect(access.customer).toBe(false)
    expect(access.customerLocked).toBe(PAID_CUSTOMER_LOCKED)
    expect(access.date).toBe(true)
  })

  it("keeps the customer of a sale partly paid when sold", () => {
    const access = correctionAccess({
      user: owner,
      document: sale({
        settlements: [settlement("cash", "50.00")],
        original_on_account: "100.00",
      }),
      outstanding: "100.00",
      reversed: false,
    })
    expect(access.any).toBe(true)
    expect(access.customer).toBe(false)
    expect(access.customerLocked).toBe(PAID_CUSTOMER_LOCKED)
    expect(access.due).toBe(true)
  })

  it("gives no reason when the sale has no customer to keep", () => {
    const access = correctionAccess({
      user: owner,
      document: sale({
        party_id: null,
        render_document: { ...render, party_id: null },
        settlements: [settlement("bank_transfer", "150.00")],
        original_on_account: "0.00",
      }),
      outstanding: "0.00",
      reversed: false,
    })
    expect(access.customer).toBe(false)
    expect(access.customerLocked).toBeNull()
  })
})
