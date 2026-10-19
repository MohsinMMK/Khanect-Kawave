import { partyNameLabel } from "@/lib/party-profile"
import { useState } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { PartyEntityFields, type PartyEntityType } from "./party-entity-fields"

function Choice({ initial = "person" }: { initial?: PartyEntityType }) {
  const [value, setValue] = useState<PartyEntityType>(initial)
  return (
    <PartyEntityFields idPrefix="buyer" value={value} onChange={setValue} />
  )
}

describe("explicit party entity choice", () => {
  it("retains unknown legacy classification until an explicit choice", async () => {
    const changed = vi.fn()
    render(
      <PartyEntityFields idPrefix="legacy" value="unknown" onChange={changed} />
    )
    expect(
      screen.getByRole("radiogroup", { name: "Person or company" })
    ).toHaveAccessibleDescription(
      "Not classified. Choose a type when you know who the buyer is."
    )
    expect(screen.getByRole("radio", { name: "Person" })).not.toBeChecked()
    expect(screen.getByRole("radio", { name: "Company" })).not.toBeChecked()
    expect(changed).not.toHaveBeenCalled()
    await userEvent
      .setup()
      .click(screen.getByRole("radio", { name: "Company" }))
    expect(changed).toHaveBeenCalledWith("company")
  })

  it("uses the installed keyboard selection and keeps focus on the chosen option", async () => {
    const user = userEvent.setup()
    render(<Choice />)
    await user.tab()
    expect(screen.getByRole("radio", { name: "Person" })).toHaveFocus()
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("radio", { name: "Company" })).toHaveFocus()
    expect(screen.getByRole("radio", { name: "Company" })).toBeChecked()
    expect(screen.getByRole("radiogroup")).toHaveAccessibleDescription(
      "The company is the buyer. Its contact person is recorded separately."
    )
  })

  it("prevents classification changes while pending and labels each buyer type without consulting quantity", async () => {
    const changed = vi.fn()
    render(
      <PartyEntityFields
        idPrefix="pending"
        value="company"
        onChange={changed}
        disabled
      />
    )
    const person = screen.getByRole("radio", { name: "Person" })
    expect(person).toHaveAttribute("aria-disabled", "true")
    await userEvent.setup().click(person)
    expect(changed).not.toHaveBeenCalled()

    cleanup()
    for (const [type, label] of [
      ["person", "Person name"],
      ["company", "Company name"],
      ["unknown", "Name"],
    ] as const)
      expect(partyNameLabel(type)).toBe(label)
  })
})
