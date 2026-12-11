import { expectAccessible, looks, useLook } from "../support/accessibility"
import { openCheckout } from "../support/checkout"
import { expect, test } from "../support/journey"
import { publicPages, screens, settingsPages } from "../support/screens"

// Reading only: nothing here saves or posts.
for (const look of looks) {
  test.describe(`accessibility: ${look.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await useLook(page, look)
    })

    test("the layout follows the language", async ({ page }) => {
      await page.goto("/")
      await expect(page.getByRole("main")).toBeVisible()
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        look.language === "ar" ? "rtl" : "ltr"
      )
      await expect(page.locator("html")).toHaveAttribute("lang", look.language)
    })

    test("Home", async ({ page }) => {
      await page.goto("/")
      await expect(page.getByRole("main")).toBeVisible()
      await page.waitForLoadState("networkidle")
      await expectAccessible(page)
    })

    for (const [path, title] of screens) {
      test(`${title} at ${path}`, async ({ page }) => {
        await page.goto(path)
        await expect(
          page.getByRole("heading", { level: 1 }).first()
        ).toBeVisible()
        await page.waitForLoadState("networkidle")
        await expectAccessible(page)
      })
    }

    for (const section of settingsPages) {
      test(`Settings, ${section}`, async ({ page }) => {
        await page.goto(`/settings/${section}`)
        await expect(page).toHaveURL(new RegExp(`/settings/${section}$`))
        await expect(page.getByRole("main")).toBeVisible()
        await page.waitForLoadState("networkidle")
        await expectAccessible(page)
      })
    }

    test("Calendar", async ({ page }) => {
      await page.goto("/calendar")
      await expect(page.getByRole("main")).toBeVisible()
      await page.waitForLoadState("networkidle")
      await expectAccessible(page)
    })

    test("the Sell page", async ({ page }) => {
      await page.goto("/sell")
      await expect(page.getByRole("region", { name: "New sale" })).toBeVisible()
      await page.waitForLoadState("networkidle")
      await expectAccessible(page)
    })

    test("the checkout", async ({ page }) => {
      // Arabic labels these controls too; the sale's own words are English.
      await page.goto("/sell")
      const { checkout } = await openCheckout(page)
      await expectAccessible(page)
      await checkout
        .getByRole("button", { name: "Walk-in customer" })
        .last()
        .click()
      await expectAccessible(page)
      await checkout.getByRole("button", { name: "Cash", exact: true }).click()
      await expectAccessible(page)
    })

    test("a customer's record", async ({ page }) => {
      await page.goto("/customers")
      await page.waitForLoadState("networkidle")
      await page.locator("[data-row-open]").first().click()
      await expect(page).toHaveURL(/customer=/)
      await page.waitForLoadState("networkidle")
      await expectAccessible(page)
    })

    test.describe("before signing in", () => {
      test.use({ storageState: { cookies: [], origins: [] } })

      for (const path of publicPages) {
        test(path, async ({ page }) => {
          await page.goto(path)
          await expect(page).toHaveURL(new RegExp(`${path}$`))
          await expect(
            page.getByRole("heading", { level: 1 }).first()
          ).toBeVisible()
          await page.waitForLoadState("networkidle")
          await expectAccessible(page)
        })
      }
    })
  })
}
