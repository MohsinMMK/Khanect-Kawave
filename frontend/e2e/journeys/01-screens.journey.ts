import { expect, test } from "../support/journey"
import { screens } from "../support/screens"

test.describe("every main screen opens @phone", () => {
  for (const [path, title] of screens) {
    test(`${title} opens at ${path}`, async ({ page }) => {
      await page.goto(path)
      await expect(
        page.getByRole("heading", { level: 1, name: title, exact: true })
      ).toBeVisible()
      await page.waitForLoadState("networkidle")
    })
  }

  test("Home opens without the first-visit greeting", async ({ page }) => {
    await page.goto("/")
    await expect(page.getByRole("main")).toBeVisible()
    await page.waitForLoadState("networkidle")
    await expect(
      page.getByRole("dialog", { name: /^Welcome to Kawave/ })
    ).toBeHidden()
  })

  test("Calendar opens", async ({ page }) => {
    await page.goto("/calendar")
    await expect(
      page.getByRole("button", { name: /jump to a month/ })
    ).toBeVisible()
    await page.waitForLoadState("networkidle")
  })

  test("the counter opens ready for a sale", async ({ page }) => {
    await page.goto("/sell")
    const sale = page.getByRole("region", { name: "New sale" })
    await expect(sale).toBeVisible()
    // A phone opens on the items; the Cart toggle shows the cart and its bar.
    const cart = sale.getByRole("button", { name: /^Cart \d/ })
    if ((await cart.getAttribute("aria-pressed")) !== "true") await cart.click()
    await expect(
      sale.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
  })

  test("old addresses still lead to the right screen", async ({ page }) => {
    await page.goto("/sales")
    await expect(page).toHaveURL(/\/invoices$/)
    await page.goto("/sales-planning")
    await expect(page).toHaveURL(/\/quotes$/)
  })
})
