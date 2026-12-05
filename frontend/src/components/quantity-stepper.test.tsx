import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { CountStepper } from "./quantity-stepper"

afterEach(cleanup)

describe("CountStepper", () => {
  it("turns off only + for a sold-out item, so it can still be lowered", async () => {
    const onStep = vi.fn()
    render(
      <CountStepper label="Clear case" count="2" onStep={onStep} addDisabled />
    )
    const [down, up] = screen.getAllByRole("button")
    expect(up).toBeDisabled()
    expect(down).toBeEnabled()
    await userEvent.setup().click(down)
    expect(onStep).toHaveBeenCalledWith(-1)
  })
})
