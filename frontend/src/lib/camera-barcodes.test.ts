import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { aimedCode, scannedText, type CameraCode } from "./camera-barcodes"
import {
  DEFAULT_SCALE_LABEL_CONFIG,
  SCALE_LABEL_STORAGE_KEY,
} from "./scale-label"

const own = vi.hoisted(() => ({ detect: vi.fn(), prepare: vi.fn() }))
vi.mock("barcode-detector/ponyfill", () => ({
  prepareZXingModule: own.prepare,
  BarcodeDetector: class {
    detect = own.detect
  },
}))

const ALL = [
  "ean_13",
  "ean_8",
  "code_128",
  "code_39",
  "qr_code",
  "data_matrix",
  "pdf417",
]
const video = document.createElement("video")

function found(rawValue: string, format = "code_128") {
  return {
    rawValue,
    format,
    boundingBox: { left: 1, top: 2, width: 3, height: 4 },
  }
}

/** A reader from a page just opened: the app's own is kept once loaded. */
async function createCameraBarcodeReader() {
  vi.resetModules()
  const fresh = await import("./camera-barcodes")
  return fresh.createCameraBarcodeReader()
}

/** Gives the browser a reader of its own that knows `formats`. */
function nativeReader(formats: string[], detect = vi.fn()) {
  const options = vi.fn()
  vi.stubGlobal(
    "BarcodeDetector",
    class {
      static getSupportedFormats = async () => formats
      detect = detect
      constructor(given: unknown) {
        options(given)
      }
    }
  )
  return { detect, options }
}

beforeEach(() => {
  own.prepare.mockResolvedValue(undefined)
  own.detect.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
  own.detect.mockReset()
  own.prepare.mockReset()
  window.localStorage.clear()
})

describe("camera barcode reader", () => {
  it("uses the browser's own reader when it knows the codes shops scan", async () => {
    const { detect, options } = nativeReader(ALL)
    detect.mockResolvedValue([found(" A1 ")])

    const read = await createCameraBarcodeReader()

    expect(await read(video)).toEqual([
      { value: "A1", left: 1, top: 2, width: 3, height: 4 },
    ])
    // Only kinds that both the shop and the browser know.
    expect(options.mock.lastCall?.[0].formats).not.toContain("pdf417")
    expect(options.mock.lastCall?.[0].formats).not.toContain("upc_a")
    expect(own.prepare).not.toHaveBeenCalled()
  })

  it.each([
    ["has none", () => undefined],
    ["knows only QR codes", () => nativeReader(["qr_code"])],
  ])("uses the app's reader where the browser %s", async (_, prepare) => {
    prepare()
    own.detect.mockResolvedValue([found("A1")])

    const read = await createCameraBarcodeReader()

    expect((await read(video)).map((code) => code.value)).toEqual(["A1"])
    // Served with the app, never from another site.
    const { locateFile } = own.prepare.mock.lastCall?.[0].overrides ?? {}
    expect(locateFile("zxing_reader.wasm", "https://elsewhere/")).not.toContain(
      "elsewhere"
    )
  })

  it("moves to the app's reader for good once the browser's fails", async () => {
    const { detect } = nativeReader(ALL)
    detect.mockRejectedValue(new Error("Service unavailable"))
    own.detect.mockResolvedValue([found("A1")])

    const read = await createCameraBarcodeReader()
    await read(video)
    expect((await read(video)).map((code) => code.value)).toEqual(["A1"])

    expect(detect).toHaveBeenCalledOnce()
    expect(own.prepare).toHaveBeenCalledOnce()
  })

  it("loads the app's reader once, and again only after a failed load", async () => {
    vi.resetModules()
    const { createCameraBarcodeReader: create } =
      await import("./camera-barcodes")
    own.prepare.mockRejectedValueOnce(new Error("offline"))
    await expect(create()).rejects.toThrow("offline")
    await create()
    await create()
    expect(own.prepare).toHaveBeenCalledTimes(2)
  })
})

describe("scanned text", () => {
  it.each([
    [
      "a UPC as its 12 printed digits",
      "0036000291452",
      "ean_13",
      "036000291452",
    ],
    ["a UPC a browser names", "036000291452", "upc_a", "036000291452"],
    ["an EAN-13", "8806095299525", "ean_13", "8806095299525"],
    [
      "a Code 128 that starts with 0",
      "0036000291452",
      "code_128",
      "0036000291452",
    ],
    ["a short UPC ending 0 to 2", "0012100003454", "upc_e", "01234514"],
    ["a short UPC ending 3", "0012300000451", "upc_e", "01234531"],
    ["a short UPC ending 4", "0012340000053", "upc_e", "01234543"],
    ["a short UPC ending 5 to 9", "0012345000065", "upc_e", "01234565"],
    ["a short UPC already short", "01234565", "upc_e", "01234565"],
  ])("gives %s", (_, raw, format, expected) => {
    expect(scannedText(raw, format)).toBe(expected)
  })

  it("keeps all 13 digits of the shop's own scale labels", () => {
    window.localStorage.setItem(
      SCALE_LABEL_STORAGE_KEY,
      JSON.stringify({
        ...DEFAULT_SCALE_LABEL_CONFIG,
        enabled: true,
        prefix: "02",
      })
    )
    expect(scannedText("0212345012503", "ean_13")).toBe("0212345012503")
    expect(scannedText("0036000291452", "ean_13")).toBe("036000291452")
  })
})

describe("aimed code", () => {
  const at = (value: string, x: number, y: number): CameraCode => ({
    value,
    left: x - 50,
    top: y - 10,
    width: 100,
    height: 20,
  })

  it("takes the code nearest the centre of the frame", () => {
    const codes = [at("above", 960, 300), at("middle", 960, 560)]
    expect(aimedCode(codes, 1920, 1080)?.value).toBe("middle")
  })

  it("leaves out codes the preview crops away or the frame does not hold", () => {
    // 1920 × 1080 shows its middle 1440 pixels, 1209 of them in the frame.
    expect(aimedCode([at("cropped", 200, 540)], 1920, 1080)).toBeNull()
    expect(aimedCode([at("above the frame", 960, 100)], 1920, 1080)).toBeNull()
    // A phone held upright crops top and bottom instead.
    expect(aimedCode([at("high", 540, 500)], 1080, 1920)).toBeNull()
    expect(aimedCode([at("in", 540, 900)], 1080, 1920)?.value).toBe("in")
  })

  it("takes nothing before the video has a size", () => {
    expect(aimedCode([at("A", 0, 0)], 0, 0)).toBeNull()
  })
})
