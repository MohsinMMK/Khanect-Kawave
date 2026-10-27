import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { IScannerControls } from "@zxing/browser"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { IdentifierCameraScanner } from "./identifier-camera-scanner"

// Counts the scanner's renders: it asks once per render.
const layout = vi.hoisted(() => ({ asked: vi.fn(() => false) }))
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: layout.asked }))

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
  layout.asked.mockClear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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

  it("reads a whole box label, lists codes read twice, swaps the IMEIs and hands them over", async () => {
    enableCamera()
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
    const onOpenChange = vi.fn()
    const onLabel = vi.fn()
    const read = (text: string) =>
      act(() => decode?.({ getText: () => text }, undefined, controls))
    const user = userEvent.setup()

    render(
      <IdentifierCameraScanner onOpenChange={onOpenChange} onLabel={onLabel} />
    )
    expect(
      screen.getByRole("heading", { name: "Scan box label" })
    ).toBeInTheDocument()
    await waitFor(() => expect(decode).toBeDefined())
    expect(
      screen.getByRole("button", { name: "Use these codes" })
    ).toBeDisabled()

    read("490154203237518")
    read("8806095299525")
    read("490154203237518")
    // One read can be a misread: the barcode waits for a second frame.
    expect(screen.queryByText("8806095299525")).not.toBeInTheDocument()
    read("356938035643809")
    read("356938035643809")
    read("8806095299525")

    const list = screen.getByLabelText("Codes read")
    expect(
      [...list.querySelectorAll("dt")].map(
        (term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`
      )
    ).toEqual([
      "IMEI 1: 490154203237518",
      "IMEI 2: 356938035643809",
      "Barcode: 8806095299525",
    ])
    expect(stop).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Swap IMEI 1 and 2" }))
    await user.click(screen.getByRole("button", { name: "Use these codes" }))

    expect(onLabel).toHaveBeenCalledWith([
      { kind: "imei", value: "356938035643809" },
      { kind: "imei", value: "490154203237518" },
      { kind: "barcode", value: "8806095299525" },
    ])
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("offers no IMEI swap where only one code from the label is used", async () => {
    enableCamera()
    const controls: IScannerControls = { stop: vi.fn() }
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
    const read = (text: string) =>
      act(() => decode?.({ getText: () => text }, undefined, controls))

    render(
      <IdentifierCameraScanner
        onOpenChange={vi.fn()}
        onLabel={vi.fn()}
        swappable={false}
      />
    )
    await waitFor(() => expect(decode).toBeDefined())
    for (const code of ["490154203237518", "356938035643809"]) {
      read(code)
      read(code)
    }

    expect(screen.getByLabelText("Codes read")).toHaveTextContent(
      "356938035643809"
    )
    expect(
      screen.queryByRole("button", { name: "Swap IMEI 1 and 2" })
    ).not.toBeInTheDocument()
  })

  it("announces the codes it reads politely, from a region that is there before the first code", async () => {
    enableCamera()
    const controls: IScannerControls = { stop: vi.fn() }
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
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onLabel={vi.fn()} />)
    await waitFor(() => expect(decode).toBeDefined())
    const region = document.querySelector('[aria-live="polite"]')
    expect(region).toBeInTheDocument()
    expect(region).toBeEmptyDOMElement()

    for (const code of ["490154203237518", "490154203237518"])
      act(() => decode?.({ getText: () => code }, undefined, controls))

    // The same region now holds the list, so the code is announced.
    expect(document.querySelector('[aria-live="polite"]')).toBe(region)
    expect(region).toContainElement(screen.getByLabelText("Codes read"))
  })

  it("renders again only when the list of codes read changes, not on every frame", async () => {
    enableCamera()
    const controls: IScannerControls = { stop: vi.fn() }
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
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onLabel={vi.fn()} />)
    await waitFor(() => expect(decode).toBeDefined())
    const read = (text: string) =>
      act(() => decode?.({ getText: () => text }, undefined, controls))
    read("490154203237518")
    read("490154203237518")
    expect(screen.getByLabelText("Codes read")).toBeInTheDocument()

    layout.asked.mockClear()
    // More frames of the same code, and a first sighting of another.
    for (let frame = 0; frame < 5; frame += 1) read("490154203237518")
    read("8806095299525")
    expect(layout.asked).not.toHaveBeenCalled()

    // The second frame that reads it lists it.
    read("8806095299525")
    expect(layout.asked).toHaveBeenCalled()
    expect(screen.getByLabelText("Codes read")).toHaveTextContent(
      "8806095299525"
    )
  })

  it("keeps IMEI 1 and IMEI 2 in label order while the camera pans across the label", async () => {
    enableCamera()
    const controls: IScannerControls = { stop: vi.fn() }
    scannerMocks.decodeFromConstraints.mockResolvedValue(controls)
    // The browser's own reader gives every code of a frame with its place in
    // the frame. IMEI 1 is above IMEI 2 on the label, but the camera moves
    // between frames, so IMEI 2 alone later sits higher in the picture.
    const imei1 = "490154203237518"
    const imei2 = "356938035643809"
    const code = (rawValue: string, top: number) => ({
      rawValue,
      boundingBox: { top },
    })
    const detect = vi
      .fn()
      .mockResolvedValueOnce([code(imei1, 200)])
      .mockResolvedValueOnce([code(imei1, 300), code(imei2, 500)])
      .mockResolvedValueOnce([code(imei2, 100)])
      .mockResolvedValue([])
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        detect = detect
      }
    )
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4)
    vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
      1000
    )

    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onLabel={vi.fn()} />)

    await waitFor(
      () => expect(detect.mock.calls.length).toBeGreaterThanOrEqual(4),
      { timeout: 3000 }
    )
    const list = screen.getByLabelText("Codes read")
    expect(
      [...list.querySelectorAll("dt")].map(
        (term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`
      )
    ).toEqual([`IMEI 1: ${imei1}`, `IMEI 2: ${imei2}`])
  })

  it("explains when camera scanning is unavailable without offering Try again", async () => {
    Reflect.deleteProperty(navigator, "mediaDevices")
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Camera scanning is unavailable here")
    expect(alert).toHaveTextContent("secure (https) connection")
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
    expect(scannerMocks.decodeFromConstraints).not.toHaveBeenCalled()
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

  it("explains a saved camera block, then offers Try again after a blocked request", async () => {
    enableCamera()
    const status = setCameraPermission("denied")
    const { unmount } = render(
      <IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />
    )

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
    unmount()

    setCameraPermission("prompt")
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
})
