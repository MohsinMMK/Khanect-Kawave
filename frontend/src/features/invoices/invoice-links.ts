import { linkOptions } from "@tanstack/react-router"

/**
 * Invoice route targets shared by the Invoices register, the record sheet and
 * page, the editor and drafts, and links from other workspaces. Each
 * destination lives in one helper so a route move changes a single line.
 */

/** Opens the guided return for this invoice in the Invoices register. */
export function startReturnLink(documentId: string) {
  return linkOptions({ to: "/invoices", search: { returnFor: documentId } })
}

/** The same return, going on to Sell for the new items. */
export function startExchangeLink(documentId: string) {
  return linkOptions({
    to: "/invoices",
    search: { returnFor: documentId, exchange: true },
  })
}

/** Opens a saved invoice in the Invoices register's side panel. */
export function invoiceRecordLink(documentId: string) {
  return linkOptions({ to: "/invoices", search: { invoice: documentId } })
}

/** Opens the customer profile. */
export function viewCustomerLink(partyId: string) {
  return linkOptions({ to: "/customers", search: { customer: partyId } })
}

/**
 * Opens the full-page invoice editor (the register's primary action),
 * optionally for a chosen customer.
 */
export function newInvoiceLink(customerId?: string) {
  return linkOptions({
    to: "/invoices/new",
    search: customerId ? { customer: customerId } : {},
  })
}

/**
 * Opens the invoice editor with this catalog item as the first line, ready
 * for the customer (New invoice on an item or product).
 */
export function newInvoiceForItemLink(itemCode: string) {
  return linkOptions({ to: "/invoices/new", search: { item: itemCode } })
}

/** Opens a saved invoice draft in the editor. */
export function invoiceDraftLink(draftId: string) {
  return linkOptions({
    to: "/invoices/drafts/$draftId",
    params: { draftId },
  })
}

/** The Drafts view of the invoice register. */
export function invoiceDraftsLink() {
  return linkOptions({ to: "/invoices", search: { view: "drafts" } })
}
