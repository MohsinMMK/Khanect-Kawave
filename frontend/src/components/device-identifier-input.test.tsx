import { useState } from "react"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { toast } from "@/lib/toast"

import {
  DeviceIdentifierInput,
  DeviceIdentifierValue,
} from "./device-identifier-input"

vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onScan,
    onLabel,
    onOpenChange,
  }: {
    onScan: (value: string) => void
    onLabel?: (codes: { kind: string; value: string }[]) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        if (onLabel) onLabel([{ kind: "imei", value: "490154203237518" }])
        else onScan(" 001234567890123 ")
        onOpenChange(false)
      }}
    >
      {onLabel ? "Read test box label" : "Capture test barcode"}
    </button>
  ),
}))

function Intake({ onSubmit = vi.fn() }: { onSubmit?: () => void }) {
  const [value, setValue] = useState("")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <label htmlFor="imei">IMEI 1</label>
      <DeviceIdentifierInput
        id="imei"
        label="IMEI 1"
        kind="imei"
        value={value}
        onChange={setValue}
      />
      <button type="submit">Post purchase</button>
    </form>
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe("device identifier entry", () => {
  it("accepts a scanner's typing and Enter without posting the purchase", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<Intake onSubmit={onSubmit} />)
    await user.type(screen.getByLabelText("IMEI 1"), "001234567890123{Enter}")
    expect(screen.getByLabelText("IMEI 1")).toHaveValue("001234567890123")
    expect(onSubmit).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Post purchase" }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it("replaces the number when another code is scanned into the same field", async () => {
    const user = userEvent.setup()
    render(<Intake />)
    const field = screen.getByLabelText("IMEI 1")
    await user.type(field, "490154203237518{Enter}")
    await user.keyboard("356938035643809{Enter}")
    expect(field).toHaveValue("356938035643809")
  })

  it("replaces the saved number when a scan follows a click into the field", async () => {
    const user = userEvent.setup()
    render(<Intake />)
    const field = screen.getByLabelText<HTMLInputElement>("IMEI 1")
    await user.type(field, "490154203237518")
    await user.click(screen.getByRole("button", { name: "Copy IMEI 1" }))
    await user.click(field)
    await waitFor(() => expect(field.selectionStart).toBe(0))
    await user.keyboard("356938035643809{Enter}")
    expect(field).toHaveValue("356938035643809")
  })

  it("fills a camera capture without posting and retains leading zeros", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<Intake onSubmit={onSubmit} />)
    await user.click(
      screen.getByRole("button", { name: "Scan IMEI 1 with camera" })
    )
    await user.click(
      screen.getByRole("button", { name: "Capture test barcode" })
    )
    expect(screen.getByLabelText("IMEI 1")).toHaveValue("001234567890123")
    expect(
      screen.queryByRole("button", { name: "Capture test barcode" })
    ).not.toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("hands a whole box label to the form instead of one code", async () => {
    const user = userEvent.setup()
    const onLabel = vi.fn()
    const onChange = vi.fn()
    render(
      <>
        <label htmlFor="imei">IMEI 1</label>
        <DeviceIdentifierInput
          id="imei"
          label="IMEI 1"
          kind="imei"
          value=""
          onChange={onChange}
          onLabel={onLabel}
        />
      </>
    )
    await user.click(
      screen.getByRole("button", { name: "Scan IMEI 1 with camera" })
    )
    await user.click(
      screen.getByRole("button", { name: "Read test box label" })
    )
    expect(onLabel).toHaveBeenCalledWith([
      { kind: "imei", value: "490154203237518" },
    ])
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText("IMEI 1")).toHaveFocus()
  })

  it("pastes and copies only the identifier so it can be used in another cell", async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, "readText").mockResolvedValue(
      " 001234567890123\n"
    )
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue()
    render(<Intake />)
    expect(screen.getByRole("button", { name: "Copy IMEI 1" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Paste IMEI 1" }))
    await waitFor(() =>
      expect(screen.getByLabelText("IMEI 1")).toHaveValue("001234567890123")
    )
    await user.click(screen.getByRole("button", { name: "Copy IMEI 1" }))
    expect(write).toHaveBeenCalledWith("001234567890123")
  })

  it("keeps the entered number when clipboard access is denied, allows manual paste and copies a saved number without its label", async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, "readText").mockRejectedValue(
      new DOMException("Denied", "NotAllowedError")
    )
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    render(<Intake />)
    await user.type(screen.getByLabelText("IMEI 1"), "001234567890123")
    await user.click(screen.getByRole("button", { name: "Paste IMEI 1" }))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("keyboard or touch menu")
      )
    )
    expect(screen.getByLabelText("IMEI 1")).toHaveValue("001234567890123")
    expect(screen.getByLabelText("IMEI 1")).not.toHaveAttribute("readonly")

    cleanup()
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue()
    render(<DeviceIdentifierValue value="001234567890123" label="IMEI 2" />)
    await user.click(screen.getByRole("button", { name: "Copy IMEI 2" }))
    expect(write).toHaveBeenCalledWith("001234567890123")
  })
})
