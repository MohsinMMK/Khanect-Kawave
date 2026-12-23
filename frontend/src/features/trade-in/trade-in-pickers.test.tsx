import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, it, vi } from "vite-plus/test"

import { toast } from "@/lib/toast"
import type { DeviceView } from "@/lib/types"

import { TradeInDevicePicker } from "./trade-in-pickers"

const camera = vi.hoisted(() => ({ code: "" }))
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({ onScan }: { onScan: (code: string) => void }) => (
    <button type="button" onClick={() => onScan(camera.code)}>
      Camera reads
    </button>
  ),
}))

const device = {
  id: "device-1",
  variant_id: "variant-1",
  identifiers: [{ identifier_type: "serial", value: "F2LX9ABC" }],
} as unknown as DeviceView

async function scan(code: string) {
  camera.code = code
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(
    <TradeInDevicePicker
      id="picker"
      value=""
      onChange={onChange}
      devices={[device]}
      variants={[]}
      itemTitle={() => "Phone"}
    />
  )
  await user.click(
    screen.getByRole("button", { name: "Scan IMEI or serial with camera" })
  )
  await user.click(screen.getByRole("button", { name: "Camera reads" }))
  return onChange
}

beforeEach(() => vi.clearAllMocks())

it("chooses the device in stock whose number the camera reads", async () => {
  expect(await scan("f2lx9abc")).toHaveBeenCalledWith("device-1")
  expect(toast.error).not.toHaveBeenCalled()
})

it("says so when no device in stock has the scanned number", async () => {
  expect(await scan("490154203237518")).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledWith(
    "No device in stock has the number 490154203237518."
  )
})
