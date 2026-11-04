import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { DateTimePickerField } from "./date-time-picker-field"
import {
  pickCalendarDateTime,
  setCalendarTime,
  shownDateTime,
} from "@/test/calendar"

function Harness({
  initial = "",
  onValue,
}: {
  initial?: string
  onValue?: (value: string) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <DateTimePickerField
      id="window-starts"
      label="Starts"
      placeholder="Not set"
      value={value}
      onChange={(next) => {
        setValue(next)
        onValue?.(next)
      }}
    />
  )
}

describe("DateTimePickerField", () => {
  it("sends the wall-clock string a datetime-local input held, with no zone", async () => {
    const onValue = vi.fn()
    const user = userEvent.setup()
    render(<Harness onValue={onValue} />)
    const trigger = screen.getByLabelText("Starts")
    expect(trigger).toHaveTextContent("Not set")
    await pickCalendarDateTime(user, trigger, "2026-10-01T23:05")
    expect(onValue).toHaveBeenLastCalledWith("2026-10-01T23:05")
    expect(trigger).toHaveTextContent(shownDateTime("2026-10-01T23:05"))
    // Moving the day keeps the time; moving the time keeps the day.
    await user.click(trigger)
    await user.click(
      await screen.findByRole("button", { name: /October 9(th)?, 2026/ })
    )
    expect(onValue).toHaveBeenLastCalledWith("2026-10-09T23:05")
    setCalendarTime("Starts", "07:30")
    expect(onValue).toHaveBeenLastCalledWith("2026-10-09T07:30")
  })

  it("uses a time set before any day, and ignores an emptied time", async () => {
    const onValue = vi.fn()
    const user = userEvent.setup()
    render(<Harness onValue={onValue} />)
    await user.click(screen.getByLabelText("Starts"))
    setCalendarTime("Starts", "06:45")
    expect(onValue).not.toHaveBeenCalled()
    await user.click(
      await screen.findByRole("button", { name: /(\w+) 15(th)?, \d{4}/ })
    )
    expect(onValue).toHaveBeenCalledTimes(1)
    expect(onValue.mock.calls[0][0]).toMatch(/^\d{4}-\d{2}-15T06:45$/)
    setCalendarTime("Starts", "")
    expect(onValue).toHaveBeenCalledTimes(1)
  })

  it("clears to an empty string and holds an existing value", async () => {
    const onValue = vi.fn()
    const user = userEvent.setup()
    render(<Harness initial="2026-10-30T23:00" onValue={onValue} />)
    const trigger = screen.getByLabelText("Starts")
    expect(trigger).toHaveTextContent(shownDateTime("2026-10-30T23:00"))
    await user.click(trigger)
    await user.click(
      await screen.findByRole("button", { name: "Clear date and time" })
    )
    expect(onValue).toHaveBeenLastCalledWith("")
    expect(trigger).toHaveTextContent("Not set")
  })

  it("names itself for a visible label and stays locked inside a disabled fieldset", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(
      <fieldset disabled>
        <label htmlFor="expires">Link expires (Qatar time)</label>
        <DateTimePickerField
          id="expires"
          label="Link expires (Qatar time)"
          externalLabel
          value=""
          onChange={onChange}
        />
      </fieldset>
    )
    const trigger = screen.getByLabelText("Link expires (Qatar time)")
    expect(trigger).toBeDisabled()
    await user.click(trigger)
    expect(screen.queryByRole("grid")).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
})
