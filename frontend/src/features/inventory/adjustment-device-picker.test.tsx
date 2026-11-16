import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DeviceView } from "@/lib/types"
import { AdjustmentDevicePicker } from "./adjustment-device-picker"

const apiMock = vi.hoisted(() => ({
  fetchAllDevices: vi.fn(),
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchAllDevices: apiMock.fetchAllDevices,
}))

afterEach(() => {
  cleanup()
  apiMock.fetchAllDevices.mockReset()
})

function device(id: string, status: string, imei: string): DeviceView {
  return {
    id,
    variant_id: "variant-phone",
    status,
    location_id: "loc-main",
    identifiers: [{ id: `i-${id}`, identifier_type: "imei", value: imei }],
  } as unknown as DeviceView
}

describe("AdjustmentDevicePicker", () => {
  it("offers only devices the server can correct", async () => {
    apiMock.fetchAllDevices.mockResolvedValue({
      devices: [
        device("dev-1", "available", "490154203237518"),
        device("dev-2", "return_hold", "356938035643809"),
        device("dev-3", "sold", "353918058393742"),
        device("dev-4", "in_transit", "352099001761481"),
      ],
      complete: true,
    })
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdjustmentDevicePicker
          id="device-1"
          label="Device row 1"
          variantId="variant-phone"
          locationId="loc-main"
          value=""
          onChange={() => undefined}
        />
      </QueryClientProvider>
    )
    expect(
      await screen.findByPlaceholderText("Choose device")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "Device row 1" }))
    expect(
      await screen.findByRole("option", { name: "490154203237518" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("option", {
        name: "356938035643809 · Awaiting inspection",
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /353918058393742/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /352099001761481/ })
    ).not.toBeInTheDocument()
  })
})
