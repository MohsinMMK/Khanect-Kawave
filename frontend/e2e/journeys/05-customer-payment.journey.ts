import { expect, readAmount, test } from "../support/journey"

test("a customer payment lowers what the invoice still owes", async ({
  page,
}) => {
  const openPayment = async () => {
    await page.goto("/money?task=customer-payment")
    const dialog = page.getByRole("dialog", { name: "Take customer payment" })
    await dialog.getByRole("combobox", { name: "Customer" }).click()
    await page.getByRole("option", { name: "Aisha Demo" }).click()
    await dialog
      .getByRole("combobox", { name: "Unpaid invoice or purchase" })
      .click()
    return dialog
  }

  const dialog = await openPayment()
  const invoice = page.getByRole("option", { name: /KW-SI-\d+ · still owed/ })
  const owedBefore = readAmount(await invoice.first().innerText())
  await invoice.first().click()
  await dialog.getByRole("textbox", { name: "Cash QAR" }).fill("2.00")
  await dialog.getByRole("textbox", { name: "Amount to apply" }).fill("2.00")
  await dialog.getByRole("button", { name: "Save payment" }).click()
  await expect(dialog).toBeHidden()

  await openPayment()
  await expect(
    page.getByRole("option", { name: /KW-SI-\d+ · still owed/ }).first()
  ).toContainText((owedBefore - 2).toFixed(2))
})
