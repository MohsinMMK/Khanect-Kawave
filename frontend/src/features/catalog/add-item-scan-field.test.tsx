import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import type { LabelCode } from "@/lib/label-codes"
import { keys } from "@/lib/query-keys"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"
import { AddItemScanField } from "./add-item-scan-field"

const label = vi.hoisted(() => ({ codes: [] as LabelCode[] }))

vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onLabel,
    onOpenChange,
    swappable,
  }: {
    onLabel?: (codes: LabelCode[]) => void
    onOpenChange: (open: boolean) => void
    swappable?: boolean
  }) => (
    <button
      type="button"
      data-swappable={String(swappable)}
      onClick={() => {
        onLabel?.(label.codes)
        onOpenChange(false)
      }}
    >
      Read test box label
    </button>
  ),
}))

function ScanField({ onScan }: { onScan: (code: string) => void }) {
  const [value, setValue] = useState("")
  return (
    <AddItemScanField
      value={value}
      onChange={setValue}
      onScan={onScan}
      note={null}
      pending={false}
    />
  )
}

async function readLabel(codes: LabelCode[]) {
  label.codes = codes
  const onScan = vi.fn()
  const user = userEvent.setup()
  const client = new QueryClient()
  client.setQueryData(keys.settings, shopSettingsFixture())
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <ScanField onScan={onScan} />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole("button", { name: "Scan with camera" }))
  const read = screen.getByRole("button", { name: "Read test box label" })
  // Both IMEIs name the same model, so a lookup offers no swap.
  expect(read).toHaveAttribute("data-swappable", "false")
  await user.click(read)
  const filled = (screen.getByLabelText("Scan to fill") as HTMLInputElement)
    .value
  unmount()
  return { onScan, filled }
}

describe("add item scan field", () => {
  it("looks up a box label by its retail barcode, else IMEI 1, else a code that fits nothing known", async () => {
    const imei = { kind: "imei", value: "490154203237518" } as const
    const barcode = { kind: "barcode", value: "8806095299525" } as const
    const part = { kind: "part", value: "SM-S931B/DS" } as const
    const other = { kind: "other", value: "MADE-IN-VN" } as const

    // IMEI 1 comes along for when nobody knows the barcode.
    const byBarcode = await readLabel([imei, barcode, part])
    expect(byBarcode.filled).toBe("8806095299525")
    expect(byBarcode.onScan).toHaveBeenCalledWith(
      "8806095299525",
      "490154203237518"
    )

    const barcodeOnly = await readLabel([barcode, part])
    expect(barcodeOnly.onScan).toHaveBeenCalledWith("8806095299525", undefined)

    const byImei = await readLabel([imei, part])
    expect(byImei.onScan).toHaveBeenCalledWith("490154203237518", undefined)

    const byOther = await readLabel([part, other])
    expect(byOther.onScan).toHaveBeenCalledWith("MADE-IN-VN", undefined)

    const nothing = await readLabel([])
    expect(nothing.onScan).not.toHaveBeenCalled()
    expect(nothing.filled).toBe("")
  })

  it("never looks a lone part number or serial up as the box barcode", async () => {
    const part = await readLabel([{ kind: "part", value: "SM-S931B/DS" }])
    expect(part.onScan).not.toHaveBeenCalled()
    expect(part.filled).toBe("")

    const serial = await readLabel([
      { kind: "serial", value: "R58N12345AB" },
      { kind: "eid", value: "89049032000001000000012345678954" },
    ])
    expect(serial.onScan).not.toHaveBeenCalled()
    expect(serial.filled).toBe("")
  })
})
