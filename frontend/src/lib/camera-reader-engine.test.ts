import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { ZXING_WASM_SHA256 } from "barcode-detector/ponyfill"
import {
  readBarcodes,
  prepareZXingModule as prepareEngine,
} from "zxing-wasm/reader"
import { expect, it } from "vite-plus/test"

// The app serves this file itself, from its own zxing-wasm; the reader that
// loads it comes with barcode-detector. Updating one without the other would
// stop every camera without a reader of its own.
const wasm = readFileSync(
  createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm")
)

/** An EAN-13 drawn as a picture, for the real engine to read. */
function ean13Picture(code: string) {
  const L =
    "0001101 0011001 0010011 0111101 0100011 0110001 0101111 0111011 0110111 0001011".split(
      " "
    )
  const PARITY =
    "LLLLLL LLGLGG LLGGLG LLGGGL LGLLGG LGGLLG LGGGLL LGLGLG LGLGGL LGGLGL".split(
      " "
    )
  const flip = (bits: string) =>
    bits.replace(/./g, (b) => (b === "1" ? "0" : "1"))
  const digits = code.split("").map(Number)
  const left = digits
    .slice(1, 7)
    .map((digit, index) =>
      PARITY[digits[0]][index] === "L"
        ? L[digit]
        : flip(L[digit]).split("").reverse().join("")
    )
  const right = digits.slice(7).map((digit) => flip(L[digit]))
  const bars = `101${left.join("")}01010${right.join("")}101`
  const scale = 3
  const quiet = 12
  const width = (bars.length + quiet * 2) * scale
  const height = 120
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 15; y < height - 15; y++)
    for (let x = 0; x < bars.length * scale; x++)
      if (bars[Math.floor(x / scale)] === "1")
        data.fill(
          0,
          (y * width + x + quiet * scale) * 4,
          (y * width + x + quiet * scale) * 4 + 3
        )
  return { data, width, height, colorSpace: "srgb" }
}

it("serves the engine its reader was built for", () => {
  expect(createHash("sha256").update(wasm).digest("hex")).toBe(
    ZXING_WASM_SHA256
  )
})

it("reads a barcode with that engine", async () => {
  await prepareEngine({
    overrides: { wasmBinary: new Uint8Array(wasm).buffer },
    fireImmediately: true,
  })
  const read = await readBarcodes(
    ean13Picture("8806095299525") as unknown as ImageData
  )
  expect(read.map((code) => code.text)).toEqual(["8806095299525"])
})
