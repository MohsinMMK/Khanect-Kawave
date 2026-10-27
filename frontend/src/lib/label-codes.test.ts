import { describe, expect, it } from "vite-plus/test"

import {
  addLabelFrame,
  classifyLabelCode,
  isRetailBarcode,
  labelCodeNames,
  labelCodeOf,
  trustedLabelCodes,
  type LabelRead,
  type LabelSighting,
} from "./label-codes"

const IMEI_1 = "490154203237518"
const IMEI_2 = "356938035643809"
const EID = "89049032000001000000012345678954"

/** Feeds the camera frames in turn; each frame reads its codes together. */
function readFrames(
  ...frames: readonly (readonly (string | [text: string, top: number])[])[]
): LabelSighting[] {
  let sightings: LabelSighting[] = []
  for (const frame of frames) {
    const reads: LabelRead[] = frame.map((read) =>
      typeof read === "string"
        ? { text: read, top: null }
        : { text: read[0], top: read[1] }
    )
    sightings = addLabelFrame(sightings, reads)
  }
  return sightings
}

describe("classifyLabelCode", () => {
  it("names IMEIs, retail barcodes and an eSIM's EID by their check digits", () => {
    expect(classifyLabelCode(` ${IMEI_1} `)).toEqual({
      kind: "imei",
      value: IMEI_1,
    })
    expect(classifyLabelCode("8806095299525")).toEqual({
      kind: "barcode",
      value: "8806095299525",
    })
    expect(classifyLabelCode(EID)).toEqual({ kind: "eid", value: EID })
  })

  it("drops Apple's S and 1P in front of a serial and part number", () => {
    expect(classifyLabelCode("SF2LXK3ABCD1")).toEqual({
      kind: "serial",
      value: "F2LXK3ABCD1",
    })
    expect(classifyLabelCode("1PMYMJ3AA/A")).toEqual({
      kind: "part",
      value: "MYMJ3AA/A",
    })
  })

  it("takes a model number as the part and letters with digits as a serial", () => {
    expect(classifyLabelCode("SM-S931B/DS")).toEqual({
      kind: "part",
      value: "SM-S931B/DS",
    })
    expect(classifyLabelCode("R58N12345AB")).toEqual({
      kind: "serial",
      value: "R58N12345AB",
    })
  })

  it("takes only 8, 12 and 13 digits as a retail barcode, so 14 digits stay an IMEI's", () => {
    // 10012345678902 has a valid GTIN-14 check digit, but may be an IMEI
    // missing its own, so no outside source is asked about it.
    expect(isRetailBarcode("10012345678902")).toBe(false)
    expect(classifyLabelCode("10012345678902")?.kind).toBe("other")
    expect(isRetailBarcode("036000291452")).toBe(true)
    expect(isRetailBarcode("96385074")).toBe(true)
  })

  it("keeps anything else as another code, and nothing for an empty read", () => {
    expect(classifyLabelCode("490154203237519")?.kind).toBe("other")
    expect(classifyLabelCode("MADE IN VIETNAM")?.kind).toBe("other")
    expect(classifyLabelCode("   ")).toBeNull()
  })
})

describe("trustedLabelCodes", () => {
  it("lists a code only once two frames read it", () => {
    const sightings = readFrames([IMEI_1, "8806095299525"], [IMEI_1])
    expect(trustedLabelCodes(sightings)).toEqual([
      { kind: "imei", value: IMEI_1 },
    ])
  })

  it("counts a code once per frame, however many times the frame shows it", () => {
    expect(trustedLabelCodes(readFrames([IMEI_1, IMEI_1]))).toEqual([])
  })

  it("puts the higher IMEI on the label first, whatever order they were read in", () => {
    const frame: (string | [string, number])[] = [
      ["R58N12345AB", 0.9],
      [IMEI_2, 0.5],
      ["8806095299525", 0.1],
      [IMEI_1, 0.3],
    ]
    const codes = trustedLabelCodes(readFrames(frame, frame))
    expect(codes).toEqual([
      { kind: "imei", value: IMEI_1 },
      { kind: "imei", value: IMEI_2 },
      { kind: "barcode", value: "8806095299525" },
      { kind: "serial", value: "R58N12345AB" },
    ])
    expect(labelCodeNames(codes)).toEqual([
      "IMEI 1",
      "IMEI 2",
      "Barcode",
      "Serial number",
    ])
    expect(labelCodeOf(codes, "imei", 1)).toBe(IMEI_2)
    expect(labelCodeOf(codes, "part")).toBeNull()
  })

  it("keeps the label order while the camera pans past one IMEI", () => {
    // Each frame is a different view, so heights only compare within one.
    const codes = trustedLabelCodes(
      readFrames(
        [[IMEI_1, 0.2]],
        [
          [IMEI_1, 0.3],
          [IMEI_2, 0.5],
        ],
        [[IMEI_2, 0.1]]
      )
    )
    expect(codes.map((code) => code.value)).toEqual([IMEI_1, IMEI_2])
  })

  it("orders IMEIs read one at a time once a frame shows them together", () => {
    // IMEI 2 is read first and alone, higher in a later view than IMEI 1 was.
    const codes = trustedLabelCodes(
      readFrames(
        [[IMEI_2, 0.1]],
        [[IMEI_1, 0.8]],
        [
          [IMEI_1, 0.3],
          [IMEI_2, 0.6],
        ],
        [[IMEI_2, 0.2]]
      )
    )
    expect(codes.map((code) => code.value)).toEqual([IMEI_1, IMEI_2])
  })

  it("keeps the read order when the reader gives no position", () => {
    const codes = trustedLabelCodes(
      readFrames([IMEI_2, IMEI_1], [IMEI_2, IMEI_1])
    )
    expect(codes.map((code) => code.value)).toEqual([IMEI_2, IMEI_1])
    expect(labelCodeNames([codes[0]])).toEqual(["IMEI"])
  })
})
