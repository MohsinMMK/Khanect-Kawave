import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { SearchField } from "./search-field"

function SearchExample({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState("Phone")
  const [cleared, setCleared] = useState(false)
  return (
    <>
      <SearchField
        aria-label="Find items"
        value={value}
        onValueChange={setValue}
        disabled={disabled}
        onClear={() => {
          setValue("")
          setCleared(true)
        }}
      />
      <p>{cleared ? "Scope reset" : value}</p>
    </>
  )
}

describe("SearchField", () => {
  it("resets caller scope and returns keyboard focus to the input after clearing", async () => {
    const user = userEvent.setup()
    render(<SearchExample />)
    const input = screen.getByRole("textbox", { name: "Find items" })
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(input).toHaveValue("")
    expect(input).toHaveFocus()
    expect(screen.getByText("Scope reset")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull()
    await user.type(input, "Accessory")
    expect(input).toHaveValue("Accessory")
    expect(screen.getByRole("button", { name: "Clear search" })).toBeEnabled()
  })

  it("locks both typing and clearing when the caller disables search", async () => {
    const user = userEvent.setup()
    render(<SearchExample disabled />)
    const clearButton = screen.getByRole("button", { name: "Clear search" })
    expect(clearButton).toBeDisabled()
    await user.click(clearButton)
    expect(screen.getByRole("textbox", { name: "Find items" })).toHaveValue(
      "Phone"
    )
    expect(screen.queryByText("Scope reset")).toBeNull()
  })
})
