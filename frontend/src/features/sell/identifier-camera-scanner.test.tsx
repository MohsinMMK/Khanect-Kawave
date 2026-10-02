import { act, render, screen, waitFor } from "@testing-library/react"
import type { IScannerControls } from "@zxing/browser"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { IdentifierCameraScanner } from "./identifier-camera-scanner"

type ScanCallback = (
  result: { getText: () => string } | undefined,
  error: unknown,
  controls: IScannerControls
) => void

const scannerMocks = vi.hoisted(() => ({
  decodeFromConstraints: vi.fn(),
}))

vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: class {
    decodeFromConstraints = scannerMocks.decodeFromConstraints
  },
}))

const originalMediaDevices = Object.getOwnPropertyDescriptor(
  navigator,
  "mediaDevices"
)
const originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth")

afterEach(() => {
  scannerMocks.decodeFromConstraints.mockReset()
  if (originalMediaDevices) {
    Object.defineProperty(navigator, "mediaDevices", originalMediaDevices)
  } else {
    Reflect.deleteProperty(navigator, "mediaDevices")
  }
  if (originalInnerWidth) {
    Object.defineProperty(window, "innerWidth", originalInnerWidth)
  } else {
    Reflect.deleteProperty(window, "innerWidth")
  }
})

function enableCamera() {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn() },
  })
}

describe("identifier camera scanner", () => {
  it("fills the captured identifier and stops scanning without adding a device", async () => {
    enableCamera()
    const stop = vi.fn()
    const controls: IScannerControls = { stop }
    let decode: ScanCallback | undefined
    scannerMocks.decodeFromConstraints.mockImplementation(
      async (
        constraints: MediaStreamConstraints,
        _preview: HTMLVideoElement,
        callback: ScanCallback
      ) => {
        expect(constraints.video).toEqual({
          facingMode: { ideal: "environment" },
        })
        decode = callback
        return controls
      }
    )
    const onOpenChange = vi.fn()
    const onScan = vi.fn()

    render(
      <IdentifierCameraScanner onOpenChange={onOpenChange} onScan={onScan} />
    )
    await waitFor(() => expect(decode).toBeDefined())

    act(() => {
      decode?.({ getText: () => " 123456789012345 " }, undefined, controls)
    })

    expect(onScan).toHaveBeenCalledWith("123456789012345")
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(stop).toHaveBeenCalled()
  })

  it("explains when camera scanning is unavailable", async () => {
    Reflect.deleteProperty(navigator, "mediaDevices")
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera scanning is unavailable here"
    )
    expect(scannerMocks.decodeFromConstraints).not.toHaveBeenCalled()
  })

  it("opens as a bottom drawer on mobile", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    Reflect.deleteProperty(navigator, "mediaDevices")

    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByRole("dialog")).toHaveAttribute(
      "data-slot",
      "drawer-popup"
    )
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull()
  })

  it("stops a camera that starts after the scanner closes", async () => {
    enableCamera()
    const stop = vi.fn()
    let decode: ScanCallback | undefined
    let resolveControls: ((controls: IScannerControls) => void) | undefined
    scannerMocks.decodeFromConstraints.mockImplementation(
      (
        _constraints: MediaStreamConstraints,
        _preview: HTMLVideoElement,
        callback: ScanCallback
      ) => {
        decode = callback
        return new Promise<IScannerControls>((resolve) => {
          resolveControls = resolve
        })
      }
    )
    const { unmount } = render(
      <IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />
    )
    await waitFor(() => expect(decode).toBeDefined())

    unmount()
    await act(async () => {
      resolveControls?.({ stop })
    })

    expect(stop).toHaveBeenCalled()
  })
})
