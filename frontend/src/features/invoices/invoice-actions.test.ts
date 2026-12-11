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
import { startReturnLink } from "./invoice-links"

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
      takePayment: vi.fn(),
      startReturn: vi.fn(),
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
  it("lists every invoice action, enabled for an owner, with walk-in reasons", () => {
    const ctx = context()
    const groups = invoiceActions(sale(), ctx)
    const actions = groups.flatMap((group) => group.actions)
    expect(actions.map((action) => action.label)).toEqual([
      "Take payment",
      "Start return",
      "Exchange items",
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

    const walkIn = sale({ party_id: null })
    walkIn.render_document!.party_id = null
    const walkInActions = byId(walkIn, context())
    expect(walkInActions["record-payment"].disabledReason).toBe(
      "No customer account on this invoice"
    )
    expect(walkInActions["view-customer"].disabledReason).toBe(
      "Walk-in sale has no customer profile"
    )
    expect(walkInActions["issue-allowance"].disabledReason).toBe(
      "No customer account on this invoice"
    )
  })

  it("wires handler actions to the page and links the rest", () => {
    const ctx = context()
    const actions = byId(sale(), ctx)
    for (const action of Object.values(actions)) action.onSelect?.()
    for (const handler of Object.values(ctx.handlers))
      expect(handler).toHaveBeenCalledOnce()
    expect(actions["start-return"].link).toBeUndefined()
    expect(actions["view-customer"].link?.props).toMatchObject({
      to: "/customers",
      search: { customer: "customer-1" },
    })
    // Without an in-place sheet, Start return opens it on the invoices page.
    const linked = byId(
      sale(),
      context({ handlers: { ...ctx.handlers, startReturn: undefined } })
    )
    expect(linked["start-return"].link?.props).toMatchObject(
      startReturnLink("sale-1")
    )
  })

  it("blocks payment, return, fulfillment, allowance and reversal on a reversed invoice", () => {
    expect(invoiceIsReversed({ status: "posted" })).toBe(false)
    expect(invoiceIsReversed({ status: "reversed" })).toBe(true)
    // A cancel keeps the invoice posted; the server flag or the row marks it.
    expect(invoiceIsReversed({ status: "posted", reversed: true })).toBe(true)
    expect(
      invoiceIsReversed({ status: "posted", reversed: false }, null, {
        status: "posted",
        reversed: true,
      })
    ).toBe(true)
    expect(
      invoiceIsReversed(null, null, { status: "posted", reversed: false })
    ).toBe(false)
    expect(
      invoiceIsReversed({ status: "posted" }, { sale_status: "reversed" })
    ).toBe(true)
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
    expect(actions["record-payment"].disabledReason).toBe(
      "Cancelled invoices take no payments"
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

  it("explains credit note limits by role, capability and list state, and follows per-person permissions for returns, payments and cancelling", () => {
    const cashier = byId(
      sale(),
      context({
        role: "cashier",
        capabilities: roleCapabilities("cashier", { delivery_request: false }),
      })
    )
    expect(cashier["issue-allowance"].disabledReason).toBe(
      "Only owner or accountant can give credit notes"
    )
    expect(cashier["email-invoice"].disabledReason).toBe(
      "You do not have permission to email documents"
    )
    expect(cashier["reverse-invoice"].disabledReason).toBe(
      "Only owner or accountant can cancel an invoice"
    )
    // Payment, return and replacement remain available to cashiers.
    expect(cashier["record-payment"].disabledReason).toBeUndefined()
    expect(cashier["start-return"].disabledReason).toBeUndefined()
    expect(cashier["start-replacement-sale"].disabledReason).toBeUndefined()
    expect(
      byId(
        sale(),
        context({
          role: "accountant",
          capabilities: roleCapabilities("accountant", {
            correction_issue: false,
          }),
        })
      )["issue-allowance"].disabledReason
    ).toBe("You do not have permission to give credit notes")
    expect(
      byId(sale(), context({ allowanceCredits: "pending" }))["issue-allowance"]
        .disabledReason
    ).toBe("Loading credit notes…")
    expect(
      byId(sale(), context({ allowanceCredits: "error" }))["issue-allowance"]
        .disabledReason
    ).toBe("Credit notes unavailable")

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
    expect(restricted["record-payment"].disabledReason).toBe(
      "You do not have permission to record customer payments"
    )
    expect(restricted["reverse-invoice"].disabledReason).toBe(
      "You do not have permission to cancel invoices"
    )
  })

  it("offers payment and a reminder only while a balance is open, and a share link while posted", () => {
    for (const state of ["unpaid", "partially_paid", "overdue"] as const) {
      const actions = byId(sale(), context({ paymentState: state }))
      expect(actions["send-reminder"].disabledReason).toBeUndefined()
      expect(actions["record-payment"].disabledReason).toBeUndefined()
    }
    const reasons = (paymentState: InvoiceActionContext["paymentState"]) =>
      byId(sale(), context({ paymentState }))["send-reminder"].disabledReason
    expect(reasons("paid")).toBe("Nothing is still owed on this invoice")
    expect(reasons("pending")).toBe("Checking the current balance…")
    expect(reasons(null)).toBe("Current balance unavailable — reload to check")
    expect(
      byId(sale(), context({ paymentState: "paid" }))["record-payment"]
        .disabledReason
    ).toBe("Nothing is still owed on this invoice")
    expect(
      byId(sale(), context({ reversed: true }))["send-reminder"].disabledReason
    ).toBe("Cancelled invoices take no reminders")
    const noDelivery = byId(
      sale(),
      context({
        role: "accountant",
        capabilities: roleCapabilities("accountant", {
          delivery_request: false,
        }),
      })
    )
    expect(noDelivery["send-reminder"].disabledReason).toBe(
      "You do not have permission to send reminders"
    )
    expect(noDelivery["share-link"].disabledReason).toBe(
      "You do not have permission to share invoice links"
    )
    // A paid invoice can still be shared.
    expect(
      byId(sale(), context({ paymentState: "paid" }))["share-link"]
        .disabledReason
    ).toBeUndefined()
    expect(
      byId(sale(), context({ reversed: true }))["share-link"].disabledReason
    ).toBe("Cancelled invoices cannot be shared")
    expect(
      byId(sale({ render_document: undefined }), context())["share-link"]
        .disabledReason
    ).toBe("This invoice could not be loaded. Reload, then share again.")
  })

  it("needs an issued snapshot and settled shop settings to email, and leaves out Email invoice and Send reminder while email delivery is off, keeping Share link", () => {
    expect(
      byId(sale({ render_document_sha256: undefined }), context())[
        "email-invoice"
      ].disabledReason
    ).toBe("This invoice could not be loaded. Reload, then email again.")
    expect(
      byId(sale(), context({ settingsSettled: false }))["email-invoice"]
        .disabledReason
    ).toBe("Loading shop settings…")
    expect(
      byId(sale(), context({ settingsSettled: true }))["email-invoice"]
        .disabledReason
    ).toBeUndefined()

    const off = byId(sale(), context({ deliveryOn: false }))
    expect(off["email-invoice"]).toBeUndefined()
    expect(off["send-reminder"]).toBeUndefined()
    expect(off["share-link"].disabledReason).toBeUndefined()
    const on = byId(sale(), context({ deliveryOn: true }))
    expect(on["email-invoice"].disabledReason).toBeUndefined()
    expect(on["send-reminder"].disabledReason).toBeUndefined()
    expect(on["share-link"].disabledReason).toBeUndefined()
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

  it("cannot duplicate a device-only invoice or while a copy is being created", () => {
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
  it("keeps the reversal guards as visible reasons", () => {
    const ready = context()
    expect(reverseInvoiceReason(sale(), ready)).toBeNull()
    expect(
      reverseInvoiceReason(sale({ sales_work_item_id: "work-1" }), ready)
    ).toBe("Made from a sales order — use a return")
    const withRecord = (status: string) =>
      context({
        fulfillment: {
          state: "ready",
          workspace: workspace({
            records: [{ status } as FulfillmentWorkspace["records"][0]],
          }),
        },
      })
    expect(reverseInvoiceReason(sale(), withRecord("pending"))).toBe(
      "Has delivery or pickup records"
    )
    expect(reverseInvoiceReason(sale(), withRecord("cancelled"))).toBeNull()
    expect(
      reverseInvoiceReason(
        sale(),
        context({ fulfillment: { state: "pending" } })
      )
    ).toBe("Checking after-sales records…")
    expect(reverseInvoiceReason(sale(), context({ role: "cashier" }))).toBe(
      "Only owner or accountant can cancel an invoice"
    )
    // Only a later payment or credit refuses, not payment taken with the sale.
    expect(
      reverseInvoiceReason(sale(), context({ appliedToBalance: false }))
    ).toBeNull()
    expect(
      reverseInvoiceReason(sale(), context({ appliedToBalance: true }))
    ).toBe("A later payment or credit is applied — use a return or refund")
  })
})
