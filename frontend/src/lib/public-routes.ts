const PUBLIC_ENTRY_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/signup",
  "/setup",
  "/invite",
  "/reset",
  "/forgot-password",
  "/auth/google/done",
  "/create-password",
  "/access",
  "/approve-shop",
  "/console/sign-in",
  "/console/setup",
  "/console/confirm-email",
  "/confirm-email",
  "/choose-shop",
  "/your-shops",
  "/connect",
])

/**
 * The customer quotation link is exactly `/quotes/{business}/{quote}` (see
 * `routes/quotes.$businessId.$quoteId.tsx`). Staff quote routes such as
 * `/quotes`, `/quotes/new` and `/quotes/{workId}` keep the staff shell, so
 * only the two-segment public shape is admitted.
 */
const CUSTOMER_QUOTE_PATH = /^\/quotes\/[^/]+\/[^/]+\/?$/

/**
 * The public invoice link is exactly `/i/{business}/{invoice}` (see
 * `routes/i.$businessId.$invoiceId.tsx`). It deliberately lives outside
 * `/invoices`, whose two-segment staff route `/invoices/drafts/{draftId}`
 * would otherwise look public.
 */
const PUBLIC_INVOICE_PATH = /^\/i\/[^/]+\/[^/]+\/?$/

/**
 * Public reading pages that, like the signed-out landing page, bring their
 * own header and `<main>`, so the shell adds only the skip link. They stay
 * public when signed in.
 */
const STANDALONE_PUBLIC_PATHS: ReadonlySet<string> = new Set([
  "/privacy",
  "/terms",
])

export function isStandalonePublicPage(pathname: string): boolean {
  return STANDALONE_PUBLIC_PATHS.has(pathname)
}

export function isPublicEntry(pathname: string): boolean {
  return (
    PUBLIC_ENTRY_PATHS.has(pathname) ||
    CUSTOMER_QUOTE_PATH.test(pathname) ||
    PUBLIC_INVOICE_PATH.test(pathname)
  )
}

/**
 * `/console` and one page under it: a shop, Profile or Security. Its
 * sign-in, setup and email-confirmation pages are public entries instead.
 */
const CONSOLE_PATH =
  /^\/console(\/(?!(?:sign-in|setup|confirm-email)\/?$)[^/]+)?\/?$/

/**
 * The Console is a separate app with its own accounts. It brings its own
 * guard, frame and `<main>`, so the shell adds only the skip link and never
 * waits for, or wraps it in, a shop session.
 */
export function isConsolePage(pathname: string): boolean {
  return CONSOLE_PATH.test(pathname)
}

/** Any Console address, its public entry pages included. */
export function isConsoleAddress(pathname: string): boolean {
  return pathname === "/console" || pathname.startsWith("/console/")
}
