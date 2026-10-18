import { describe, expect, it, vi } from "vite-plus/test"

import type { DocumentAction } from "@/lib/document-actions"
import type { RenderDocument } from "@/lib/render-document"
import type { DocumentView, FulfillmentWorkspace } from "@/lib/types"
import { roleCapabilities } from "@/test/permission-fixtures"
import {
  invoiceActions,
  invoiceIsReversed,
  reverseInvoiceReason,
  type InvoiceActionContext,
} from "./invoice-actions"
import { recordPaymentLink, startReturnLink } from "./invoice-links"

function snapshot(): RenderDocument {
  return {
    contract_version: 1,
    document_id: "sale-1",
    document_type: "sale",
    document_number: "SI-1",
    snapshot_version: 1,
    identity_provenance: "recorded_at_issue",
    issuer: { name: "Shop", address: null, phone: null, email: null },
    party_id: "customer-1",
    customer: { name: "Customer", address: null, phone: null, email: null },
    currency: "QAR",
    issued_at: "2026-10-01T09:00:00Z",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [
      {
        line_no: 1,
        line_kind: "accessory",
        quantity: "1.0000",
        unit_price: "10.00",
        gross_amount: "10.00",
        net_amount: "10.00",
        identity: {
          recorded_at_posting: true,
          brand: null,
          product_name: "Cable",
          variant_name: null,
          sku: "C-1",
          service_name: null,
          base_unit_name: null,
          base_unit_symbol: null,
          pack_name: null,
          pack_symbol: null,
          transaction_quantity: null,
          transaction_unit_price: null,
          imeis: [],
          serial: null,
        },
      },
    ],
    amounts: {
      subtotal: "10.00",
      discount: "0.00",
      tax: "0.00",
      total: "10.00",
    },
    original_on_account: "10.00",
    terms: { payment_terms_days: 14, due_on: "2026-10-15", provenance: "x" },
    references: { originating_document_id: null, linked_document_id: null },
  }
}

function sale(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    period_id: "p1",
    party_id: "customer-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-10-01T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [
      {
        line_no: 1,
        line_kind: "accessory",
        variant_id: "v1",
        device_id: null,
        service_id: null,
        quantity: "1.0000",
        unit_price: "10.00",
        unit_cost: null,
        line_amount: "10.00",
        memo: "",
        identity: {
          recorded_at_posting: true,
          product_name: "Cable",
          variant_name: null,
          sku: "C-1",
          imeis: [],
          serial: null,
          serial_manufacturer_scope: null,
          service_name: null,
        },
      },
    ],
    journal_lines: [],
    settlements: [],
    original_on_account: "10.00",
    render_document: snapshot(),
    render_document_sha256: "a".repeat(64),
    ...overrides,
  }
}

function workspace(
  overrides: Partial<FulfillmentWorkspace> = {}
): FulfillmentWorkspace {
  return {
    sale_document_id: "sale-1",
    sale_status: "posted",
    delivery_enabled: false,
    immediate_services_enabled: false,
    records: [],
    eligible_lines: [
      {
        document_line_id: "line-1",
        line_no: 1,
        line_kind: "accessory",
        sold_quantity: "1.0000",
        returned_quantity: "0.0000",
        assigned_quantity: "0.0000",
        remaining_quantity: "1.0000",
        device_id: null,
        variant_id: "v1",
        service_id: null,
        identity: {
          recorded_at_posting: true,
          product_name: "Cable",
          variant_name: null,
          sku: "C-1",
          base_unit_name: null,
          base_unit_symbol: null,
          imeis: [],
          serial: null,
          serial_manufacturer_scope: null,
          service_name: null,
        },
      },
    ],
    ...overrides,
  } as FulfillmentWorkspace
}

function context(
  overrides: Partial<InvoiceActionContext> = {}
): InvoiceActionContext {
  return {
    role: "owner",
    capabilities: ["delivery_request", "document_export", "correction_issue"],
    reversed: false,
    fulfillment: { state: "ready", workspace: workspace() },
    allowanceCredits: "ready",
    paymentState: "unpaid",
    handlers: {
      startReplacementSale: vi.fn(),
      addFulfillmentRecord: vi.fn(),
      issueAllowanceCredit: vi.fn(),
      emailInvoice: vi.fn(),
      sendReminder: vi.fn(),
      shareLink: vi.fn(),
      duplicateInvoice: vi.fn(),
      copyDocumentId: vi.fn(),
      reverseInvoice: vi.fn(),
    },
    ...overrides,
  }
}

function byId(
  document: DocumentView,
  ctx: InvoiceActionContext
): Record<string, DocumentAction> {
  return Object.fromEntries(
    invoiceActions(document, ctx)
      .flatMap((group) => group.actions)
      .map((action) => [action.id, action])
  )
}

describe("invoiceActions", () => {
  it("lists every invoice action, enabled for an owner on a posted customer invoice", () => {
    const ctx = context()
    const groups = invoiceActions(sale(), ctx)
    const actions = groups.flatMap((group) => group.actions)
    expect(actions.map((action) => action.label)).toEqual([
      "Take payment",
      "Start return",
      "Start replacement sale",
      "Record delivery or pickup",
      "Give a credit note",
      "Email invoice",
      "Send reminder",
      "Share link",
      "Duplicate as new invoice",
      "View customer",
      "Copy support reference",
      "Cancel invoice",
    ])
    expect(actions.every((action) => !action.disabledReason)).toBe(true)
    // Destructive reversal is its own final group.
    expect(groups.at(-1)?.actions).toEqual([
      expect.objectContaining({
        id: "reverse-invoice",
        variant: "destructive",
      }),
    ])
  })

  it("routes link actions through the invoice link helpers", () => {
    const actions = byId(sale(), context())
    expect(actions["start-return"].link?.props).toMatchObject(
      startReturnLink("sale-1")
    )
    expect(actions["record-payment"].link?.props).toMatchObject(
      recordPaymentLink("customer-1")
    )
    expect(actions["view-customer"].link?.props).toMatchObject({
      to: "/parties/$partyId",
      params: { partyId: "customer-1" },
    })
  })

  it("wires handler actions to the page callbacks", () => {
    const ctx = context()
    const actions = byId(sale(), ctx)
    actions["start-replacement-sale"].onSelect?.()
    actions["add-fulfillment"].onSelect?.()
    actions["issue-allowance"].onSelect?.()
    actions["email-invoice"].onSelect?.()
    actions["send-reminder"].onSelect?.()
    actions["share-link"].onSelect?.()
    actions["duplicate-invoice"].onSelect?.()
    actions["copy-document-id"].onSelect?.()
    actions["reverse-invoice"].onSelect?.()
    for (const handler of Object.values(ctx.handlers))
      expect(handler).toHaveBeenCalledOnce()
  })

  it("keeps walk-in customer actions visible with their reason", () => {
    const doc = sale({ party_id: null })
    doc.render_document!.party_id = null
    const actions = byId(doc, context())
    expect(actions["record-payment"]).toMatchObject({
      disabledReason: "No customer account on this invoice",
      link: undefined,
    })
    expect(actions["view-customer"].disabledReason).toBe(
      "Walk-in sale has no customer profile"
    )
    expect(actions["issue-allowance"].disabledReason).toBe(
      "No customer account on this invoice"
    )
  })

  it("blocks return, fulfillment, allowance and reversal on a reversed invoice", () => {
    const actions = byId(
      sale(),
      context({
        reversed: true,
        fulfillment: {
          state: "ready",
          workspace: workspace({ sale_status: "reversed" }),
        },
      })
    )
    expect(actions["start-return"]).toMatchObject({
      disabledReason: "Cancelled invoices cannot be returned",
      link: undefined,
    })
    expect(actions["add-fulfillment"].disabledReason).toBe(
      "Cancelled sales take no new delivery or pickup records"
    )
    expect(actions["issue-allowance"].disabledReason).toBe(
      "Cancelled invoices cannot take credit notes"
    )
    expect(actions["reverse-invoice"].disabledReason).toBe(
      "This invoice is already cancelled"
    )
  })

  it("explains cashier limits for allowance, email and reversal", () => {
    const actions = byId(
      sale(),
      context({
        role: "cashier",
        capabilities: roleCapabilities("cashier", { delivery_request: false }),
      })
    )
    expect(actions["issue-allowance"].disabledReason).toBe(
      "Only owner or accountant can give credit notes"
    )
    expect(actions["email-invoice"].disabledReason).toBe(
      "You do not have permission to email documents"
    )
    expect(actions["reverse-invoice"].disabledReason).toBe(
      "Only owner or accountant can cancel an invoice"
    )
    // Payment, return and replacement remain available to cashiers.
    expect(actions["record-payment"].disabledReason).toBeUndefined()
    expect(actions["start-return"].disabledReason).toBeUndefined()
    expect(actions["start-replacement-sale"].disabledReason).toBeUndefined()
  })

  it("explains a books role without correction capability", () => {
    const actions = byId(
      sale(),
      context({
        role: "accountant",
        capabilities: roleCapabilities("accountant", {
          correction_issue: false,
        }),
      })
    )
    expect(actions["issue-allowance"].disabledReason).toBe(
      "You do not have permission to give credit notes"
    )
  })

  it("follows per-person permissions for returns, payments and cancelling", () => {
    const restricted = byId(
      sale(),
      context({
        role: "accountant",
        capabilities: roleCapabilities("accountant", {
          sale_return: false,
          customer_payment_record: false,
          document_reverse: false,
        }),
      })
    )
    expect(restricted["start-return"]).toMatchObject({
      link: undefined,
      disabledReason: "You do not have permission to take returns",
    })
    expect(restricted["record-payment"]).toMatchObject({
      link: undefined,
      disabledReason: "You do not have permission to record customer payments",
    })
    expect(restricted["reverse-invoice"].disabledReason).toBe(
      "You do not have permission to cancel invoices"
    )
    // A cashier with the role defaults keeps returns and payments.
    const cashier = byId(
      sale(),
      context({ role: "cashier", capabilities: roleCapabilities("cashier") })
    )
    expect(cashier["start-return"].disabledReason).toBeUndefined()
    expect(cashier["record-payment"].disabledReason).toBeUndefined()
  })

  it("waits for the allowance credit list before a new proposal", () => {
    expect(
      byId(sale(), context({ allowanceCredits: "pending" }))["issue-allowance"]
        .disabledReason
    ).toBe("Loading credit notes…")
    expect(
      byId(sale(), context({ allowanceCredits: "error" }))["issue-allowance"]
        .disabledReason
    ).toBe("Credit notes unavailable")
  })

  it("offers a reminder only while the invoice has an open balance", () => {
    for (const state of ["unpaid", "partially_paid", "overdue"] as const)
      expect(
        byId(sale(), context({ paymentState: state }))["send-reminder"]
          .disabledReason
      ).toBeUndefined()
    const reasons = (paymentState: InvoiceActionContext["paymentState"]) =>
      byId(sale(), context({ paymentState }))["send-reminder"].disabledReason
    expect(reasons("paid")).toBe("Nothing is still owed on this invoice")
    expect(reasons("pending")).toBe("Checking the current balance…")
    expect(reasons(null)).toBe("Current balance unavailable — reload to check")
    expect(
      byId(sale(), context({ reversed: true }))["send-reminder"].disabledReason
    ).toBe("Cancelled invoices take no reminders")
    expect(
      byId(
        sale(),
        context({
          role: "accountant",
          capabilities: roleCapabilities("accountant", {
            delivery_request: false,
          }),
        })
      )["send-reminder"].disabledReason
    ).toBe("You do not have permission to send reminders")
  })

  it("offers a share link for posted, unreversed invoices to roles that can send", () => {
    expect(byId(sale(), context())["share-link"].disabledReason).toBeUndefined()
    // A paid invoice can still be shared.
    expect(
      byId(sale(), context({ paymentState: "paid" }))["share-link"]
        .disabledReason
    ).toBeUndefined()
    expect(
      byId(sale(), context({ reversed: true }))["share-link"].disabledReason
    ).toBe("Cancelled invoices cannot be shared")
    expect(
      byId(
        sale(),
        context({
          role: "cashier",
          capabilities: roleCapabilities("cashier", {
            delivery_request: false,
          }),
        })
      )["share-link"].disabledReason
    ).toBe("You do not have permission to share invoice links")
    expect(
      byId(sale({ render_document: undefined }), context())["share-link"]
        .disabledReason
    ).toBe("This invoice could not be loaded. Reload, then share again.")
  })

  it("needs an issued snapshot to email", () => {
    expect(
      byId(sale({ render_document_sha256: undefined }), context())[
        "email-invoice"
      ].disabledReason
    ).toBe("This invoice could not be loaded. Reload, then email again.")
  })

  it("holds email until shop settings answer", () => {
    expect(
      byId(sale(), context({ settingsSettled: false }))["email-invoice"]
        .disabledReason
    ).toBe("Loading shop settings…")
    expect(
      byId(sale(), context({ settingsSettled: true }))["email-invoice"]
        .disabledReason
    ).toBeUndefined()
  })

  it("explains why fulfillment cannot be added", () => {
    expect(
      byId(sale(), context({ fulfillment: { state: "pending" } }))[
        "add-fulfillment"
      ].disabledReason
    ).toBe("Loading delivery and return records…")
    expect(
      byId(sale(), context({ fulfillment: { state: "error" } }))[
        "add-fulfillment"
      ].disabledReason
    ).toBe("Delivery and return records unavailable")
    const servicesOnly = workspace()
    servicesOnly.eligible_lines = servicesOnly.eligible_lines.map((line) => ({
      ...line,
      line_kind: "service",
    }))
    expect(
      byId(
        sale(),
        context({ fulfillment: { state: "ready", workspace: servicesOnly } })
      )["add-fulfillment"].disabledReason
    ).toBe("No items or services need a delivery or pickup record")
  })
})

describe("Duplicate as new invoice", () => {
  it("is unavailable when every line is a device, and while a copy is being created", () => {
    const deviceOnly = sale({
      lines: [
        {
          ...sale().lines[0],
          line_kind: "device",
          device_id: "device-1",
          variant_id: "phone",
        },
      ],
    })
    expect(
      byId(deviceOnly, context())["duplicate-invoice"].disabledReason
    ).toBe("Only device lines — a device is sold once")
    expect(
      byId(sale(), context({ duplicating: true }))["duplicate-invoice"]
        .disabledReason
    ).toBe("Creating the new draft…")
  })
})

describe("reverseInvoiceReason", () => {
  it("keeps the existing reversal guards as visible reasons", () => {
    const ready = context()
    expect(reverseInvoiceReason(sale(), ready)).toBeNull()
    expect(
      reverseInvoiceReason(sale({ sales_work_item_id: "work-1" }), ready)
    ).toBe("Made from a sales order — use a return")
    expect(
      reverseInvoiceReason(
        sale(),
        context({
          fulfillment: {
            state: "ready",
            workspace: workspace({
              records: [
                { status: "pending" } as FulfillmentWorkspace["records"][0],
              ],
            }),
          },
        })
      )
    ).toBe("Has delivery or pickup records")
    expect(
      reverseInvoiceReason(
        sale(),
        context({
          fulfillment: {
            state: "ready",
            workspace: workspace({
              records: [
                { status: "cancelled" } as FulfillmentWorkspace["records"][0],
              ],
            }),
          },
        })
      )
    ).toBeNull()
    expect(
      reverseInvoiceReason(
        sale(),
        context({ fulfillment: { state: "pending" } })
      )
    ).toBe("Checking after-sales records…")
    expect(reverseInvoiceReason(sale(), context({ role: "cashier" }))).toBe(
      "Only owner or accountant can cancel an invoice"
    )
  })

  it("refuses only a later payment or credit, not payment taken with the sale", () => {
    expect(
      reverseInvoiceReason(sale(), context({ appliedToBalance: false }))
    ).toBeNull()
    expect(
      reverseInvoiceReason(sale(), context({ appliedToBalance: true }))
    ).toBe("A later payment or credit is applied — use a return or refund")
  })
})

describe("invoiceIsReversed", () => {
  it("reads the persisted status or a posted reversal", () => {
    expect(invoiceIsReversed({ status: "posted" })).toBe(false)
    expect(invoiceIsReversed({ status: "reversed" })).toBe(true)
    expect(
      invoiceIsReversed({ status: "posted" }, { sale_status: "reversed" })
    ).toBe(true)
  })
})
