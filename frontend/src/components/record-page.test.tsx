import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { RecordPage } from "./record-page"

describe("RecordPage", () => {
  it("goes back from the header band", async () => {
    const onBack = vi.fn()
    render(
      <RecordPage label="Transfer" onBack={onBack}>
        <p>Details</p>
      </RecordPage>
    )
    await userEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it("holds Back while a save is in flight", async () => {
    const onBack = vi.fn()
    render(
      <RecordPage label="Transfer" onBack={onBack} backDisabled>
        <p>Details</p>
      </RecordPage>
    )
    const back = screen.getByRole("button", { name: "Back" })
    expect(back).toBeDisabled()
    await userEvent.click(back)
    expect(onBack).not.toHaveBeenCalled()
  })
})
