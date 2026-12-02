import { beforeEach, describe, expect, it } from "vite-plus/test"

import {
  DEFAULT_SCALE_LABEL_CONFIG,
  SCALE_LABEL_STORAGE_KEY,
  ean13CheckDigit,
  isScaleLabelPrefix,
  isValidEan13,
  parseScaleLabel,
  readScaleLabelConfig,
  scaleLabelItemCodes,
  writeScaleLabelConfig,
  type ScaleLabelConfig,
} from "./scale-label"

function label(first12: string) {
  return `${first12}${ean13CheckDigit(first12)}`
}

const weight: ScaleLabelConfig = {
  ...DEFAULT_SCALE_LABEL_CONFIG,
  enabled: true,
}

describe("scale labels", () => {
  beforeEach(() => window.localStorage.clear())

  it("checks the EAN-13 check digit", () => {
    expect(isValidEan13("4006381333931")).toBe(true)
    expect(isValidEan13("4006381333932")).toBe(false)
    expect(isValidEan13("400638133393")).toBe(false)
    expect(label("200123401250")).toBe("2001234012508")
  })

  it("reads the item code and weight", () => {
    expect(parseScaleLabel(label("200123401250"), weight, 2)).toEqual({
      itemCode: "001234",
      kind: "weight",
      amount: "1.250",
    })
    expect(
      parseScaleLabel(
        label("200123401250"),
        { ...weight, weightDecimals: 2 },
        2
      )
    ).toEqual(expect.objectContaining({ amount: "12.50" }))
  })

  it("reads a price at the shop currency's decimals", () => {
    const price = {
      ...weight,
      prefix: "21",
      codeDigits: 5 as const,
      value: "price" as const,
    }
    expect(parseScaleLabel(label("210012300750"), price, 2)).toEqual({
      itemCode: "00123",
      kind: "price",
      amount: "7.50",
    })
    expect(parseScaleLabel(label("210012300750"), price, 3)?.amount).toBe(
      "0.750"
    )
    expect(parseScaleLabel(label("210012300750"), price, 0)?.amount).toBe("750")
  })

  it("ignores other barcodes, a bad check digit, a zero value and a switched-off reader", () => {
    expect(parseScaleLabel("2001234012509", weight, 2)).toBeNull()
    expect(parseScaleLabel(label("400123401250"), weight, 2)).toBeNull()
    expect(parseScaleLabel(label("200123400000"), weight, 2)).toBeNull()
    expect(parseScaleLabel("001234", weight, 2)).toBeNull()
    expect(
      parseScaleLabel(label("200123401250"), DEFAULT_SCALE_LABEL_CONFIG, 2)
    ).toBeNull()
  })

  it("accepts only the in-store number ranges as a prefix", () => {
    for (const prefix of ["2", "20", "21", "29", "02", "04"]) {
      expect(isScaleLabelPrefix(prefix)).toBe(true)
    }
    for (const prefix of ["", "6", "62", "0", "03", "1", "200", "2a"]) {
      expect(isScaleLabelPrefix(prefix)).toBe(false)
    }
  })

  it("tries the item code as printed, then without leading zeros", () => {
    expect(scaleLabelItemCodes("001234")).toEqual(["001234", "1234"])
    expect(scaleLabelItemCodes("12345")).toEqual(["12345"])
    expect(scaleLabelItemCodes("0000")).toEqual(["0000", "0"])
  })

  it("keeps the setup on this browser and drops a damaged one", () => {
    expect(readScaleLabelConfig()).toEqual(DEFAULT_SCALE_LABEL_CONFIG)
    const saved = { ...weight, prefix: "28", codeDigits: 5 as const }
    expect(writeScaleLabelConfig(saved)).toBe(true)
    expect(readScaleLabelConfig()).toEqual(saved)
    window.localStorage.setItem(
      SCALE_LABEL_STORAGE_KEY,
      JSON.stringify({ ...saved, codeDigits: 9 })
    )
    expect(readScaleLabelConfig()).toEqual(DEFAULT_SCALE_LABEL_CONFIG)
    window.localStorage.setItem(SCALE_LABEL_STORAGE_KEY, "{")
    expect(readScaleLabelConfig()).toEqual(DEFAULT_SCALE_LABEL_CONFIG)
  })
})
