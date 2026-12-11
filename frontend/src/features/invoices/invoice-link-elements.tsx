import { Link } from "@tanstack/react-router"
import type { ReactElement } from "react"

import {
  startExchangeLink,
  startReturnLink,
  viewCustomerLink,
} from "./invoice-links"

/** Link elements for DocumentActionsMenu items; destinations come from invoice-links. */
export function startReturnLinkElement(documentId: string): ReactElement {
  return <Link {...startReturnLink(documentId)} />
}

export function startExchangeLinkElement(documentId: string): ReactElement {
  return <Link {...startExchangeLink(documentId)} />
}

export function viewCustomerLinkElement(partyId: string): ReactElement {
  return <Link {...viewCustomerLink(partyId)} />
}
