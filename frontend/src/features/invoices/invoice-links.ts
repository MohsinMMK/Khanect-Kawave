import { linkOptions } from "@tanstack/react-router"

/**
 * Route targets used by the invoice detail page. Each destination lives in
 * one helper so a route move (for example the planned Invoices register)
 * changes a single line.
 */

/** Opens the guided return for this invoice in the Invoices register. */
export function startReturnLink(documentId: string) {
  return linkOptions({ to: "/invoices", search: { returnFor: documentId } })
}

/** Opens the customer payment task in Money with the customer preselected. */
export function recordPaymentLink(partyId: string) {
  return linkOptions({
    to: "/money",
    search: { task: "customer-payment", party: partyId },
  })
}

/** Opens the customer profile. */
export function viewCustomerLink(partyId: string) {
  return linkOptions({ to: "/parties/$partyId", params: { partyId } })
}

/** Path of the invoice editor for a new invoice. */
export const NEW_INVOICE_PATH = "/invoices/new"

/**
 * Opens the invoice editor for a new invoice (the register's primary
 * action). The editor route is registered by the invoice editor phase (F5);
 * until then the path is cast here, and once it exists this becomes
 * `linkOptions({ to: "/invoices/new" })` with no caller changes.
 */
export function newInvoiceLink() {
  return { to: NEW_INVOICE_PATH } as unknown as ReturnType<
    typeof linkOptions<{ to: "/invoices" }>
  >
}
