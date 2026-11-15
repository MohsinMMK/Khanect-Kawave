import { expect, readAmount, test } from "../support/journey"

test("the trial balance still balances after the day's work", async ({
  page,
}) => {
  await page.goto("/accounting")
  const report = page.getByRole("region", { name: "Trial balance" })
  const debit = report.locator("dt", { hasText: "Total debit" }).locator("+ dd")
  const credit = report
    .locator("dt", { hasText: "Total credit" })
    .locator("+ dd")
  await expect(debit).toContainText(/\d\.\d{2}/)
  const totalDebit = readAmount(await debit.innerText())
  expect(totalDebit).toBeGreaterThan(0)
  expect(readAmount(await credit.innerText())).toBe(totalDebit)
})

test("a new period is opened and its books are closed", async ({ page }) => {
  await page.goto("/accounting?view=periods&task=new-period")
  const add = page.getByRole("complementary", { name: "Open books" })
  // The form proposes the next free year.
  const name = await add.getByRole("textbox", { name: "Name" }).inputValue()
  expect(name).toMatch(/^\d{4}$/)
  await add.getByRole("button", { name: "Open the books" }).click()

  const period = page.getByRole("complementary", {
    name: `${name}, period page`,
  })
  const properties = period.getByRole("list", { name: "Period properties" })
  await expect(properties).toContainText("Open")
  await period.getByRole("button", { name: "Close the books" }).click()
  await page
    .getByRole("alertdialog", { name: `Close the books for ${name}?` })
    .getByRole("button", { name: "Close the books" })
    .click()
  await expect(properties).toContainText("Closed")

  await page.reload()
  await expect(
    page.getByRole("row", { name: new RegExp(`Select ${name}, Closed`) })
  ).toBeVisible()
})
