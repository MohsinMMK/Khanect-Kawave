import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { CheckForm } from "./check-form"

describe("CheckForm", () => {
  it("shows validation errors and does not claim persistence", async () => {
    const user = userEvent.setup()
    render(<CheckForm />)

    await user.click(screen.getByRole("button", { name: "Validate locally" }))

    expect(await screen.findByText("Item code is required")).toBeInTheDocument()
    expect(screen.getByText("Name is required")).toBeInTheDocument()
    expect(
      screen.getByText(/Nothing is written to the API or a database/i)
    ).toBeInTheDocument()
  })

  it("accepts valid local values without saving", async () => {
    const user = userEvent.setup()
    render(<CheckForm />)

    await user.type(screen.getByLabelText("Item code"), "DEMO-1")
    await user.type(screen.getByLabelText("Name"), "Sample")
    await user.click(screen.getByRole("button", { name: "Validate locally" }))

    expect(
      await screen.findByText(/persisted=false. Not saved/i)
    ).toBeInTheDocument()
  })
})
