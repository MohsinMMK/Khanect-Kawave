import { expect, journeyTag, test } from "../support/journey"

test("a new customer is saved and shows in the register", async ({ page }) => {
  const name = `Journey Customer ${journeyTag()}`
  // A mobile number belongs to one customer, so each run uses its own.
  const digits = String(Date.now() % 1_000_000).padStart(6, "0")
  const shown = `+974 55${digits.slice(0, 2)} ${digits.slice(2)}`
  await page.goto("/customers")
  await page
    .getByRole("main")
    .getByRole("button", { name: "New", exact: true })
    .click()

  const add = page.getByRole("complementary", { name: "Add customer" })
  await add.getByRole("textbox", { name: "Name" }).fill(name)
  await add.getByRole("textbox", { name: "Mobile" }).fill(`55${digits}`)
  await add.getByRole("button", { name: "Save customer" }).click()

  const row = page.getByRole("row", { name: new RegExp(name) })
  await expect(row).toBeVisible()
  await expect(row.getByRole("cell", { name: shown })).toBeVisible()
  await expect(row.getByRole("cell", { name: "Settled" })).toBeVisible()

  // Still there after the screen is loaded again from the server.
  await page.reload()
  await expect(page.getByRole("row", { name: new RegExp(name) })).toBeVisible()
})
