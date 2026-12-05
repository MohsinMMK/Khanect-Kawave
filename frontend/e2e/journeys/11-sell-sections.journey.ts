import { expect, journeyTag, test } from "../support/journey"

test("a section is added from Sell's tabs, filled and renamed", async ({
  page,
}) => {
  const name = `Bar ${journeyTag()}`
  await page.goto("/sell")
  const tabs = page.getByRole("group", { name: "Section" })
  await tabs.getByRole("button", { name: "Add a section" }).click()
  await page.getByRole("textbox", { name: "New section name" }).fill(name)
  await page.keyboard.press("Enter")

  // The new section opens, empty, and offers the shop's items to move in.
  await expect(tabs.getByTitle(name)).toHaveAttribute("aria-current", "page")
  await expect(page.getByText(`No items in ${name} yet.`)).toBeVisible()
  await page.getByRole("button", { name: "Add items" }).click()
  const offered = page.getByRole("option").first()
  const product = (await offered.locator("bdi").first().innerText()).trim()
  await offered.click()

  // The whole product moves: its card shows in the section, and the
  // sidebar counts it.
  await expect(page.getByText(`No items in ${name} yet.`)).toBeHidden()
  await expect(
    page
      .getByRole("region", { name: "New sale" })
      .getByText(product, { exact: true })
      .first()
  ).toBeVisible()
  await expect(
    page.getByRole("link", { name: new RegExp(`^${name} \\(\\d+\\)$`) })
  ).toBeVisible()

  // The open tab renames it for the whole shop.
  await tabs.getByTitle(name).click()
  const field = page.getByRole("textbox", { name: "Section name" })
  await field.fill(`${name} Two`)
  await field.press("Enter")
  await expect(tabs.getByTitle(`${name} Two`)).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole("group", { name: "Section" }).getByTitle(`${name} Two`)
  ).toHaveAttribute("aria-current", "page")
})
