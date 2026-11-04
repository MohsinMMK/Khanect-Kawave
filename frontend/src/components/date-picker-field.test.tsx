import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { DatePickerField } from "./date-picker-field"

import { formatDateOnly, parseDateOnly } from "@/lib/date-only"

describe("date-only picker helpers", () => {
  it("round-trips a local calendar date without UTC conversion and rejects invalid dates", () => {
    const parsed = parseDateOnly("2026-09-01")

    expect(parsed).toBeDefined()
    expect(parsed?.getHours()).toBe(12)
    expect(formatDateOnly(parsed!)).toBe("2026-09-01")
    // Invalid calendar dates are rejected.
    expect(parseDateOnly("2026-02-30")).toBeUndefined()
    expect(parseDateOnly("01-09-2026")).toBeUndefined()
  })
})

describe("date-only picker interaction", () => {
  it("keeps a pressed day selectable across a parent update", async () => {
    const onChange = vi.fn()
    const picker = (description: string) => (
      <DatePickerField
        id="due-date"
        label="Due date"
        value=""
        minDate="2026-10-08"
        aria-describedby={description}
        onChange={onChange}
      />
    )
    const user = userEvent.setup()
    const { rerender } = render(picker("saving"))
    const trigger = screen.getByRole("button", { name: "Due date" })
    await user.click(trigger)
    const calendar = await screen.findByRole("grid")
    expect(
      within(calendar).getByRole("button", { name: /October 7(th)?, 2026/ })
    ).toBeDisabled()
    const day = within(calendar).getByRole("button", {
      name: /October 20(th)?, 2026/,
    })
    await user.pointer({ keys: "[MouseLeft>]", target: day })
    // Background status updates can arrive while a pointer is held down.
    rerender(picker("saved"))
    const currentDay = screen.getByRole("button", {
      name: /October 20(th)?, 2026/,
    })
    await user.pointer({ keys: "[/MouseLeft]", target: currentDay })

    expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-10-20")
    expect(currentDay).toBe(day)
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("names itself for a visible row label and stays locked inside a disabled fieldset", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(
      <fieldset disabled>
        <label htmlFor="expiry">Expiry date</label>
        <DatePickerField
          id="expiry"
          label="Expiry date"
          externalLabel
          value="2026-10-20"
          onChange={onChange}
        />
      </fieldset>
    )
    const trigger = screen.getByLabelText("Expiry date")
    expect(trigger).toBeDisabled()
    // One label names it, not the row's and a second hidden one.
    expect(screen.getAllByText("Expiry date")).toHaveLength(1)
    await user.click(trigger)
    expect(screen.queryByRole("grid")).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
})
