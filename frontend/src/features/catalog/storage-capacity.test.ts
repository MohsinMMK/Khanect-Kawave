import { describe, expect, it } from "vite-plus/test"

import {
  capacityText,
  deviceItemName,
  memoryOptions,
  splitCapacityName,
} from "./storage-capacity"

describe("device capacity", () => {
  it("names memory and storage together or alone", () => {
    expect(capacityText("12 GB", "256 GB")).toBe("12/256 GB")
    expect(capacityText("16 GB", "1 TB")).toBe("16 GB/1 TB")
    expect(capacityText("", "256 GB")).toBe("256 GB")
    expect(capacityText("16 GB", "")).toBe("16 GB RAM")
    expect(capacityText("", "")).toBe("")
  })

  it("names a device by its color, then its sizes", () => {
    expect(deviceItemName(" Black ", "12 GB", "256 GB")).toBe(
      "Black · 12/256 GB"
    )
    expect(deviceItemName("Black", "", "512 GB")).toBe("Black · 512 GB")
    expect(deviceItemName("", "8 GB", "")).toBe("8 GB RAM")
    expect(deviceItemName("Icy Blue", "", "")).toBe("Icy Blue")
  })

  it("reads memory and storage back from a current item name", () => {
    expect(splitCapacityName("Black · 12/256 GB")).toEqual({
      memory: "12 GB",
      storage: "256 GB",
      rest: "Black",
    })
    expect(splitCapacityName("Midnight · 16 GB/1 TB")).toEqual({
      memory: "16 GB",
      storage: "1 TB",
      rest: "Midnight",
    })
    expect(splitCapacityName("Black · 256 GB")).toEqual({
      memory: "",
      storage: "256 GB",
      rest: "Black",
    })
    expect(splitCapacityName("12/512 GB")).toEqual({
      memory: "12 GB",
      storage: "512 GB",
      rest: "",
    })
  })

  it("reads memory and storage back from an older item name", () => {
    expect(splitCapacityName("12 GB + 256 GB · Black")).toEqual({
      memory: "12 GB",
      storage: "256 GB",
      rest: "Black",
    })
    expect(splitCapacityName("16 GB + 1 TB · Midnight")).toEqual({
      memory: "16 GB",
      storage: "1 TB",
      rest: "Midnight",
    })
    expect(splitCapacityName("16 GB RAM")).toEqual({
      memory: "16 GB",
      storage: "",
      rest: "",
    })
    expect(splitCapacityName("256 GB · Obsidian")).toMatchObject({
      memory: "",
      rest: "Obsidian",
    })
    expect(splitCapacityName("Obsidian")).toBeNull()
  })

  it("lists memory sizes smallest first and keeps another size", () => {
    const values = memoryOptions("10 GB").map((option) => option.value)
    expect(values[0]).toBe("2 GB")
    expect(values).toContain("10 GB")
    expect(values.indexOf("10 GB")).toBe(values.indexOf("8 GB") + 1)
  })
})
