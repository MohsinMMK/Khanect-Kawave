import { describe, expect, it } from "vite-plus/test"
import {
  isConsolePage,
  isPublicEntry,
  isStandalonePublicPage,
} from "./public-routes"

describe("isPublicEntry", () => {
  it("admits the explicit pre-auth entry paths", () => {
    for (const path of [
      "/login",
      "/signup",
      "/setup",
      "/invite",
      "/reset",
      "/forgot-password",
      "/access",
      "/approve-shop",
      "/console/sign-in",
      "/console/setup",
      "/console/confirm-email",
      "/confirm-email",
    ])
      expect(isPublicEntry(path)).toBe(true)
  })

  it("admits only the two-segment customer quotation link and keeps staff quote routes in the shell", () => {
    expect(isPublicEntry("/quotes/business-1/quote-1")).toBe(true)
    expect(isPublicEntry("/quotes/business-1/quote-1/")).toBe(true)

    for (const path of [
      "/quotes",
      "/quotes/",
      "/quotes/new",
      "/quotes/work-1",
      "/quotes/work-1/",
      "/quotes//quote-1",
      "/quotes/business-1/quote-1/extra",
      "/quotesx/a/b",
    ])
      expect(isPublicEntry(path)).toBe(false)
  })

  it("admits only the two-segment public invoice link and keeps staff invoice routes, including drafts, in the shell", () => {
    expect(isPublicEntry("/i/business-1/invoice-1")).toBe(true)
    expect(isPublicEntry("/i/business-1/invoice-1/")).toBe(true)
    for (const path of [
      "/i",
      "/i/",
      "/i/business-1",
      "/i//invoice-1",
      "/i/business-1/invoice-1/extra",
      "/ix/a/b",
    ])
      expect(isPublicEntry(path)).toBe(false)

    for (const path of [
      "/invoices",
      "/invoices/new",
      "/invoices/drafts/draft-1",
      "/invoices/drafts/draft-1/",
      "/invoices/business-1/invoice-1",
    ])
      expect(isPublicEntry(path)).toBe(false)
  })

  it("rejects other private and look-alike paths", () => {
    for (const path of [
      "/",
      "/documents/a",
      "/onboarding",
      "/settings",
      "/sales-planning",
      "/signup-other",
    ])
      expect(isPublicEntry(path)).toBe(false)
  })
})

describe("isStandalonePublicPage", () => {
  it("admits only the privacy and terms pages", () => {
    expect(isStandalonePublicPage("/privacy")).toBe(true)
    expect(isStandalonePublicPage("/terms")).toBe(true)
    for (const path of ["/", "/login", "/privacy/", "/terms-old", "/settings"])
      expect(isStandalonePublicPage(path)).toBe(false)
  })
})

describe("isConsolePage", () => {
  it("admits the Console and one page under it, leaving every other path to the staff shell", () => {
    for (const path of [
      "/console",
      "/console/",
      "/console/b-1",
      "/console/b-1/",
      "/console/profile",
      "/console/security",
    ])
      expect(isConsolePage(path)).toBe(true)

    for (const path of [
      "/",
      "/consoles",
      "/console/b-1/extra",
      "/settings/console",
      "/console/sign-in",
      "/console/sign-in/",
      "/console/setup",
      "/console/confirm-email",
    ])
      expect(isConsolePage(path)).toBe(false)
  })
})
