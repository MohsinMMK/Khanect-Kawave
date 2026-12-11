import type { Locator, Page } from "@playwright/test"

import { useLook } from "../support/accessibility"
import { openCheckout } from "../support/checkout"
import { expect, test } from "../support/journey"
import { publicPages, screens, settingsPages } from "../support/screens"
import {
  expectNoRealDay,
  layOutWithoutScrollbars,
  pinTheDay,
  steadyStylePath,
} from "../support/steady"

// Screen appearance checks (docs/development.md, "Screen appearance checks").
// Each screen is compared with its saved picture under `pictures/`, in light
// and dark, at desktop and phone size. Reading only: nothing here saves or
// posts. They run on the sample shop before any journey has posted into it.
const themes = ["light", "dark"] as const

function slug(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")
}

for (const theme of themes) {
  async function pictured(
    page: Page,
    name: string,
    covered: Locator[] = []
  ): Promise<void> {
    await page.waitForLoadState("networkidle")
    // A pointer resting on a row would light it up.
    await page.mouse.move(0, 0)
    await expectNoRealDay(page)
    await expect(page).toHaveScreenshot([theme, `${name}.png`], {
      mask: covered,
      stylePath: steadyStylePath,
    })
  }

  async function firstRecord(page: Page, path: string): Promise<void> {
    await page.goto(path)
    await page.waitForLoadState("networkidle")
    await page.locator("[data-row-open]").first().click()
  }

  test.describe(`screens look right, ${theme} @phone`, () => {
    test.beforeEach(async ({ page }) => {
      await useLook(page, { name: theme, language: "en", theme })
      await pinTheDay(page)
      // No scrollbars from the first frame, so a connected mouse cannot move
      // the screen (steady.css); the picture is taken with the same rules.
      await layOutWithoutScrollbars(page)
    })

    test.afterEach(async ({ page }) => {
      // Lets answers still on their way finish before the page goes.
      await page.unrouteAll({ behavior: "wait" })
    })

    test("Home", async ({ page }) => {
      await page.goto("/")
      await expect(page.getByRole("main")).toBeVisible()
      await pictured(page, "home")
    })

    test("the Sell page", async ({ page }) => {
      await page.goto("/sell")
      await expect(page.getByRole("region", { name: "New sale" })).toBeVisible()
      await pictured(page, "sell")
    })

    test("the Sell page as a list", async ({ page }) => {
      await page.goto("/sell")
      await expect(page.getByRole("region", { name: "New sale" })).toBeVisible()
      // The view is kept in this browser only; nothing reaches the server.
      await page.getByRole("button", { name: "View" }).click()
      await page.getByRole("menuitemradio", { name: "List" }).click()
      await expect(
        page.locator('[role="group"][data-layout="list"]').first()
      ).toBeVisible()
      await pictured(page, "sell-list")
    })

    test("the checkout", async ({ page }) => {
      await page.goto("/sell")
      const { checkout } = await openCheckout(page)
      await checkout
        .getByRole("button", { name: "Walk-in customer" })
        .last()
        .click()
      await checkout.getByRole("button", { name: "Cash", exact: true }).click()
      await expect(
        checkout.getByRole("button", { name: "Complete sale" })
      ).toBeVisible()
      await pictured(page, "checkout")
    })

    for (const [path, title] of screens) {
      test(`${title} at ${path}`, async ({ page }) => {
        await page.goto(path)
        await expect(
          page.getByRole("heading", { level: 1 }).first()
        ).toBeVisible()
        await pictured(page, `screen-${slug(path)}`)
      })
    }

    test("a customer's record", async ({ page }) => {
      await firstRecord(page, "/customers")
      await expect(page).toHaveURL(/customer=/)
      await pictured(page, "record-customer")
    })

    test("a brand's record", async ({ page }) => {
      // The catalog lists brands first; a brand's record lists its products.
      await firstRecord(page, "/catalog")
      await pictured(page, "record-brand")
    })

    test("an invoice", async ({ page }) => {
      await firstRecord(page, "/invoices")
      await pictured(page, "record-invoice")
    })

    for (const section of settingsPages) {
      test(`Settings, ${section}`, async ({ page }) => {
        await page.goto(`/settings/${section}`)
        await expect(page).toHaveURL(new RegExp(`/settings/${section}$`))
        await expect(page.getByRole("main")).toBeVisible()
        // Every sign-in adds a line to the sessions list, so it is covered,
        // at a fixed height so the cover is the same however long it is.
        const covered: Locator[] = []
        if (section === "security") {
          const sessions = page.getByRole("list", { name: "Active sessions" })
          await sessions.evaluate((list) => {
            list.style.height = "2000px"
            list.style.overflow = "hidden"
          })
          covered.push(sessions)
        }
        await pictured(page, `settings-${section}`, covered)
      })
    }

    test.describe("before signing in", () => {
      test.use({ storageState: { cookies: [], origins: [] } })

      for (const path of publicPages) {
        test(path, async ({ page }) => {
          await page.goto(path)
          await expect(
            page.getByRole("heading", { level: 1 }).first()
          ).toBeVisible()
          await pictured(page, `public-${slug(path)}`)
        })
      }
    })
  })

  // Desktop only: phones open the sidebar as a sheet of fixed width.
  test.describe(`a dragged sidebar, ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await useLook(page, {
        name: theme,
        language: "en",
        theme,
        sidebarWidth: 30,
      })
      await pinTheDay(page)
      await layOutWithoutScrollbars(page)
    })

    test.afterEach(async ({ page }) => {
      await page.unrouteAll({ behavior: "wait" })
    })

    test("the Sell page beside the widest sidebar", async ({ page }) => {
      await page.goto("/sell")
      await expect(page.getByRole("region", { name: "New sale" })).toBeVisible()
      await pictured(page, "sell-wide-sidebar")
    })
  })
}
