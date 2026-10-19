import { useState } from "react"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { AccountHelp, AccountPasswordInput } from "./account-fields"

function PasswordExample() {
  const [visible, setVisible] = useState(false)
  return (
    <>
      <label htmlFor="password-example">Password</label>
      <AccountPasswordInput
        id="password-example"
        autoComplete="current-password"
        visible={visible}
        onVisibilityChange={setVisible}
      />
    </>
  )
}

describe("Account field controls", () => {
  it("reveals help on hover, focus and click without submitting, and toggles password visibility without changing the value", async () => {
    const user = userEvent.setup()
    let submitted = false
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submitted = true
        }}
      >
        <AccountHelp label="About invitations">
          Ask your business owner.
        </AccountHelp>
        <input aria-label="Next field" />
      </form>
    )
    const help = screen.getByRole("button", { name: "About invitations" })
    await user.hover(help)
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Ask your business owner."
    )
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument()
    )
    await user.unhover(help)
    await user.tab()
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Ask your business owner."
    )
    await user.tab()
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "About invitations" }))
    expect(await screen.findByRole("tooltip")).toBeVisible()
    expect(submitted).toBe(false)

    cleanup()
    render(<PasswordExample />)
    await user.type(screen.getByLabelText("Password"), "Sample-password-2026!")
    await user.click(screen.getByRole("button", { name: "Show password" }))
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text")
    expect(
      screen.getByRole("button", { name: "Hide password" })
    ).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "Hide password" }))
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "type",
      "password"
    )
    expect(screen.getByLabelText("Password")).toHaveValue(
      "Sample-password-2026!"
    )
  })
})
