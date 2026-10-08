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
