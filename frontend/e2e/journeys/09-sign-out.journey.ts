import { readFileSync } from "node:fs"

import { expect, test } from "../support/journey"

// Its own fresh session, so signing out never ends the one other journeys use.
test.use({ storageState: { cookies: [], origins: [] } })

test("signing out locks the shop again", async ({ page }) => {
  await page.goto("/customers")
  await expect(page).toHaveURL(/\/login/)

  await page
    .getByRole("textbox", { name: "Email or username" })
    .fill(process.env.E2E_USERNAME ?? "")
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill(readFileSync(process.env.E2E_PASSWORD_FILE ?? "", "utf8").trim())
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)

  await page.goto("/settings")
  await page.getByRole("button", { name: /^Account menu/ }).click()
  await page.getByRole("menuitem", { name: /Sign out|Log out/ }).click()
  await expect(page).toHaveURL(/\/login/)

  await page.goto("/customers")
  await expect(page).toHaveURL(/\/login/)
})
