import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  backToCart,
  checkoutPage,
  findPageScan,
  findSalePage,
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  reviewBack,
  sellVariantList,
  showCart,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

type PostedSale = Record<string, unknown>

function stepsFixture(postResponse?: () => Promise<Response> | undefined): {
  commands: PostedSale[]
} {
  const commands: PostedSale[] = []
  const customers = [
    {
      id: "customer",
      display_name: "Aisha",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    },
  ]
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/auth/me"))
        return json({ id: "cashier", username: "cashier", role: "cashier" })
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/periods/open"))
        return json([
          {
            id: "period",
            name: "September",
            starts_on: "2026-09-01",
            ends_on: "2026-09-30",
          },
        ])
      if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
      if (input.endsWith("/api/pos/sell-customers")) return json(customers)
      if (input.includes("/api/devices?"))
        return json([
          {
            id: "device",
            variant_id: "phone",
            status: "available",
            condition_at_acquisition: "new",
            notes: "",
            identifiers: [
              {
                id: "imei",
                identifier_type: "imei",
                value: "356000000000001",
                manufacturer_scope: null,
              },
            ],
            warranties: [],
          },
        ])
      if (input.endsWith("/api/pos/sell-variants"))
        return sellVariantList([
          {
            id: "phone",
            product_id: "product",
            sku: "PHONE",
            name: "Phone",
            tracking_mode: "serialized",
            is_active: true,
          },
        ])
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "42.35",
          source_type: "base_price",
          source_label: "Base price",
          price_group_id: null,
        })
      if (input.endsWith("/api/sales") && init?.method === "POST") {
        commands.push(
          JSON.parse(typeof init.body === "string" ? init.body : "{}")
        )
        return (
          postResponse?.() ??
          json({ id: "sale", doc_number: "SI-42", party_id: null }, 201)
        )
      }
      return json([])
    })
  )
  renderSellWorkspace("cashier")
  return { commands }
}

type User = ReturnType<typeof userEvent.setup>

async function scanItem(user: User) {
  const scanner = await findPageScan()
  await waitFor(() => expect(scanner).toHaveFocus())
  await user.type(scanner, "356000000000001{Enter}")
  await screen.findByRole("button", { name: "Cart 1 item" })
}

/** Continues from the cart and waits for the checkout's first question. */
async function openCheckout(user: User, question: string) {
  await showCart(user)
  const next = screen.getByRole("button", { name: "Continue to payment" })
  await waitFor(() => expect(next).toBeEnabled())
  await user.click(next)
  await findSalePage("Checkout")
  await within(checkoutPage()).findByRole("heading", { name: question })
}

const paymentRow = (name: RegExp) =>
  within(screen.getByRole("list", { name: "Payment methods" })).getByRole(
    "button",
    { name }
  )

describe("Sell checkout steps", () => {
  it("advances on each tap and steps back through the questions to the cart", async () => {
    const { commands } = stepsFixture()
    const user = userEvent.setup()
    await scanItem(user)
    await openCheckout(user, "Who is it for?")
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Checkout"
    )
    // Customer: a walk-in answers it.
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await within(checkoutPage()).findByRole("heading", {
      name: "How are they paying?",
    })
    // Payment: a method answers it.
    await user.click(paymentRow(/^Cash/))
    await within(checkoutPage()).findByRole("heading", {
      name: "How much cash did they give?",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    // Back walks the questions in reverse, then leaves for the cart.
    await user.click(reviewBack())
    await within(checkoutPage()).findByRole("heading", {
      name: "How are they paying?",
    })
    await user.click(reviewBack())
    await within(checkoutPage()).findByRole("heading", {
      name: "Who is it for?",
    })
    await user.click(reviewBack())
    await screen.findByRole("region", { name: "New sale" })
    expect(screen.queryByRole("region", { name: "Checkout" })).toBeNull()
    expect(commands).toHaveLength(0)
    // The way back is the same from any question.
    await openCheckout(user, "Who is it for?")
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await user.click(await screen.findByRole("button", { name: /^Bank/ }))
    await screen.findByRole("heading", { name: "Take the bank transfer" })
    await backToCart(user)
    expect(commands).toHaveLength(0)
  })

  it("starts at how they pay once a customer is chosen", async () => {
    stepsFixture()
    const user = userEvent.setup()
    await scanItem(user)
    await openCheckout(user, "Who is it for?")
    await user.click(
      within(screen.getByRole("list", { name: "Customers" })).getByRole(
        "button",
        { name: /Aisha/ }
      )
    )
    await within(checkoutPage()).findByRole("heading", {
      name: "How are they paying?",
    })
    await backToCart(user)
    // Aisha stays on the sale, so Customer is not asked again.
    await openCheckout(user, "How are they paying?")
    expect(
      within(screen.getByRole("region", { name: "Bill" })).getByRole("button", {
        name: /^Customer\s*Aisha/,
      })
    ).toBeInTheDocument()
    // The first question's Back leaves for the cart.
    await user.click(reviewBack())
    await screen.findByRole("region", { name: "New sale" })
  })

  it("does not complete from the keyboard before the amount question", async () => {
    const { commands } = stepsFixture()
    const user = userEvent.setup()
    await scanItem(user)
    await openCheckout(user, "Who is it for?")
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    expect(commands).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await within(checkoutPage()).findByRole("heading", {
      name: "How are they paying?",
    })
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    expect(commands).toHaveLength(0)
    expect(screen.getByRole("heading", { name: "How are they paying?" }))
    await user.click(paymentRow(/^Cash/))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(1)
  })

  it("asks for the customer when paying on account without one, then lands on the amount", async () => {
    const { commands } = stepsFixture()
    const user = userEvent.setup()
    await scanItem(user)
    await openCheckout(user, "Who is it for?")
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await user.click(paymentRow(/^On account/))
    // No customer yet: back to the customer question, which says why.
    await within(checkoutPage()).findByRole("heading", {
      name: "Who is it for?",
    })
    expect(
      screen.getByText("An on-account sale needs a customer.")
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Complete sale" })).toBeNull()
    await user.click(
      within(screen.getByRole("list", { name: "Customers" })).getByRole(
        "button",
        { name: /Aisha/ }
      )
    )
    await within(checkoutPage()).findByRole("heading", {
      name: "Put it on their account",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands[0]).toMatchObject({
      party_id: "customer",
      settlements: [{ method: "on_account", amount: "42.35" }],
    })
  })

  it("says nothing is to pay when a discount covers the sale, and completes without a payment", async () => {
    const { commands } = stepsFixture()
    const user = userEvent.setup()
    await scanItem(user)
    await openCheckout(user, "Who is it for?")
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await within(checkoutPage()).findByRole("heading", {
      name: "How are they paying?",
    })
    await user.click(screen.getByRole("button", { name: /^Discount\s*Add/ }))
    fireEvent.change(screen.getByLabelText("Manual discount"), {
      target: { value: "42.35" },
    })
    await within(checkoutPage()).findByRole(
      "heading",
      { name: "Nothing to pay" },
      { timeout: 4000 }
    )
    expect(
      screen.getByText("Discount covers the full sale. No payment is needed.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Payment methods" })).toBeNull()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ discount_amount: "42.35" })
    expect(commands[0].settlements ?? []).toEqual([])
  })

  it("locks the page when the outcome is unknown and offers only Try again", async () => {
    let attempt = 0
    const { commands } = stepsFixture(() => {
      if (attempt++ === 0) throw new TypeError("Lost response")
      return undefined
    })
    const user = userEvent.setup()
    await scanItem(user)
    await openCheckout(user, "Who is it for?")
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await user.click(await screen.findByRole("button", { name: /^Cash/ }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    expect(
      await screen.findByText("We couldn’t confirm the sale was saved")
    ).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We couldn’t confirm the sale was saved"
    )
    // Locked: nothing in the page can be changed or left.
    expect(reviewBack()).toBeDisabled()
    expect(
      screen.getByRole("heading", { name: "Ready to complete" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    ).toBeDisabled()
    expect(
      within(screen.getByRole("region", { name: "Bill" })).getByRole("button", {
        name: /^Customer/,
      })
    ).toBeDisabled()
    expect(
      screen.getByRole("region", { name: "Check before saving" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Complete sale" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(2)
    expect(commands[1]).toEqual(commands[0])
  })
})
