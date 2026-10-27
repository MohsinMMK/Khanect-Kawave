import { describe, expect, it } from "vite-plus/test"

import {
  addLabelSighting,
  classifyLabelCode,
  labelCodeNames,
  labelCodeOf,
  trustedLabelCodes,
  type LabelSighting,
} from "./label-codes"

const IMEI_1 = "490154203237518"
const IMEI_2 = "356938035643809"
const EID = "89049032000001000000012345678954"

/** Reads each code `times` frames running, at the given height. */
function readAll(
  reads: readonly { text: string; top?: number | null; times?: number }[]
): LabelSighting[] {
  let sightings: LabelSighting[] = []
  for (const { text, top = null, times = 2 } of reads)
    for (let frame = 0; frame < times; frame += 1)
      sightings = addLabelSighting(sightings, text, top)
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

  it("keeps anything else as another code, and nothing for an empty read", () => {
    expect(classifyLabelCode("490154203237519")?.kind).toBe("other")
    expect(classifyLabelCode("MADE IN VIETNAM")?.kind).toBe("other")
    expect(classifyLabelCode("   ")).toBeNull()
  })
})

describe("trustedLabelCodes", () => {
  it("lists a code only once two frames read it", () => {
    const sightings = readAll([
      { text: IMEI_1 },
      { text: "8806095299525", times: 1 },
    ])
    expect(trustedLabelCodes(sightings)).toEqual([
      { kind: "imei", value: IMEI_1 },
    ])
  })

  it("puts the higher IMEI on the label first, whatever order they were read in", () => {
    const codes = trustedLabelCodes(
      readAll([
        { text: "R58N12345AB", top: 0.9 },
        { text: IMEI_2, top: 0.5 },
        { text: "8806095299525", top: 0.1 },
        { text: IMEI_1, top: 0.3 },
      ])
    )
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

  it("keeps the read order when the reader gives no position", () => {
    const codes = trustedLabelCodes(
      readAll([{ text: IMEI_2 }, { text: IMEI_1 }])
    )
    expect(codes.map((code) => code.value)).toEqual([IMEI_2, IMEI_1])
    expect(labelCodeNames([codes[0]])).toEqual(["IMEI"])
  })
})
