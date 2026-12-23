import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type * as CameraBarcodes from "@/lib/camera-barcodes"
import type { CameraCode } from "@/lib/camera-barcodes"
import {
  CAMERA_CHOICE_STORAGE_KEY,
  readCameraChoice,
} from "@/lib/camera-choice"

import { IdentifierCameraScanner } from "./identifier-camera-scanner"

const readerMocks = vi.hoisted(() => ({ create: vi.fn(), read: vi.fn() }))

vi.mock("@/lib/camera-barcodes", async (importOriginal) => ({
  ...(await importOriginal<typeof CameraBarcodes>()),
  createCameraBarcodeReader: readerMocks.create,
}))

const IMEI_1 = "490154203237518"
const IMEI_2 = "356938035643809"

/** A code in a 1000 × 1000 picture; the middle of it unless told otherwise. */
function code(value: string, top = 480, left = 400): CameraCode {
  return { value, left, top, width: 200, height: 40 }
}

/** What the next frames read, one list each; nothing after the last. */
function showFrames(...frames: CameraCode[][]) {
  for (const frame of frames) readerMocks.read.mockResolvedValueOnce(frame)
}

/** Waits until every queued frame has been read and handled. */
async function framesRead(count: number) {
  await waitFor(
    () => expect(readerMocks.read.mock.calls.length).toBeGreaterThan(count),
    { timeout: 4000 }
  )
}

function fakeCamera({
  deviceId = "back",
  capabilities = {},
}: { deviceId?: string; capabilities?: object } = {}) {
  const track = Object.assign(new EventTarget(), {
    stop: vi.fn(),
    getSettings: () => ({ deviceId }),
    getCapabilities: () => capabilities,
    applyConstraints: vi.fn().mockResolvedValue(undefined),
  })
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  }
  return { track, stream }
}

function enableCamera(
  camera = fakeCamera(),
  devices: { deviceId: string; label: string }[] = []
) {
  const getUserMedia = vi.fn().mockResolvedValue(camera.stream)
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      getUserMedia,
      enumerateDevices: vi
        .fn()
        .mockResolvedValue(
          devices.map((device) => ({ kind: "videoinput", ...device }))
        ),
    }),
  })
  return { getUserMedia, track: camera.track }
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

function codesRead() {
  const list = screen.getByLabelText("Codes read")
  return [...list.querySelectorAll("dt")].map(
    (term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`
  )
}

const READY = "Hold the barcode steady inside the frame."

beforeEach(() => {
  readerMocks.read.mockResolvedValue([])
  readerMocks.create.mockResolvedValue(readerMocks.read)
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4)
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(
    1000
  )
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
    1000
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  readerMocks.create.mockReset()
  readerMocks.read.mockReset()
  Reflect.deleteProperty(navigator, "mediaDevices")
  Reflect.deleteProperty(navigator, "permissions")
  window.localStorage.clear()
})

describe("identifier camera scanner", () => {
  it("takes a code two frames agree on, then closes and stops the camera", async () => {
    const { getUserMedia, track } = enableCamera()
    // The first is a misread: no second frame agrees with it.
    showFrames([code("490154203237510")], [code(IMEI_1)], [], [code(IMEI_1)])
    const onOpenChange = vi.fn()
    const onScan = vi.fn()

    render(
      <IdentifierCameraScanner onOpenChange={onOpenChange} onScan={onScan} />
    )

    await waitFor(() => expect(onScan).toHaveBeenCalled(), { timeout: 4000 })
    expect(onScan.mock.calls).toEqual([[IMEI_1]])
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(track.stop).toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    })
  })

  it("takes the code in the frame, not another on the same label", async () => {
    enableCamera()
    const label = [code(IMEI_2, 20), code(IMEI_1)]
    showFrames(label, label)
    const onScan = vi.fn()

    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={onScan} />)

    await waitFor(() => expect(onScan).toHaveBeenCalledWith(IMEI_1), {
      timeout: 4000,
    })
  })

  it("reads a whole box label, lists codes read twice, swaps the IMEIs and hands them over", async () => {
    const { track } = enableCamera()
    const barcode = "8806095299525"
    showFrames(
      [code(IMEI_1, 100), code(IMEI_2, 300), code("111", 700)],
      [code(IMEI_1, 100), code(IMEI_2, 300), code(barcode, 500)],
      [code(barcode, 500)]
    )
    const onOpenChange = vi.fn()
    const onLabel = vi.fn()
    const user = userEvent.setup()

    render(
      <IdentifierCameraScanner onOpenChange={onOpenChange} onLabel={onLabel} />
    )
    expect(
      screen.getByRole("heading", { name: "Scan box label" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Use these codes" })
    ).toBeDisabled()

    await screen.findByText(barcode, undefined, { timeout: 4000 })
    // One read can be a misread, so a code read once is never listed.
    expect(codesRead()).toEqual([
      `IMEI 1: ${IMEI_1}`,
      `IMEI 2: ${IMEI_2}`,
      `Barcode: ${barcode}`,
    ])
    expect(track.stop).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Swap IMEI 1 and 2" }))
    await user.click(screen.getByRole("button", { name: "Use these codes" }))

    expect(onLabel).toHaveBeenCalledWith([
      { kind: "imei", value: IMEI_2 },
      { kind: "imei", value: IMEI_1 },
      { kind: "barcode", value: barcode },
    ])
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("offers no IMEI swap where only one code from the label is used", async () => {
    enableCamera()
    const label = [code(IMEI_1, 100), code(IMEI_2, 300)]
    showFrames(label, label)

    render(
      <IdentifierCameraScanner
        onOpenChange={vi.fn()}
        onLabel={vi.fn()}
        swappable={false}
      />
    )

    await screen.findByText(IMEI_2, undefined, { timeout: 4000 })
    expect(
      screen.queryByRole("button", { name: "Swap IMEI 1 and 2" })
    ).not.toBeInTheDocument()
  })

  it("announces the codes it reads politely, from a region that is there before the first code", async () => {
    enableCamera()
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onLabel={vi.fn()} />)
    const region = document.querySelector('[aria-live="polite"]')
    expect(region).toBeInTheDocument()
    expect(region).toBeEmptyDOMElement()

    showFrames([code(IMEI_1)], [code(IMEI_1)])
    await screen.findByText(IMEI_1, undefined, { timeout: 4000 })

    // The same region now holds the list, so the code is announced.
    expect(document.querySelector('[aria-live="polite"]')).toBe(region)
    expect(region).toContainElement(screen.getByLabelText("Codes read"))
  })

  it("keeps IMEI 1 and IMEI 2 in label order while the camera pans across the label", async () => {
    enableCamera()
    // IMEI 1 is above IMEI 2 on the label, but the camera moves between
    // frames, so IMEI 2 alone later sits higher in the picture.
    showFrames(
      [code(IMEI_1, 200)],
      [code(IMEI_1, 300), code(IMEI_2, 500)],
      [code(IMEI_2, 100)]
    )

    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onLabel={vi.fn()} />)

    await framesRead(3)
    expect(codesRead()).toEqual([`IMEI 1: ${IMEI_1}`, `IMEI 2: ${IMEI_2}`])
  })

  it("offers the device's other cameras and remembers the one chosen", async () => {
    const { getUserMedia, track } = enableCamera(fakeCamera(), [
      { deviceId: "back", label: "Built-in camera" },
      { deviceId: "usb", label: "Desk webcam" },
    ])
    const user = userEvent.setup()
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    await user.click(await screen.findByRole("combobox", { name: "Camera" }))
    await user.click(await screen.findByRole("option", { name: "Desk webcam" }))

    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
    expect(track.stop).toHaveBeenCalled()
    expect(getUserMedia.mock.lastCall?.[0].video).toMatchObject({
      deviceId: { exact: "usb" },
    })
    expect(readCameraChoice()).toBe("usb")
  })

  it("uses the usual camera when the remembered one is gone", async () => {
    window.localStorage.setItem(CAMERA_CHOICE_STORAGE_KEY, "unplugged")
    const { getUserMedia } = enableCamera()
    getUserMedia.mockRejectedValueOnce(
      new DOMException("No such camera", "OverconstrainedError")
    )
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByText(READY)).toBeInTheDocument()
    expect(getUserMedia.mock.lastCall?.[0].video).toMatchObject({
      facingMode: { ideal: "environment" },
    })
    expect(readCameraChoice()).toBeNull()
  })

  it("scans with a free camera while another app holds the chosen one", async () => {
    window.localStorage.setItem(CAMERA_CHOICE_STORAGE_KEY, "built-in")
    const { getUserMedia } = enableCamera(fakeCamera({ deviceId: "usb" }), [
      { deviceId: "built-in", label: "Built-in camera" },
      { deviceId: "usb", label: "Desk webcam" },
    ])
    const busy = new DOMException("In use", "NotReadableError")
    getUserMedia.mockRejectedValueOnce(busy).mockRejectedValueOnce(busy)
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByText(READY)).toBeInTheDocument()
    expect(getUserMedia).toHaveBeenCalledTimes(3)
    expect(getUserMedia.mock.lastCall?.[0].video).toMatchObject({
      deviceId: { exact: "usb" },
    })
    // Kept for when it is free again.
    expect(readCameraChoice()).toBe("built-in")
  })

  it("says the camera is busy when every one of them is", async () => {
    const { getUserMedia } = enableCamera(fakeCamera(), [
      { deviceId: "back", label: "Built-in camera" },
    ])
    getUserMedia.mockRejectedValue(
      new DOMException("In use", "NotReadableError")
    )
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByText("The camera is busy")).toBeInTheDocument()
  })

  it("offers no camera choice or light on a device with one plain camera", async () => {
    enableCamera(fakeCamera(), [{ deviceId: "back", label: "Webcam" }])
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    await screen.findByText(READY)
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Light" })
    ).not.toBeInTheDocument()
  })

  it("turns on the light of a camera that has one", async () => {
    const { track } = enableCamera(
      fakeCamera({ capabilities: { torch: true } })
    )
    const user = userEvent.setup()
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    const light = await screen.findByRole("button", { name: "Light" })
    await user.click(light)

    expect(track.applyConstraints).toHaveBeenCalledWith({
      advanced: [{ torch: true }],
    })
    await waitFor(() => expect(light).toHaveAttribute("aria-pressed", "true"))
  })

  it("says when the camera is unplugged, and offers Try again", async () => {
    const { track } = enableCamera()
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)
    await screen.findByText(READY)

    act(() => {
      track.dispatchEvent(new Event("ended"))
    })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The camera stopped"
    )
    expect(
      screen.getByRole("button", { name: "Try again" })
    ).toBeInTheDocument()
  })

  it("stops the camera and says so when the reader cannot load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { track } = enableCamera()
    readerMocks.create.mockRejectedValue(new Error("offline"))
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera scanning could not start"
    )
    expect(track.stop).toHaveBeenCalled()
  })

  it("explains when camera scanning is unavailable without offering Try again", async () => {
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Camera scanning is unavailable here")
    expect(alert).toHaveTextContent("secure (https) connection")
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
    expect(readerMocks.create).not.toHaveBeenCalled()
  })

  it("stops a camera that starts after the scanner closes", async () => {
    const camera = fakeCamera()
    const { getUserMedia } = enableCamera(camera)
    let start: ((stream: unknown) => void) | undefined
    getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        start = resolve
      })
    )
    const { unmount } = render(
      <IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />
    )
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled())

    unmount()
    await act(async () => start?.(camera.stream))

    expect(camera.track.stop).toHaveBeenCalled()
  })

  it("explains a saved camera block, then offers Try again after a blocked request", async () => {
    const { getUserMedia } = enableCamera()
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
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(status.addEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function)
    )
    unmount()

    setCameraPermission("prompt")
    getUserMedia.mockRejectedValueOnce(
      new DOMException("Permission denied", "NotAllowedError")
    )
    const user = userEvent.setup()
    render(<IdentifierCameraScanner onOpenChange={vi.fn()} onScan={vi.fn()} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera access is blocked for this site"
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByText(READY)).toBeInTheDocument()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("keeps one camera session across parent re-renders and uses the latest handler", async () => {
    const { getUserMedia, track } = enableCamera()
    setCameraPermission("granted")
    const firstScan = vi.fn()
    const { rerender } = render(
      <IdentifierCameraScanner onOpenChange={vi.fn()} onScan={firstScan} />
    )
    await screen.findByText(READY)

    const latestScan = vi.fn()
    const latestOpenChange = vi.fn()
    for (let index = 0; index < 2; index++)
      rerender(
        <IdentifierCameraScanner
          onOpenChange={latestOpenChange}
          onScan={latestScan}
        />
      )

    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(track.stop).not.toHaveBeenCalled()
    showFrames([code("012345678001")], [code("012345678001")])
    await waitFor(
      () => expect(latestScan).toHaveBeenCalledWith("012345678001"),
      { timeout: 4000 }
    )
    expect(firstScan).not.toHaveBeenCalled()
    expect(latestOpenChange).toHaveBeenCalledWith(false)
  })
})
