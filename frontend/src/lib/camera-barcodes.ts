import type {
  BarcodeDetector as BarcodeDetectorType,
  DetectedBarcode,
} from "barcode-detector/ponyfill"
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url"

import { readScaleLabelConfig } from "./scale-label"

/** One code in a camera frame, placed in the video's own pixels. */
export type CameraCode = {
  value: string
  left: number
  top: number
  width: number
  height: number
}

/** Reads every code in the video's current frame. */
export type CameraBarcodeReader = (
  video: HTMLVideoElement
) => Promise<CameraCode[]>

/**
 * The kinds of code shops scan. Naming them keeps the reader from taking
 * other marks for a code, and makes each frame quicker to read.
 */
const FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
  "code_39",
  "code_93",
  "codabar",
  "itf",
  "qr_code",
  "data_matrix",
] as const

/**
 * What the browser's own reader must know to be used at all. UPC-A counts as
 * EAN-13 in some browsers, and codabar and the rest are rare.
 */
const NEEDED_FORMATS = [
  "ean_13",
  "ean_8",
  "code_128",
  "code_39",
  "qr_code",
  "data_matrix",
] as const satisfies readonly (typeof FORMATS)[number][]

/** Both readers have the same shape: the app's follows the browser API. */
type Detector = Pick<BarcodeDetectorType, "detect">

/** The 8 digits printed under a UPC-E code whose full 12 are given. */
function shortUpcE(upcA: string): string {
  const maker = upcA.slice(1, 6)
  const item = upcA.slice(6, 11)
  const printed = (digits: string) => upcA[0] + digits + upcA[11]
  if (/^..[012]00$/.test(maker) && item.startsWith("00"))
    return printed(maker.slice(0, 2) + item.slice(2) + maker[2])
  if (maker.endsWith("00") && item.startsWith("000"))
    return printed(`${maker.slice(0, 3)}${item.slice(3)}3`)
  if (maker.endsWith("0") && item.startsWith("0000"))
    return printed(`${maker.slice(0, 4)}${item[4]}4`)
  if (/^0000[5-9]$/.test(item)) return printed(maker + item[4])
  return upcA
}

/**
 * The code as a handheld scanner types it, so the camera, a scanner and a
 * saved barcode all match: readers give a UPC as 13 digits with a 0 in front,
 * where the 12 (or 8) printed digits are what shops save. A scale label whose
 * own range starts with 0 keeps all 13.
 */
export function scannedText(rawValue: string, format: string): string {
  const value = rawValue.trim()
  const upc = /^(?:ean_13|upc_a|upc_e)$/.test(format) && /^0\d{12}$/.test(value)
  if (upc) {
    const scale = readScaleLabelConfig()
    if (scale.enabled && value.startsWith(scale.prefix)) return value
  }
  const digits = upc ? value.slice(1) : value
  return format === "upc_e" && /^\d{12}$/.test(digits)
    ? shortUpcE(digits)
    : digits
}

/** The browser's own reader, when it has one that reads what shops need. */
async function browserDetector(): Promise<Detector | null> {
  const Native = (window as { BarcodeDetector?: typeof BarcodeDetectorType })
    .BarcodeDetector
  if (!Native) return null
  try {
    const supported = await Native.getSupportedFormats()
    if (!NEEDED_FORMATS.every((format) => supported.includes(format)))
      return null
    return new Native({
      formats: FORMATS.filter((format) => supported.includes(format)),
    })
  } catch {
    return null
  }
}

let loadedDetector: Promise<Detector> | null = null

/**
 * The app's own reader, for browsers without one. Loaded on first use and
 * kept, so the next scan starts at once; a failed load is tried again.
 */
function appDetector(): Promise<Detector> {
  loadedDetector ??= loadDetector().catch((error: unknown) => {
    loadedDetector = null
    throw error
  })
  return loadedDetector
}

async function loadDetector(): Promise<Detector> {
  const { BarcodeDetector, prepareZXingModule } =
    await import("barcode-detector/ponyfill")
  // Its engine is served with the app: the content policy, and shops with
  // strict networks, allow nothing from another site.
  await prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? wasmUrl : prefix + path,
    },
    fireImmediately: true,
  })
  return new BarcodeDetector({ formats: [...FORMATS] })
}

/**
 * A reader for camera frames: the browser's own where it has one, else the
 * app's. Some phones offer a reader that then fails, so the first failure
 * moves on to the app's own for good.
 */
export async function createCameraBarcodeReader(): Promise<CameraBarcodeReader> {
  const native = await browserDetector()
  let detector = native ?? (await appDetector())
  return async (video) => {
    let found: DetectedBarcode[]
    try {
      found = await detector.detect(video)
    } catch (error) {
      if (detector !== native) throw error
      detector = await appDetector()
      found = await detector.detect(video)
    }
    return found.flatMap(({ rawValue, format, boundingBox }) => {
      const value = scannedText(rawValue, format)
      return value
        ? {
            value,
            left: boundingBox.left,
            top: boundingBox.top,
            width: boundingBox.width,
            height: boundingBox.height,
          }
        : []
    })
  }
}

/**
 * The preview's shape, and how far in from each side its frame sits. The
 * scanner's preview draws the same two as classes: change them together, or
 * staff aim at one area while another is read.
 */
const PREVIEW_ASPECT = 4 / 3
const FRAME_INSET = { x: 0.08, y: 0.18 }

/**
 * The code staff are aiming at: of those whose middle is inside the frame
 * drawn on the preview, the one nearest its centre. The preview crops the
 * video to its own shape, and a box label has several codes side by side, so
 * a code outside the frame is never the one meant.
 */
export function aimedCode(
  codes: readonly CameraCode[],
  videoWidth: number,
  videoHeight: number
): CameraCode | null {
  if (!videoWidth || !videoHeight) return null
  const shownWidth = Math.min(videoWidth, videoHeight * PREVIEW_ASPECT)
  const shownHeight = Math.min(videoHeight, videoWidth / PREVIEW_ASPECT)
  const reach = {
    x: shownWidth * (0.5 - FRAME_INSET.x),
    y: shownHeight * (0.5 - FRAME_INSET.y),
  }
  let nearest: CameraCode | null = null
  let nearestDistance = Infinity
  for (const code of codes) {
    const x = Math.abs(code.left + code.width / 2 - videoWidth / 2)
    const y = Math.abs(code.top + code.height / 2 - videoHeight / 2)
    if (x > reach.x || y > reach.y) continue
    const distance = Math.hypot(x, y)
    if (distance < nearestDistance) {
      nearest = code
      nearestDistance = distance
    }
  }
  return nearest
}
