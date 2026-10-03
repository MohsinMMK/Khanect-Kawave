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

it("reveals company identity while keeping an empty person profile compact", () => {
  const changed = () => {}
  const view = render(
    <PartyProfileFields
      idPrefix="person"
      value={emptyPartyProfile}
      onChange={changed}
      entityType="person"
    />
  )
  expect(screen.getByLabelText("Address (optional)")).toBeInTheDocument()
  expect(
    screen.queryByLabelText("Legal name (optional)")
  ).not.toBeInTheDocument()
  expect(
    screen.queryByLabelText("Contact name (optional)")
  ).not.toBeInTheDocument()
  view.rerender(
    <PartyProfileFields
      idPrefix="company"
      value={emptyPartyProfile}
      onChange={changed}
      entityType="company"
    />
  )
  expect(screen.getByLabelText("Legal name (optional)")).not.toBeRequired()
  expect(screen.getByLabelText("Contact person (optional)")).not.toBeRequired()
})

it("labels contact facts separately with visible optional validation and pending locks", () => {
  render(<Profile />)
  const email = screen.getByLabelText("Contact email (optional)")
  const title = screen.getByLabelText("Contact job title (optional)")
  expect(email).toHaveAttribute("type", "email")
  expect(email).not.toBeRequired()
  expect(title).not.toBeRequired()
  fireEvent.change(email, { target: { value: "not-an-address" } })
  expect(email).toHaveAttribute("aria-invalid", "true")
  expect(email).toHaveAccessibleDescription(
    /primary party email.*Enter a contact email/
  )
  fireEvent.change(title, { target: { value: "😀".repeat(201) } })
  expect(title).toHaveAccessibleDescription(
    /does not grant app access.*at most 200 characters/
  )
})

it("keeps existing contact facts visible for a person and disables them while saving", () => {
  render(
    <PartyProfileFields
      idPrefix="saved"
      entityType="person"
      disabled
      value={{
        ...emptyPartyProfile,
        contact_email: "buyer@example.invalid",
        contact_role: "Buyer",
      }}
      onChange={() => {}}
    />
  )
  expect(screen.getByLabelText("Contact email (optional)")).toHaveValue(
    "buyer@example.invalid"
  )
  expect(screen.getByLabelText("Contact job title (optional)")).toHaveValue(
    "Buyer"
  )
  expect(screen.getByLabelText("Contact email (optional)")).toBeDisabled()
  expect(screen.getByLabelText("Contact job title (optional)")).toBeDisabled()
})
