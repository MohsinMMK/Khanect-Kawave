import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { PhoneNumberInput } from "./phone-number-input"

function Harness({
  initial = "",
  onChange,
  disabled,
}: {
  initial?: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const [value, setValue] = useState(initial)
  return (
    <PhoneNumberInput
      aria-label="Mobile"
      value={value}
      disabled={disabled}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

describe("PhoneNumberInput", () => {
  it("starts on Qatar's code and saves the number with the chosen country's code", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const picker = screen.getByRole("combobox", { name: "Country code" })
    expect(picker).toHaveTextContent("+974")

    await user.type(screen.getByRole("textbox", { name: "Mobile" }), "55551234")
    expect(onChange).toHaveBeenLastCalledWith("+974 55551234")

    await user.click(picker)
    await user.click(await screen.findByRole("option", { name: /^India / }))
    expect(picker).toHaveTextContent("+91")
    expect(onChange).toHaveBeenLastCalledWith("+91 55551234")
  })

  it("lets the code be typed into the number when it is not listed", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const picker = screen.getByRole("combobox", { name: "Country code" })
    await user.click(picker)
    await user.click(
      await screen.findByRole("option", { name: "Other (type the code)" })
    )
    expect(picker).toHaveTextContent("Code")
    await user.type(
      screen.getByRole("textbox", { name: "Mobile" }),
      "+44 20 7946 0000"
    )
    expect(onChange).toHaveBeenLastCalledWith("+44 20 7946 0000")
  })

  it("disables the picker with the number", () => {
    render(<Harness onChange={vi.fn()} disabled />)
    expect(
      screen.getByRole("combobox", { name: "Country code" })
    ).toHaveAttribute("data-disabled")
    expect(screen.getByRole("textbox", { name: "Mobile" })).toBeDisabled()
  })
})
