import { expect, test } from "../support/journey"

test("a purchase on account is saved and its stock arrives", async ({
  page,
}) => {
  await page.goto("/purchases")
  await page
    .getByRole("main")
    .getByRole("button", { name: "New", exact: true })
    .click()

  const purchase = page.getByRole("dialog", { name: "New purchase" })
  await purchase.getByRole("combobox", { name: "Supplier" }).click()
  await page.getByRole("option", { name: "Gulf Demo Accessories" }).click()
  await purchase.getByRole("tab", { name: "Accessory" }).click()
  await purchase.getByRole("combobox", { name: "Accessory" }).click()
  await page
    .getByRole("option", { name: /USB-C Cable/ })
    .first()
    .click()
  await purchase.getByRole("textbox", { name: "Quantity" }).fill("3")
  await purchase.getByRole("textbox", { name: "Unit cost" }).fill("5")
  await purchase.getByRole("button", { name: "Add accessory" }).click()
  await expect(purchase).toContainText(/Total\s*QAR 15\.00/)
  await purchase.getByRole("textbox", { name: "On account QAR" }).fill("15.00")
  await purchase.getByRole("button", { name: "Save purchase" }).click()

  const saved = purchase.getByRole("heading", {
    name: /^Purchase KW-PO-\d+ saved$/,
  })
  await expect(saved).toBeVisible()
  const number = /KW-PO-\d+/.exec(await saved.innerText())?.[0] ?? ""

  await page.goto("/purchases")
  const row = page.getByRole("row", { name: new RegExp(number) })
  await expect(row).toContainText("Gulf Demo Accessories")
  await expect(row).toContainText("15.00")

  // The stock history shows what arrived, traced to this purchase.
  await page.goto("/stock-movements")
  const movement = page.getByRole("row", { name: new RegExp(number) }).first()
  await expect(movement).toContainText("DEMO-007")
  await expect(movement).toContainText("Main shop")
  await expect(movement).toContainText("QAR 15.00")
})
