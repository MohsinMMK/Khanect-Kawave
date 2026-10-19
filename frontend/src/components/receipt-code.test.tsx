import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { ReceiptCode } from "./receipt-code"

describe("ReceiptCode", () => {
  it("opens an enlarged copy of the same QR, returns focus on close and supports keyboard activation and Escape in the mobile drawer", async () => {
    const user = userEvent.setup()
    render(<ReceiptCode value="PO-123" />)
    const trigger = screen.getByRole("button", {
      name: "Enlarge receipt code PO-123",
    })
    const originalPath = within(trigger)
      .getByRole("img")
      .querySelector('path[fill="#000000"]')
      ?.getAttribute("d")
    expect(originalPath).toBeTruthy()
    await user.click(trigger)
    const dialog = await screen.findByRole("dialog", {
      name: "Receipt code PO-123",
    })
    const enlarged = within(dialog).getByRole("img", {
      name: "Enlarged receipt code PO-123",
    })
    expect(
      enlarged.querySelector('path[fill="#000000"]')?.getAttribute("d")
    ).toBe(originalPath)
    await user.click(
      within(dialog).getByRole("button", { name: "Close receipt code" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(trigger).toHaveFocus()

    cleanup()
    const previousWidth = window.innerWidth
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    try {
      const user = userEvent.setup()
      render(<ReceiptCode value="PO-456" />)
      await user.tab()
      await user.keyboard("{Enter}")
      const dialog = await screen.findByRole("dialog", {
        name: "Receipt code PO-456",
      })
      expect(dialog).toHaveAttribute("data-slot", "drawer-popup")
      await user.keyboard("{Escape}")
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      )
      expect(
        screen.getByRole("button", { name: "Enlarge receipt code PO-456" })
      ).toHaveFocus()
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: previousWidth,
      })
    }
  })
})
