/**
 * The pages search engines and AI assistants may read: their address, and the
 * title and description a result shows. `qa/prerender.ts` writes each one as a
 * ready page with this head; every other address is the app and says `noindex`
 * (docs/workspaces.md "Public landing page").
 */
export const SITE_URL = "https://kawave.khanect.com"
export const APP_TITLE = "Khanect Kawave"

export type PublicPage = {
  path: "/" | "/privacy" | "/terms"
  title: string
  description: string
}

export const PUBLIC_PAGES: readonly PublicPage[] = [
  {
    path: "/",
    title: "Phone shop software: sales, IMEI stock, books | Khanect Kawave",
    description:
      "Run your phone shop from one screen. Sell at the counter, track every device by IMEI, send invoices and quotes, and keep your books up to date in the browser.",
  },
  {
    path: "/privacy",
    title: "Privacy policy | Khanect Kawave",
    description:
      "What Khanect Kawave collects, why it is needed, who can see it, how long it is kept and how to ask for a copy or have it deleted.",
  },
  {
    path: "/terms",
    title: "Terms of service | Khanect Kawave",
    description:
      "The terms for using Khanect Kawave: accounts, your shop's records, fees, availability, ending your use and how to contact us.",
  },
]

/** The browser tab's title. Home for staff is the app, not the landing page. */
export function pageTitle(pathname: string, signedIn: boolean): string {
  if (pathname === "/" && signedIn) return APP_TITLE
  return PUBLIC_PAGES.find((page) => page.path === pathname)?.title ?? APP_TITLE
}
