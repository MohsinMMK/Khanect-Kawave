import { readFileSync } from "node:fs"

import { expect, test as setup } from "@playwright/test"

// Signs the disposable owner in once and keeps the session for every journey.
setup("sign in as the sandbox owner", async ({ page }) => {
  const username = process.env.E2E_USERNAME
  const passwordFile = process.env.E2E_PASSWORD_FILE
  if (!username || !passwordFile) {
    throw new Error("E2E_USERNAME and E2E_PASSWORD_FILE are required.")
  }
  await page.goto("/login")
  await page.getByRole("textbox", { name: "Email or username" }).fill(username)
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill(readFileSync(passwordFile, "utf8").trim())
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)

  // A new account is greeted once. Closing it is remembered on the account,
  // so no journey meets it again.
  // Wait for the signed-in app to render before deciding the dialog is absent.
  // The modal welcome can open first and hide the main area from the
  // accessibility tree, so either one shows the app has rendered.
  const welcome = page.getByRole("dialog", { name: /^Welcome to Kawave/ })
  await expect(page.getByRole("main").or(welcome).first()).toBeVisible({
    timeout: 30_000,
  })
  const firstVisit = await welcome
    .waitFor({ state: "visible", timeout: 3_000 })
    .then(() => true)
    .catch(() => false)
  if (firstVisit) {
    await welcome.getByRole("button", { name: "Close" }).first().click()
    await expect(welcome).toBeHidden()
  }
  await page.context().storageState({ path: "e2e/.auth/owner.json" })
})
