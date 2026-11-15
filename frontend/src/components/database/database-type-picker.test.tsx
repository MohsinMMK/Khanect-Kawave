import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { BUILT_IN_TYPES } from "@/lib/custom-properties"

import { PropertyTypePicker } from "./database-type-picker"

afterEach(cleanup)

describe("PropertyTypePicker", () => {
  it("shows every type under its group and chooses one with a press", async () => {
    const user = userEvent.setup()
    const onChoose = vi.fn()
    render(<PropertyTypePicker disabled={false} onChoose={onChoose} />)

    for (const group of ["Basic", "Choice", "Contact", "Advanced"])
      expect(screen.getByText(group)).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Email" }))
    expect(onChoose).toHaveBeenCalledWith("email")
  })

  it("offers a built-in column only the types it may take", () => {
    render(
      <PropertyTypePicker
        current="select"
        types={BUILT_IN_TYPES}
        disabled={false}
        onChoose={vi.fn()}
      />
    )
    expect(screen.queryByRole("button", { name: "Linked record" })).toBeNull()
    expect(screen.queryByText("Advanced")).toBeNull()
    expect(
      screen
        .getByRole("button", { name: "Select" })
        .getAttribute("aria-pressed")
    ).toBe("true")
  })
})
