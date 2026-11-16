import { describe, expect, it } from "vite-plus/test"

import type { SalesWorkItem } from "@/lib/types"
import {
  quoteMenuActions,
  revisionExpired,
  quotePath,
  quotePathNotice,
  quotePrimaryAction,
  type QuoteCapabilities,
  type RevisionRead,
} from "./quote-lifecycle"
import { quoteCapabilities } from "./use-quote-revision"

type Facts = Pick<SalesWorkItem, "kind" | "status" | "has_availability_changes">

const owner: QuoteCapabilities = {
  books: true,
  readRevision: true,
  issueRevision: true,
  send: true,
  exportPdf: true,
}
const cashier: QuoteCapabilities = {
  books: false,
  readRevision: true,
  issueRevision: false,
  send: false,
  exportPdf: false,
}
const pending: RevisionRead = { status: "loaded", state: "pending" }

function work(
  kind: Facts["kind"],
  status: Facts["status"],
  has_availability_changes = false
): Facts {
  return { kind, status, has_availability_changes }
}

function menuIds(...args: Parameters<typeof quoteMenuActions>) {
  return quoteMenuActions(...args).map((action) => action.id)
}

describe("quotePath", () => {
  it("issues a draft detailed only with the issue capability, reads an issued quotation from its revision and treats orders as legacy", () => {
    expect(
      quotePath(work("quotation", "draft"), { status: "skipped" }, owner)
    ).toBe("detailed")
    expect(
      quotePath(work("quotation", "draft"), { status: "skipped" }, cashier)
    ).toBe("legacy")

    const issued = work("quotation", "issued")
    expect(quotePath(issued, pending, owner)).toBe("detailed")
    expect(quotePath(issued, { status: "missing" }, owner)).toBe("legacy")
    expect(quotePath(issued, { status: "error" }, owner)).toBe("unknown")
    expect(quotePath(issued, { status: "pending" }, owner)).toBe("unknown")
    expect(quotePath(issued, { status: "skipped" }, cashier)).toBe("legacy")
    // Orders and held carts have no revision.
    expect(quotePath(work("sales_order", "accepted"), pending, owner)).toBe(
      "legacy"
    )
  })
})

describe("quotePrimaryAction", () => {
  it("issues a draft quotation unless the draft, availability or an unknown path blocks it", () => {
    const draft = work("quotation", "draft")
    const revision: RevisionRead = { status: "skipped" }
    expect(
      quotePrimaryAction({
        work: draft,
        path: "detailed",
        revision,
        caps: owner,
      })
    ).toEqual({
      id: "issue",
      label: "Send quote",
      disabledReason: undefined,
    })
    expect(
      quotePrimaryAction({
        work: draft,
        path: "detailed",
        revision,
        caps: owner,
        draftBlock: "incomplete",
      })?.disabledReason
    ).toBe("Complete every line first.")
    expect(
      quotePrimaryAction({
        work: draft,
        path: "legacy",
        revision,
        caps: cashier,
        draftBlock: "conflict",
      })?.disabledReason
    ).toBe("Review the change made elsewhere first.")
    expect(
      quotePrimaryAction({
        work: work("quotation", "draft", true),
        path: "legacy",
        revision,
        caps: cashier,
      })?.disabledReason
    ).toBe("Check current prices and stock first.")
    // No primary while the revision path is unknown.
    const unknownIssued = work("quotation", "issued")
    const unreadable: RevisionRead = { status: "error" }
    expect(
      quotePrimaryAction({
        work: unknownIssued,
        path: "unknown",
        revision: unreadable,
        caps: owner,
      })
    ).toBeNull()
    expect(quotePathNotice(unknownIssued, "unknown", unreadable)).toBe(
      "Quote could not be loaded — Reload"
    )
    expect(
      quotePathNotice(unknownIssued, "unknown", { status: "pending" })
    ).toBeNull()
  })

  it("accepts a draft sales order for books roles, converts accepted orders, invoices the remainder, stops when closed and leaves held carts alone", () => {
    const revision: RevisionRead = { status: "skipped" }
    expect(
      quotePrimaryAction({
        work: work("sales_order", "draft"),
        path: "legacy",
        revision,
        caps: owner,
      })?.id
    ).toBe("accept-order")
    expect(
      quotePrimaryAction({
        work: work("sales_order", "draft"),
        path: "legacy",
        revision,
        caps: cashier,
      })
    ).toBeNull()
    expect(
      quotePrimaryAction({
        work: work("held_cart", "draft"),
        path: "legacy",
        revision,
        caps: owner,
      })
    ).toBeNull()
    expect(
      quotePrimaryAction({
        work: work("sales_order", "accepted"),
        path: "legacy",
        revision,
        caps: cashier,
      })?.label
    ).toBe("Convert to invoice")
    expect(
      quotePrimaryAction({
        work: work("sales_order", "partially_fulfilled"),
        path: "legacy",
        revision,
        caps: cashier,
      })?.label
    ).toBe("Invoice remaining")
    for (const status of ["fulfilled", "cancelled"] as const)
      expect(
        quotePrimaryAction({
          work: work("sales_order", status),
          path: "legacy",
          revision,
          caps: owner,
        })
      ).toBeNull()
  })

  it("sends a pending detailed revision, or records acceptance without delivery", () => {
    const issued = work("quotation", "issued")
    expect(
      quotePrimaryAction({
        work: issued,
        path: "detailed",
        revision: pending,
        caps: owner,
      })?.id
    ).toBe("send")
    expect(
      quotePrimaryAction({
        work: issued,
        path: "detailed",
        revision: pending,
        caps: { ...owner, send: false },
      })?.id
    ).toBe("record-acceptance")
    expect(
      quotePrimaryAction({
        work: issued,
        path: "detailed",
        revision: { status: "loaded", state: "superseded" },
        caps: owner,
      })
    ).toBeNull()
  })

  it("hides Send approval link while email delivery is off, and treats a missing flag as on", () => {
    const user = {
      id: "u1",
      username: "owner",
      role: "owner" as const,
      capabilities: ["sales_document_read", "delivery_request"],
    }
    const on = quoteCapabilities(user, true)
    const missing = quoteCapabilities(
      { ...user, document_delivery_enabled: true },
      true
    )
    const off = quoteCapabilities(
      { ...user, document_delivery_enabled: false },
      true
    )
    expect(on.deliveryOff).toBe(false)
    expect(missing.deliveryOff).toBe(false)
    expect(off).toMatchObject({ send: true, deliveryOff: true })
    const facts = {
      work: work("quotation", "issued"),
      path: "detailed" as const,
      revision: pending,
    }
    expect(
      quotePrimaryAction({ ...facts, caps: { ...owner, ...on } })?.id
    ).toBe("send")
    expect(
      quotePrimaryAction({ ...facts, caps: { ...owner, ...off } })?.id
    ).toBe("record-acceptance")
  })

  it("revises a customer-declined revision for books roles only", () => {
    const issued = work("quotation", "issued")
    const declined: RevisionRead = { status: "loaded", state: "declined" }
    expect(
      quotePrimaryAction({
        work: issued,
        path: "detailed",
        revision: declined,
        caps: owner,
      })
    ).toEqual({ id: "revise", label: "Edit quote" })
    expect(
      quotePrimaryAction({
        work: issued,
        path: "detailed",
        revision: declined,
        caps: cashier,
      })
    ).toBeNull()
  })

  it("records legacy acceptance only for books roles and only when available", () => {
    const issued = work("quotation", "issued")
    const revision: RevisionRead = { status: "missing" }
    expect(
      quotePrimaryAction({
        work: issued,
        path: "legacy",
        revision,
        caps: owner,
      })
    ).toEqual({
      id: "record-acceptance",
      label: "Mark as accepted",
      disabledReason: undefined,
    })
    expect(
      quotePrimaryAction({
        work: work("quotation", "issued", true),
        path: "legacy",
        revision,
        caps: owner,
      })?.disabledReason
    ).toBe("Check current prices and stock first.")
    expect(
      quotePrimaryAction({
        work: issued,
        path: "legacy",
        revision,
        caps: cashier,
      })
    ).toBeNull()
  })
})

describe("quoteMenuActions", () => {
  it("lists acceptance, revision, PDF, reload and cancel for a pending revision, never repeats the primary action and drops Cancel when closed", () => {
    const issued = work("quotation", "issued")
    const primary = quotePrimaryAction({
      work: issued,
      path: "detailed",
      revision: pending,
      caps: owner,
    })
    expect(
      menuIds({
        work: issued,
        path: "detailed",
        revision: pending,
        caps: owner,
        primary,
      })
    ).toEqual([
      "share",
      "record-acceptance",
      "revise",
      "download-pdf",
      "reload",
      "cancel",
    ])

    const recordPrimary = quotePrimaryAction({
      work: work("quotation", "issued"),
      path: "detailed",
      revision: pending,
      caps: { ...owner, send: false },
    })
    expect(
      menuIds({
        work: work("quotation", "issued"),
        path: "detailed",
        revision: pending,
        caps: { ...owner, send: false },
        primary: recordPrimary,
      })
    ).not.toContain("record-acceptance")
    // Sharing a view link needs both send and issue.
    expect(
      menuIds({
        work: work("quotation", "issued"),
        path: "detailed",
        revision: pending,
        caps: { ...owner, send: false },
        primary: recordPrimary,
      })
    ).not.toContain("share")
    expect(
      menuIds({
        work: work("quotation", "issued"),
        path: "detailed",
        revision: pending,
        caps: { ...owner, deliveryOff: true },
        primary: recordPrimary,
      })
    ).toContain("share")
    // Past the valid-until date the server refuses a link: Share link stays
    // listed with the reason instead of opening a dialog that cannot share.
    const now = Date.parse("2026-11-16T12:00:00Z")
    const shareOn = (expiresAt: string) =>
      quoteMenuActions({
        work: work("quotation", "issued"),
        path: "detailed",
        revision: { status: "loaded", state: "pending", expiresAt },
        caps: owner,
        primary: null,
        now,
      }).find((action) => action.id === "share")
    expect(shareOn("2026-11-15T21:00:00Z")?.disabledReason).toMatch(/expired/)
    expect(shareOn("2026-11-30T21:00:00Z")?.disabledReason).toBeUndefined()
    expect(revisionExpired(pending, now)).toBe(false)
    expect(revisionExpired({ status: "missing" }, now)).toBe(false)
    expect(
      menuIds({
        work: work("quotation", "fulfilled"),
        path: "detailed",
        revision: { status: "loaded", state: "accepted" },
        caps: owner,
        primary: null,
      })
    ).toEqual(["download-pdf", "reload"])
  })

  it("offers Cancel on an accepted order but not once part of it is invoiced", () => {
    const skipped: RevisionRead = { status: "skipped" }
    for (const [status, cancellable] of [
      ["accepted", true],
      ["partially_fulfilled", false],
    ] as const) {
      const order = work("sales_order", status)
      const primary = quotePrimaryAction({
        work: order,
        path: "legacy",
        revision: skipped,
        caps: owner,
      })
      const ids = menuIds({
        work: order,
        path: "legacy",
        revision: skipped,
        caps: owner,
        primary,
      })
      if (cancellable) expect(ids).toContain("cancel")
      else expect(ids).not.toContain("cancel")
    }
  })

  it("keeps unavailable actions visible with their reason on both paths", () => {
    const issued = work("quotation", "issued")
    const actions = quoteMenuActions({
      work: issued,
      path: "detailed",
      revision: pending,
      caps: cashier,
      primary: null,
    })
    expect(
      actions.find((action) => action.id === "record-acceptance")
        ?.disabledReason
    ).toBe("Owners and accountants mark quotes as accepted.")
    expect(
      actions.find((action) => action.id === "download-pdf")?.disabledReason
    ).toBe("Your role cannot export documents.")
    expect(actions.at(-1)).toMatchObject({ id: "cancel", destructive: true })
    // A cashier sees the legacy acceptance too, as unavailable.
    expect(
      quoteMenuActions({
        work: work("quotation", "issued"),
        path: "legacy",
        revision: { status: "missing" },
        caps: cashier,
        primary: null,
      })[0]
    ).toEqual({
      id: "record-acceptance",
      label: "Mark as accepted",
      disabledReason: "Owners and accountants mark quotes as accepted.",
    })
  })

  it("offers no acceptance for a declined revision and keeps Revise visible", () => {
    const issued = work("quotation", "issued")
    const declined: RevisionRead = { status: "loaded", state: "declined" }
    const primary = quotePrimaryAction({
      work: issued,
      path: "detailed",
      revision: declined,
      caps: owner,
    })
    expect(
      menuIds({
        work: issued,
        path: "detailed",
        revision: declined,
        caps: owner,
        primary,
      })
    ).toEqual(["download-pdf", "reload", "cancel"])
    const cashierMenu = quoteMenuActions({
      work: issued,
      path: "detailed",
      revision: declined,
      caps: cashier,
      primary: null,
    })
    expect(cashierMenu.map((action) => action.id)).toEqual([
      "revise",
      "download-pdf",
      "reload",
      "cancel",
    ])
    expect(cashierMenu[0].disabledReason).toBe(
      "Owners and accountants edit sent quotes."
    )
  })
})
