import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import { describe, expect, it, vi } from "vite-plus/test"

import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type { CashSessionView } from "@/lib/types"

import { CheckoutAmountStep } from "./checkout-amount-step"

vi.mock("./sale-customer-balance", () => ({
  SaleCustomerBalance: () => "Owes nothing",
}))

const openTill: CashSessionView = {
  id: "open-till",
  status: "open",
  opened_by_user_id: "owner",
  opened_at: "2026-10-09T22:50:43Z",
  closed_at: null,
  opening_cash: "100.00",
  counted_cash: null,
  expected_cash: null,
  variance_amount: null,
  notes: "",
}

function show(props: Partial<ComponentProps<typeof CheckoutAmountStep>> = {}) {
  const all: ComponentProps<typeof CheckoutAmountStep> = {
    settlement: EMPTY_SETTLEMENT,
    onSettlementChange: vi.fn(),
    sessions: [openTill],
    requireTillSelection: false,
    appliedPayments: [],
    onRemovePayment: vi.fn(),
    creditReason: null,
    method: "cash",
    onPayAnotherWay: vi.fn(),
    amount: "224.00",
    amountEditable: false,
    onAmountChange: vi.fn(),
    remaining: "224.00",
    received: "",
    onReceivedChange: vi.fn(),
    partyId: "",
    customerName: undefined,
    onChooseCustomer: vi.fn(),
    ...props,
  }
  return { ...render(<CheckoutAmountStep {...all} />), props: all }
}

describe("CheckoutAmountStep", () => {
  it("shows the till of cash already taken, whatever comes next", async () => {
    for (const method of ["card", "bank"] as const) {
      const settlement = {
        ...EMPTY_SETTLEMENT,
        cash: "20.00",
        cash_session_id: "closed-till",
      }
      const { props, unmount } = show({
        settlement,
        appliedPayments: [{ id: 1, method: "cash", amount: "20.00" }],
        method,
        amount: "10.00",
        amountEditable: true,
        remaining: "10.00",
        requireTillSelection: true,
      })
      const user = userEvent.setup()
      await user.click(screen.getByRole("combobox", { name: "Till" }))
      await user.click(
        await screen.findByRole("option", {
          name: "Till opened 10 Oct 2026, 01:50",
        })
      )
      expect(props.onSettlementChange).toHaveBeenCalledWith({
        ...settlement,
        cash_session_id: "open-till",
      })
      expect(screen.queryByLabelText("Cash given")).not.toBeInTheDocument()
      unmount()
    }
  })

  it("offers the exact amount and the notes that cover it", async () => {
    const { props } = show()
    const quick = screen.getByRole("group", { name: "Quick cash" })
    await userEvent.click(within(quick).getByRole("button", { name: "Exact" }))
    expect(props.onReceivedChange).toHaveBeenLastCalledWith("224.00")
    const buttons = within(quick).getAllByRole("button")
    expect(buttons.length).toBeGreaterThan(1)
    expect(buttons.every((button) => button.ariaPressed === "false")).toBe(true)
  })

  it("marks the chosen amount and tells the change", () => {
    show({ received: "224" })
    expect(screen.getByRole("button", { name: "Exact" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText("Change to give")).toBeInTheDocument()
  })

  it("says how much cash is still needed", () => {
    show({ received: "200" })
    expect(screen.getByText("Still needed")).toBeInTheDocument()
    expect(screen.queryByText("Change to give")).not.toBeInTheDocument()
  })

  it("asks for the card's slip reference and never shows it as wrong first", () => {
    show({ method: "card" })
    expect(screen.getByLabelText("Terminal reference")).not.toHaveAttribute(
      "aria-invalid"
    )
    expect(screen.getByText("Never enter a card number.")).toBeInTheDocument()
  })

  it("asks for a customer before putting a sale on account", async () => {
    const { props } = show({ method: "on_account" })
    await userEvent.click(
      screen.getByRole("button", { name: "Choose customer" })
    )
    expect(props.onChooseCustomer).toHaveBeenCalled()
  })
})
