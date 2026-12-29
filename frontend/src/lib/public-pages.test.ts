import { describe, expect, it } from "vite-plus/test"

import { APP_TITLE, pageTitle, PUBLIC_PAGES } from "@/lib/public-pages"

describe("public pages", () => {
  it("gives every page its own title and description, short enough to show whole", () => {
    expect(new Set(PUBLIC_PAGES.map((page) => page.title)).size).toBe(
      PUBLIC_PAGES.length
    )
    for (const page of PUBLIC_PAGES) {
      expect(page.title).toContain(APP_TITLE)
      expect(page.title.length).toBeLessThanOrEqual(65)
      expect(page.description.length).toBeLessThanOrEqual(160)
    }
  })

  it("names the tab after the public page, and after the app for staff", () => {
    expect(pageTitle("/", false)).toBe(PUBLIC_PAGES[0].title)
    expect(pageTitle("/", true)).toBe(APP_TITLE)
    expect(pageTitle("/privacy", true)).toBe("Privacy policy | Khanect Kawave")
    expect(pageTitle("/catalog", true)).toBe(APP_TITLE)
  })
})
