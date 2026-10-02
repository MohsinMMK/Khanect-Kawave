import { useState } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { emptyPartyProfile } from "@/lib/party-profile"
import { PartyProfileFields } from "./party-profile-fields"
function Profile() {
  const [value, setValue] = useState(emptyPartyProfile)
  return (
    <PartyProfileFields idPrefix="profile" value={value} onChange={setValue} />
  )
}
describe("optional party profile fields", () => {
  it("labels optional identity inputs and connects field-specific visible validation", () => {
    render(<Profile />)
    const legalName = screen.getByLabelText("Legal name (optional)")
    expect(legalName).not.toBeRequired()
    expect(screen.getByLabelText("Contact name (optional)")).not.toBeRequired()
    expect(screen.getByLabelText("Address (optional)")).not.toBeRequired()
    fireEvent.change(legalName, { target: { value: "😀".repeat(200) } })
    expect(legalName).toHaveAttribute("aria-invalid", "false")
    fireEvent.change(legalName, { target: { value: "😀".repeat(201) } })
    expect(legalName).toHaveAttribute("aria-invalid", "true")
    expect(legalName).toHaveAccessibleDescription(
      "Legal name must be at most 200 characters."
    )
    expect(
      screen.getByText("Legal name must be at most 200 characters.")
    ).toBeInTheDocument()
  })
})
