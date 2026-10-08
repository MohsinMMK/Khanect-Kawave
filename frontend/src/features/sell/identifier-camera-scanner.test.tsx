import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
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
const originalPermissions = Object.getOwnPropertyDescriptor(
  navigator,
  "permissions"
)

afterEach(() => {
  scannerMocks.decodeFromConstraints.mockReset()
  if (originalMediaDevices) {
    Object.defineProperty(navigator, "mediaDevices", originalMediaDevices)
  } else {
    Reflect.deleteProperty(navigator, "mediaDevices")
  }
  if (originalPermissions) {
    Object.defineProperty(navigator, "permissions", originalPermissions)
  } else {
    Reflect.deleteProperty(navigator, "permissions")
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

function setCameraPermission(state: PermissionState) {
  const status = {
    state,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: vi.fn().mockResolvedValue(status) },
  })
  return status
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

  it("explains a saved camera block without requesting the camera", async () => {
    enableCamera()
    const status = setCameraPermission("denied")
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Camera access is blocked for this site")
    expect(alert).toHaveTextContent("address bar")
    expect(alert).toHaveTextContent(
      "System Settings → Privacy & Security → Camera"
    )
    expect(alert).toHaveTextContent("USB or Bluetooth barcode scanner")
    expect(scannerMocks.decodeFromConstraints).not.toHaveBeenCalled()
    expect(status.addEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function)
    )
  })

  it("offers Try again after a blocked request and restarts the camera", async () => {
    enableCamera()
    scannerMocks.decodeFromConstraints
      .mockRejectedValueOnce(
        new DOMException("Permission denied", "NotAllowedError")
      )
      .mockResolvedValueOnce({ stop: vi.fn() })
    const user = userEvent.setup()
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera access is blocked for this site"
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(
      await screen.findByText("Hold the barcode steady inside the frame.")
    ).toBeInTheDocument()
    expect(scannerMocks.decodeFromConstraints).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("keeps one camera session across parent re-renders and uses the latest handler", async () => {
    enableCamera()
    setCameraPermission("granted")
    const stop = vi.fn()
    const controls: IScannerControls = { stop }
    let decode: ScanCallback | undefined
    scannerMocks.decodeFromConstraints.mockImplementation(
      async (
        _constraints: MediaStreamConstraints,
        _preview: HTMLVideoElement,
        callback: ScanCallback
      ) => {
        decode = callback
        return controls
      }
    )
    const firstScan = vi.fn()
    const { rerender } = render(
      <IdentifierCameraScanner onOpenChange={vi.fn()} onScan={firstScan} />
    )
    await screen.findByText("Hold the barcode steady inside the frame.")

    const latestScan = vi.fn()
    const latestOpenChange = vi.fn()
    rerender(
      <IdentifierCameraScanner
        onOpenChange={latestOpenChange}
        onScan={latestScan}
      />
    )
    rerender(
      <IdentifierCameraScanner
        onOpenChange={latestOpenChange}
        onScan={latestScan}
      />
    )

    expect(scannerMocks.decodeFromConstraints).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
    act(() => {
      decode?.({ getText: () => "0012345678001" }, undefined, controls)
    })
    expect(firstScan).not.toHaveBeenCalled()
    expect(latestScan).toHaveBeenCalledWith("0012345678001")
    expect(latestOpenChange).toHaveBeenCalledWith(false)
  })

  it("does not offer Try again without a secure connection", async () => {
    Reflect.deleteProperty(navigator, "mediaDevices")
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "secure (https) connection"
    )
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })
})
