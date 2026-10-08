import { linkOptions } from "@tanstack/react-router"

/** Opens the quote editor (`/quotes/new`), optionally for a chosen customer. */
export function newQuoteLink(customerId?: string) {
  return linkOptions({
    to: "/quotes/new",
    search: customerId ? { customer: customerId } : {},
  })
}
