import { openCheckout } from "../support/checkout"
import { expect, test } from "../support/journey"

test("a device is sold for cash and leaves stock", async ({ page }) => {
  await page.goto("/sell")
  // The Sell page opens on its cards; a device is entered by hand.
  const { checkout, inStock } = await openCheckout(page)

  // One question at a time: who it is for, how they pay, how much.
  const bill = checkout.getByRole("region", { name: "Bill" })
  await expect(bill.getByRole("status", { name: "Total" })).toContainText(
    "QAR 1,500.00"
  )
  await checkout
    .getByRole("button", { name: "Walk-in customer" })
    .last()
    .click()
  await checkout.getByRole("button", { name: "Cash", exact: true }).click()
  await checkout
    .getByRole("group", { name: "Quick cash" })
    .getByRole("button", { name: "Exact" })
    .click()
  await checkout.getByRole("button", { name: "Complete sale" }).click()

  const done = page.getByRole("region", { name: "Sale complete" })
  await expect(
    done.getByRole("heading", { name: "Sale complete" })
  ).toBeVisible()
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
  ).toContainText(new RegExp(`^${inStock - 1} device`))
})
