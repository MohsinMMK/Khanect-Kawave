import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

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
  it("associates programmatic label via id", () => {
    render(
      <Field>
        <FieldLabel htmlFor="party-select">Party</FieldLabel>
        <AppSelect
          id="party-select"
          value=""
          onChange={() => undefined}
          placeholder="Party"
          options={[{ value: "p1", label: "Acme" }]}
        />
      </Field>
    )
    expect(screen.getByLabelText("Party")).toBeInTheDocument()
  })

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
})
