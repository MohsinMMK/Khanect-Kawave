import { Link } from "@tanstack/react-router"
import type { ReactElement } from "react"

import {
  recordPaymentLink,
  startReturnLink,
  viewCustomerLink,
} from "./invoice-links"

/** Link elements for DocumentActionsMenu items; destinations come from invoice-links. */
export function startReturnLinkElement(documentId: string): ReactElement {
  return <Link {...startReturnLink(documentId)} />
}

export function recordPaymentLinkElement(partyId: string): ReactElement {
  return <Link {...recordPaymentLink(partyId)} />
}

export function viewCustomerLinkElement(partyId: string): ReactElement {
  return <Link {...viewCustomerLink(partyId)} />
}
