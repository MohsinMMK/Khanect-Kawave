import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { Invoice01Icon } from "@hugeicons/core-free-icons"

import {
  FILTER_CHIP_LIMIT,
  FilterChecks,
  FilterChoice,
  type FilterOption,
} from "./filter-fields"

type Payment = "unpaid" | "overdue" | "paid"

const PAYMENTS: readonly FilterOption<Payment>[] = [
  { value: "unpaid", label: "Unpaid", detail: 3 },
  { value: "overdue", label: "Overdue", detail: 1 },
  { value: "paid", label: "Paid", detail: 2 },
]

describe("FilterChecks", () => {
  it("names each chip with its count and keeps several choices in the listed order", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    function Checks() {
      const [value, setValue] = useState<Payment[]>([])
      return (
        <FilterChecks
          id="payment"
          icon={Invoice01Icon}
          label="Payment"
          value={value}
          options={PAYMENTS}
          onChange={(next) => {
            onChange(next)
            setValue(next)
          }}
        />
      )
    }
    render(<Checks />)

    expect(screen.getByRole("group", { name: "Payment" })).toBeInTheDocument()
    const overdue = screen.getByRole("button", { name: "Overdue 1" })
    expect(overdue).toHaveAttribute("aria-pressed", "false")

    await user.click(screen.getByRole("button", { name: "Paid 2" }))
    await user.click(overdue)
    expect(onChange).toHaveBeenLastCalledWith(["overdue", "paid"])
    expect(overdue).toHaveAttribute("aria-pressed", "true")

    // None pressed is no filter.
    await user.click(overdue)
    await user.click(screen.getByRole("button", { name: "Paid 2" }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})

describe("FilterChoice", () => {
  it("shows a few choices as chips with Any first, and Any clears the filter", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    function Choice() {
      const [value, setValue] = useState("")
      return (
        <FilterChoice
          id="payment"
          icon={Invoice01Icon}
          label="Payment"
          anyLabel="Any payment"
          value={value}
          options={PAYMENTS}
          onChange={(next) => {
            onChange(next)
            setValue(next)
          }}
        />
      )
    }
    render(<Choice />)

    const chips = screen.getAllByRole("button")
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "Any payment",
      "Unpaid",
      "Overdue",
      "Paid",
    ])
    expect(chips[0]).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("button", { name: "Paid" }))
    expect(onChange).toHaveBeenLastCalledWith("paid")
    // Pressing the chosen chip again keeps it; Any is how to clear.
    await user.click(screen.getByRole("button", { name: "Paid" }))
    expect(onChange).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Any payment" }))
    expect(onChange).toHaveBeenLastCalledWith("")
  })

  it("folds a longer list into a dropdown beside the filter's name", () => {
    const options = Array.from(
      { length: FILTER_CHIP_LIMIT + 1 },
      (_, index) => ({
        value: `type-${index}`,
        label: `Type ${index}`,
      })
    )
    render(
      <FilterChoice
        id="type"
        icon={Invoice01Icon}
        label="Type"
        anyLabel="Any type"
        value=""
        options={options}
        onChange={() => undefined}
      />
    )
    expect(screen.queryByRole("button", { name: "Type 0" })).toBeNull()
    expect(screen.getByRole("combobox", { name: "Type" })).toBeInTheDocument()
  })
})
