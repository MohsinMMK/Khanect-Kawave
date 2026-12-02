import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import type { CartLine } from "./sale-lines"
import { SaleSplitBill } from "./sale-split-bill"

function item(key: string, label: string, unitPrice: string): CartLine {
  return {
    key,
    kind: "service",
    service_id: `service-${key}`,
    label,
    unit_price: unitPrice,
    price_source: {
      price: unitPrice,
      source_type: "base",
      source_label: "Base price",
      price_group_id: null,
    },
    price_overridden: false,
    price_needs_confirmation: false,
  }
}

describe("SaleSplitBill", () => {
  it("fills the next payment with an even share or one guest's items", async () => {
    const onUse = vi.fn()
    render(
      <SaleSplitBill
        amountDue="30.00"
        remaining="30.00"
        lines={[item("a", "Latte", "10.00"), item("b", "Cake", "20.00")]}
        guests={3}
        onUse={onUse}
        disabled={false}
      />
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Split the bill" }))

    expect(screen.getByLabelText("Ways")).toHaveValue("3")
    expect(screen.getByText("Share 1 of 3")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: /Use .*10\.00 for the next payment/ })
    )
    expect(onUse).toHaveBeenLastCalledWith("10.00")
    await user.clear(screen.getByLabelText("Ways"))
    await user.type(screen.getByLabelText("Ways"), "1")
    expect(screen.getByText("Use 2 to 20.")).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "By item" }))
    expect(screen.getByText("Tick what this guest had.")).toBeInTheDocument()
    await user.click(screen.getByRole("checkbox", { name: "Latte" }))
    await user.click(
      screen.getByRole("button", { name: /Use .*10\.00 for the next payment/ })
    )
    expect(onUse).toHaveBeenLastCalledWith("10.00")
    expect(screen.getByRole("checkbox", { name: "Latte" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getByText("Paid")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Start over" }))
    expect(screen.getByRole("checkbox", { name: "Latte" })).not.toHaveAttribute(
      "aria-disabled"
    )
  })
})
