import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SwitchShopDialog } from "./business-switcher"

const switchBusiness = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
      identity: { kind: "managed" },
      current_business: { business_id: "b-1", display_name: "Doha Mobile" },
    },
    switchBusiness,
    switchError: null,
  }),
}))
vi.mock("@/components/business-choices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./business-choices")>()),
  useBusinessChoices: () => ({
    isPending: false,
    isError: false,
    data: {
      businesses: [
        { business_id: "b-1", display_name: "Doha Mobile", role: "admin" },
        {
          business_id: "b-2",
          display_name: "Al Wakra Branch",
          role: "cashier",
          suspended: true,
        },
        {
          business_id: "b-3",
          display_name: "Lusail Shop",
          role: "admin",
          access_pending: true,
        },
      ],
    },
  }),
}))

afterEach(cleanup)

describe("SwitchShopDialog", () => {
  it("marks paused and waiting shops, and will not open a paused one", async () => {
    const user = userEvent.setup()
    render(<SwitchShopDialog businessId="b-2" onClose={vi.fn()} />)
    // The picked shop shows in the closed select; the list marks each one.
    const select = screen.getByRole("combobox")
    expect(select).toHaveTextContent("Al Wakra Branch · Cashier · Paused")
    await user.click(select)
    const paused = await screen.findByRole("option", {
      name: /Al Wakra Branch/,
    })
    expect(paused).toHaveTextContent("Cashier · Paused")
    expect(paused).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.getByRole("option", { name: /Lusail Shop/ })
    ).toHaveTextContent("Owner · Waiting")
    // Picked from the menu, the paused shop says why it cannot open.
    expect(
      screen.getByText("This shop is paused. Contact Kawave.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open selected shop" })
    ).toBeDisabled()
    expect(switchBusiness).not.toHaveBeenCalled()
  })
})
