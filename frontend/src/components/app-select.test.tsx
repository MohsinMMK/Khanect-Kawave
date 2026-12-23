import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { AppSelect } from "./app-select"
import { Field, FieldLabel } from "@/components/ui/field"

function ControlledSelect() {
  const [value, setValue] = useState("")
  return (
    <Field>
      <FieldLabel htmlFor="period-select">Period</FieldLabel>
      <AppSelect
        id="period-select"
        value={value}
        onChange={setValue}
        placeholder="Open period"
        options={[
          {
            value: "e577ccb4-398c-4c18-8f9b-2f0c32ab30b4",
            label: "QA September 2026",
          },
        ]}
      />
    </Field>
  )
}

function ClearableSelect() {
  const [value, setValue] = useState("group-1")
  return (
    <Field>
      <FieldLabel htmlFor="group-select">Customer group</FieldLabel>
      <AppSelect
        id="group-select"
        value={value}
        onChange={setValue}
        placeholder="Default pricing"
        clearLabel="Default pricing"
        options={[{ value: "group-1", label: "VIP" }]}
      />
      <output>{value || "cleared"}</output>
    </Field>
  )
}

describe("AppSelect", () => {
  it("closed trigger shows selected label not UUID", async () => {
    const user = userEvent.setup()
    render(<ControlledSelect />)
    const trigger = screen.getByLabelText("Period")
    await user.click(trigger)
    await user.click(
      await screen.findByRole("option", { name: "QA September 2026" })
    )
    expect(trigger).toHaveTextContent("QA September 2026")
    expect(trigger).not.toHaveTextContent(
      "e577ccb4-398c-4c18-8f9b-2f0c32ab30b4"
    )
  })

  it("can explicitly clear an existing optional assignment", async () => {
    const user = userEvent.setup()
    render(<ClearableSelect />)
    await user.click(screen.getByLabelText("Customer group"))
    await user.click(
      await screen.findByRole("option", { name: "Default pricing" })
    )
    expect(screen.getByText("cleared")).toBeInTheDocument()
  })

  it("shows the placeholder, not the raw id, for a value no choice carries", () => {
    render(
      <AppSelect
        id="stale"
        value="e577ccb4-398c-4c18-8f9b-2f0c32ab30b4"
        onChange={() => undefined}
        placeholder="Choose a period"
        options={[{ value: "other", label: "Other" }]}
        aria-label="Period"
      />
    )
    expect(screen.getByLabelText("Period")).toHaveTextContent("Choose a period")
    expect(screen.getByLabelText("Period")).not.toHaveTextContent("e577ccb4")
  })

  it("drops a chosen value that leaves the list, but keeps one nobody touched", async () => {
    const user = userEvent.setup()
    const options = [
      { value: "sale-1", label: "SI-1" },
      { value: "sale-2", label: "SI-2" },
    ]
    const select = (onChange: () => void, shown: typeof options) => (
      <AppSelect
        id="sale"
        value="sale-1"
        onChange={onChange}
        placeholder="Not applied"
        options={shown}
        aria-label="Sale"
      />
    )
    const untouched = vi.fn()
    const stored = render(select(untouched, options))
    stored.rerender(select(untouched, options.slice(1)))
    expect(untouched).not.toHaveBeenCalled()
    stored.unmount()

    const onChange = vi.fn()
    const { rerender } = render(select(onChange, options))
    await user.click(screen.getByLabelText("Sale"))
    await user.click(await screen.findByRole("option", { name: "SI-1" }))
    onChange.mockClear()
    rerender(select(onChange, options.slice(1)))
    rerender(select(onChange, options.slice(1)))
    expect(onChange).toHaveBeenCalledExactlyOnceWith("")
  })

  it("keeps text direction on the field and its list, and locks inside a disabled fieldset", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(
      <AppSelect
        id="till"
        dir="ltr"
        value=""
        onChange={onChange}
        placeholder="Choose an open till"
        options={[{ value: "till-a", label: "Opened 15 Jan 2026, 11:00" }]}
      />
    )
    const trigger = screen.getByRole("combobox")
    expect(trigger).toHaveAttribute("dir", "ltr")
    await user.click(trigger)
    const option = await screen.findByRole("option")
    expect(option.closest("[data-slot='select-popup']")).toHaveAttribute(
      "dir",
      "ltr"
    )
    await user.click(option)
    expect(onChange).toHaveBeenCalledExactlyOnceWith("till-a")

    onChange.mockClear()
    rerender(
      <fieldset disabled>
        <AppSelect
          id="till"
          value=""
          onChange={onChange}
          placeholder="Choose an open till"
          options={[{ value: "till-a", label: "Opened 15 Jan 2026, 11:00" }]}
        />
      </fieldset>
    )
    await user.click(screen.getByRole("combobox"))
    expect(screen.queryByRole("option")).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("read-only keeps the shown choice and the focus, and takes no other", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(
      <AppSelect
        id="saving"
        value="a"
        onChange={onChange}
        placeholder="Choose"
        readOnly
        aria-busy
        aria-label="Status"
        options={[
          { value: "a", label: "Active" },
          { value: "b", label: "Archived" },
        ]}
      />
    )
    const trigger = screen.getByRole("combobox", { name: "Status" })
    expect(trigger).toHaveAttribute("aria-readonly", "true")
    expect(trigger).toHaveAttribute("aria-busy", "true")
    expect(trigger).not.toBeDisabled()
    await user.click(trigger)
    await user.click(await screen.findByRole("option", { name: "Archived" }))
    expect(onChange).not.toHaveBeenCalled()
    expect(trigger).toHaveTextContent("Active")
  })
})
