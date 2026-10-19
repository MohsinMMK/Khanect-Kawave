import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { CheckForm } from "./check-form"

describe("CheckForm", () => {
  it("shows validation errors, then accepts valid values without claiming persistence", async () => {
    const user = userEvent.setup()
    render(<CheckForm />)

    await user.click(screen.getByRole("button", { name: "Validate locally" }))

    expect(await screen.findByText("Item code is required")).toBeInTheDocument()
    expect(screen.getByText("Name is required")).toBeInTheDocument()
    expect(
      screen.getByText(/Nothing is written to the API or a database/i)
    ).toBeInTheDocument()

    // Valid local values are accepted without saving.
    await user.type(screen.getByLabelText("Item code"), "DEMO-1")
    await user.type(screen.getByLabelText("Name"), "Sample")
    await user.click(screen.getByRole("button", { name: "Validate locally" }))

    expect(
      await screen.findByText(/The values are valid; nothing was saved/i)
    ).toBeInTheDocument()
  })
})
