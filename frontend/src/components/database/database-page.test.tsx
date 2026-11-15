import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DatabasePeek } from "./database-page"

afterEach(cleanup)

function renderPeek(props: {
  closeDisabled?: boolean
  dirty?: boolean
  onClose?: () => void
  onSwitch?: (id: string) => void
}) {
  return render(
    <DatabasePeek
      label="April, period page"
      noun="period"
      ids={["a", "b", "c"]}
      currentId="b"
      onSwitch={props.onSwitch ?? vi.fn()}
      onClose={props.onClose ?? vi.fn()}
      closeDisabled={props.closeDisabled}
      dirty={props.dirty}
    >
      <p>Body</p>
    </DatabasePeek>
  )
}

describe("DatabasePeek closeDisabled", () => {
  it("closes with Close and Escape by default", async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderPeek({ onClose })
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it("disables Close and ignores Escape while a save runs", async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onSwitch = vi.fn()
    renderPeek({ onClose, onSwitch, closeDisabled: true, dirty: true })
    const close = screen.getByRole("button", { name: "Close" })
    expect(close).toBeDisabled()
    await user.click(close)
    await user.keyboard("{Escape}")
    expect(onClose).not.toHaveBeenCalled()
    // The discard question never opens either.
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
    // Previous and Next keep working.
    await user.click(screen.getByRole("button", { name: "Next period" }))
    expect(onSwitch).toHaveBeenCalledWith("c")
  })
})
