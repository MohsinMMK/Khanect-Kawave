import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vite-plus/test"

import { CodeField } from "./profile-two-factor"

function Harness({
  allowRecovery,
  disabled = false,
  problem = null,
  onChange,
}: {
  allowRecovery: boolean
  disabled?: boolean
  problem?: string | null
  onChange?: (value: string) => void
}) {
  const [value, setValue] = useState("")
  return (
    <CodeField
      id="code"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
      problem={problem}
      allowRecovery={allowRecovery}
      disabled={disabled}
    />
  )
}

describe("two-factor code field", () => {
  it("takes a six-digit code in one box per digit and accepts a paste", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness allowRecovery={false} onChange={onChange} />)
    const first = screen.getByRole("textbox", { name: "6-digit code" })
    expect(screen.getAllByRole("textbox")).toHaveLength(6)
    await user.click(first)
    await user.paste("123456")
    expect(onChange).toHaveBeenLastCalledWith("123456")
    expect(
      screen
        .getAllByRole("textbox")
        .map((box) => (box as HTMLInputElement).value)
    ).toEqual(["1", "2", "3", "4", "5", "6"])
  })

  it("keeps only digits and no more than six", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness allowRecovery={false} onChange={onChange} />)
    await user.click(screen.getByRole("textbox", { name: "6-digit code" }))
    await user.paste("12ab34567890")
    expect(onChange).toHaveBeenLastCalledWith("123456")
  })

  it("marks every box invalid and shows the problem", () => {
    render(<Harness allowRecovery={false} problem="That code did not work." />)
    expect(screen.getByText("That code did not work.")).toBeInTheDocument()
    for (const box of screen.getAllByRole("textbox"))
      expect(box).toHaveAttribute("aria-invalid", "true")
  })

  it("stays read-only, not disabled, while a code is checked", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness allowRecovery={false} disabled onChange={onChange} />)
    const first = screen.getByRole("textbox", { name: "6-digit code" })
    expect(first).not.toBeDisabled()
    expect(first).toHaveAttribute("readonly")
    await user.click(first)
    await user.keyboard("1")
    expect(onChange).not.toHaveBeenCalled()
  })

  it("keeps one text field where a recovery code is also accepted", async () => {
    const user = userEvent.setup()
    render(<Harness allowRecovery />)
    const field = screen.getByLabelText("6-digit code or recovery code")
    expect(screen.getAllByRole("textbox")).toHaveLength(1)
    await user.type(field, "aaaa-bbbb")
    expect(field).toHaveValue("aaaa-bbbb")
  })
})
