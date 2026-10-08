const PUBLIC_ENTRY_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/signup",
  "/setup",
  "/invite",
  "/reset",
  "/forgot-password",
])

/**
 * The customer quotation link is exactly `/quotes/{business}/{quote}` (see
 * `routes/quotes.$businessId.$quoteId.tsx`). Staff quote routes such as
 * `/quotes`, `/quotes/new` and `/quotes/{workId}` keep the staff shell, so
 * only the two-segment public shape is admitted.
 */
const CUSTOMER_QUOTE_PATH = /^\/quotes\/[^/]+\/[^/]+\/?$/

export function isPublicEntry(pathname: string): boolean {
  return PUBLIC_ENTRY_PATHS.has(pathname) || CUSTOMER_QUOTE_PATH.test(pathname)
}
