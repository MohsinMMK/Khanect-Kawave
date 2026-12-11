import { choose, expect, test } from "../support/journey"

test("a quote is drafted and shows in the register", async ({ page }) => {
  await page.goto("/quotes/new")
  await choose(
    page,
    page.getByRole("combobox", { name: "Prepared for" }),
    "Aisha",
    "Aisha Demo"
  )
  await choose(
    page,
    page.getByRole("combobox", { name: "Add item" }),
    "Cable",
    /USB-C Cable/
  )

  // The draft saves itself and takes its number.
  const title = page.getByRole("heading", { level: 1, name: /^QT-\d+$/ })
  await expect(title).toBeVisible()
  const number = (await title.innerText()).trim()
  const totals = page.getByRole("region", { name: "Document totals" })
  await expect(totals).toContainText(/Total\s*QAR 15\.00/)
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    "Saved"
  )

  await page.goto("/quotes")
  const row = page.getByRole("row", { name: new RegExp(number) })
  await expect(row).toContainText("Aisha Demo")
  await expect(row).toContainText("15.00")
})

test("an invoice on account is saved and still owed", async ({ page }) => {
  await page.goto("/invoices/new")
  await choose(
    page,
    page.getByRole("combobox", { name: "Customer" }),
    "Omar",
    "Omar Demo"
  )
  await choose(
    page,
    page.getByRole("combobox", { name: "Add item" }),
    "Cable",
    /USB-C Cable/
  )
  await expect(
    page.getByRole("region", { name: "Document totals" })
  ).toContainText(/Total\s*QAR 15\.00/)
  await page
    .getByRole("main")
    .getByRole("button", { name: "Save invoice" })
    .click()

  const save = page.getByRole("dialog", { name: "Save invoice" })
  await expect(save).toContainText(/Amount due\s*QAR 15\.00/)
  await save.getByRole("textbox", { name: "On account QAR" }).fill("15.00")
  await save.getByRole("button", { name: "Save invoice" }).click()

  // Saving lands on the register with the new invoice open.
  await expect(page).toHaveURL(/\/invoices\?invoice=/)
  const opened = page.getByRole("complementary", {
    name: /^KW-SI-\d+, invoice page$/,
  })
  await expect(opened).toContainText("Omar Demo")
  await expect(opened).toContainText("Unpaid")
  await expect(opened).toContainText(/Still owed\s*QAR 15\.00/)
})
