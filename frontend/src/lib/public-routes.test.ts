import { describe, expect, it } from "vite-plus/test"
import { isPublicEntry } from "./public-routes"

describe("isPublicEntry", () => {
  it("admits the explicit pre-auth entry paths", () => {
    for (const path of [
      "/login",
      "/signup",
      "/setup",
      "/invite",
      "/reset",
      "/forgot-password",
    ])
      expect(isPublicEntry(path)).toBe(true)
  })

  it("admits only the two-segment customer quotation link", () => {
    expect(isPublicEntry("/quotes/business-1/quote-1")).toBe(true)
    expect(isPublicEntry("/quotes/business-1/quote-1/")).toBe(true)
  })

  it("keeps staff quote routes inside the staff shell", () => {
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
