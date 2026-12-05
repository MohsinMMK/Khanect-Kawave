import { expect, test } from "../support/journey"

test("a device is sold for cash and leaves stock", async ({ page }) => {
  await page.goto("/sell")
  // The Sell page opens on its cards; a device is entered by hand.
  const sale = page.getByRole("region", { name: "New sale" })
  await sale.getByRole("button", { name: "Enter an item by hand" }).click()
  await page.getByRole("menuitem", { name: "Device", exact: true }).click()
  const stock = sale.getByRole("status").filter({ hasText: "in stock" })
  await expect(stock).toContainText(/\d+ devices? in stock/)
  const before = Number(/(\d+) device/.exec(await stock.innerText())?.[1])

  await sale.getByRole("button", { name: "Show devices in stock" }).click()
  await page.getByRole("option").first().click()
  await sale.getByRole("textbox", { name: "Unit price (QAR)" }).fill("1500")
  await sale.getByRole("button", { name: "Add device" }).click()
  await expect(sale.getByRole("button", { name: "Cart 1 item" })).toBeVisible()
  await sale.getByRole("button", { name: "Continue to payment" }).click()

  const review = page.getByRole("region", { name: "Review sale" })
  await expect(review).toContainText(/Amount due\s*QAR 1,500\.00/)
  // Nothing can be completed until the payments add up to the total.
  await review.getByRole("button", { name: "Add payment" }).click()
  await expect(review).toContainText(/Balance due · QAR 0\.00/)
  await review.getByRole("button", { name: "Complete sale" }).click()

  const done = page.getByRole("region", { name: "Sale complete" })
  await expect(done).toBeVisible()
  const number = (await done.getByText(/^KW-SI-\d+$/).innerText()).trim()

  // The invoice is in the register, paid in full.
  await page.goto("/invoices")
  const row = page.getByRole("row", { name: new RegExp(number) })
  await expect(row).toBeVisible()
  await expect(row).toContainText("1,500.00")

  // One device fewer is on offer at the counter.
  await page.goto("/sell")
  const again = page.getByRole("region", { name: "New sale" })
  await again.getByRole("button", { name: "Enter an item by hand" }).click()
  await page.getByRole("menuitem", { name: "Device", exact: true }).click()
  await expect(
    again.getByRole("status").filter({ hasText: "in stock" })
  ).toContainText(new RegExp(`^${before - 1} device`))
})
