// Plain Playwright: the refusal this journey provokes is logged as an error,
// which the shared journey `test` would report as a problem with the page.
import { expect, test } from "@playwright/test"

test("the page refuses code that is not the app's own", async ({ page }) => {
  await page.goto("/catalog")
  await expect(
    page.getByRole("heading", { level: 1, name: "Catalog", exact: true })
  ).toBeVisible()
  await expect(
    page.addScriptTag({ content: "window.injected = true" })
  ).rejects.toThrow(/Content Security Policy/i)
  expect(await page.evaluate("window.injected")).toBeUndefined()
})
