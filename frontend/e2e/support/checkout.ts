import type { Page } from "@playwright/test"

import { expect } from "./journey"

/**
 * Puts one device from stock in the cart by hand and opens the checkout.
 * Nothing is saved until the checkout's Complete sale.
 */
export async function openCheckout(page: Page, price = "1500") {
  const sale = page.getByRole("region", { name: "New sale" })
  await sale.getByRole("button", { name: "Enter an item by hand" }).click()
  await page.getByRole("menuitem", { name: "Device", exact: true }).click()
  const stock = sale.getByRole("status").filter({ hasText: "in stock" })
  await expect(stock).toContainText(/\d+ devices? in stock/)
  const inStock = Number(/(\d+) device/.exec(await stock.innerText())?.[1])
  await sale.getByRole("button", { name: "Show devices in stock" }).click()
  await page.getByRole("option").first().click()
  await sale.getByRole("textbox", { name: "Unit price (QAR)" }).fill(price)
  await sale.getByRole("button", { name: "Add device" }).click()
  const cart = sale.getByRole("button", { name: "Cart 1 item" })
  await expect(cart).toBeVisible()
  // A phone stays on the items; the Cart toggle shows the cart and its bar.
  if ((await cart.getAttribute("aria-pressed")) !== "true") await cart.click()
  await sale.getByRole("button", { name: "Continue to payment" }).click()
  const checkout = page.getByRole("region", { name: "Checkout" })
  await expect(
    checkout.getByRole("heading", { name: "Who is it for?" })
  ).toBeVisible()
  return { checkout, inStock }
}
