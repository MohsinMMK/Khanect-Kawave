import { useState } from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vite-plus/test"

import { BarcodeInput } from "./barcode-input"

vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onScan,
    onOpenChange,
  }: {
    onScan: (code: string) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onScan("8806095299525")
        onOpenChange(false)
      }}
    >
      Camera reads
    </button>
  ),
}))

function Form({ onSubmit }: { onSubmit: () => void }) {
  const [value, setValue] = useState("")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <BarcodeInput
        aria-label="Barcode"
        value={value}
        onValueChange={setValue}
      />
      <button>Save</button>
    </form>
  )
}

it("replaces the code at the next scan and never saves the form on a scanner's Enter", async () => {
  const onSubmit = vi.fn()
  const user = userEvent.setup()
  render(<Form onSubmit={onSubmit} />)
  const field = screen.getByRole("textbox", { name: "Barcode" })

  await user.type(field, "8806095299525{Enter}")
  expect(field).toHaveValue("8806095299525")
  await user.keyboard("036000291452{Enter}")

  expect(field).toHaveValue("036000291452")
  expect(onSubmit).not.toHaveBeenCalled()
})

it("replaces the saved code when a scan follows a click into the field", async () => {
  const user = userEvent.setup()
  render(<Form onSubmit={vi.fn()} />)
  const field = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Barcode",
  })
  await user.type(field, "8806095299525")
  await user.click(screen.getByRole("button", { name: "Save" }))

  await user.click(field)
  await waitFor(() => expect(field.selectionStart).toBe(0))
  await user.keyboard("036000291452{Enter}")

  expect(field).toHaveValue("036000291452")
})

it("takes the code the camera reads", async () => {
  const onSubmit = vi.fn()
  const user = userEvent.setup()
  render(<Form onSubmit={onSubmit} />)

  await user.click(
    screen.getByRole("button", { name: "Scan barcode with camera" })
  )
  await user.click(screen.getByRole("button", { name: "Camera reads" }))

  expect(screen.getByRole("textbox", { name: "Barcode" })).toHaveValue(
    "8806095299525"
  )
  expect(
    screen.queryByRole("button", { name: "Camera reads" })
  ).not.toBeInTheDocument()
  expect(onSubmit).not.toHaveBeenCalled()
})

it("keeps the caret in a half-typed code when the person returns to the window", async () => {
  const user = userEvent.setup()
  render(<Form onSubmit={vi.fn()} />)
  const field = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Barcode",
  })
  await user.click(field)
  await new Promise((resolve) => requestAnimationFrame(resolve))
  await user.keyboard("88060")
  // A browser gives the field its focus again without a click.
  fireEvent.blur(window)
  fireEvent.focus(field)
  await new Promise((resolve) => requestAnimationFrame(resolve))
  await user.keyboard("95299525")

  expect(field).toHaveValue("8806095299525")
})
