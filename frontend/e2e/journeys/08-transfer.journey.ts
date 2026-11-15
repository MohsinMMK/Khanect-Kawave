import { expect, journeyTag, test } from "../support/journey"

test("stock is sent to a new location", async ({ page }) => {
  const tag = journeyTag()
  const branch = `Journey branch ${tag}`

  // Moving stock needs a second location.
  await page.goto("/settings/locations")
  await page.getByRole("button", { name: "Add location" }).click()
  const add = page.getByRole("dialog", { name: "Add location" })
  await add.getByRole("textbox", { name: "Location name" }).fill(branch)
  await add.getByRole("textbox", { name: "Location code" }).fill(`J-${tag}`)
  await add.getByRole("button", { name: "Review location" }).click()
  await page
    .getByRole("dialog", { name: "Review location" })
    .getByRole("button", { name: "Add location" })
    .click()
  await page
    .getByRole("dialog", { name: "Location added", exact: true })
    .getByRole("button", { name: "Done" })
    .click()

  await page.goto("/transfers")
  await page
    .getByRole("main")
    .getByRole("button", { name: "New", exact: true })
    .click()
  const draft = page.getByRole("dialog", { name: "New transfer" })
  await draft.getByRole("combobox", { name: "From location" }).click()
  await page.getByRole("option", { name: /Main shop/ }).click()
  await draft.getByRole("combobox", { name: "To location" }).click()
  await page.getByRole("option", { name: new RegExp(branch) }).click()
  const item = draft.getByRole("combobox", { name: "Item 1" })
  await item.click()
  await item.fill("Cable")
  await page
    .getByRole("option", { name: /USB-C Cable/ })
    .first()
    .click()
  await draft.getByRole("textbox", { name: "Quantity 1" }).fill("2")
  await draft.getByRole("button", { name: "Save transfer" }).click()

  // A saved draft moves nothing until it is sent.
  const transfer = page.getByRole("complementary", {
    name: `Main shop → ${branch}, transfer page`,
  })
  await expect(transfer).toContainText("Asked for 2 · Sent 0")
  await transfer.getByRole("button", { name: "Send transfer" }).click()
  await expect(transfer).toContainText("Asked for 2 · Sent 2")
})
