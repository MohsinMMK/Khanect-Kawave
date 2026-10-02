import { describe, expect, it } from "vite-plus/test"
import {
  readDocumentPrintPreference,
  saveDocumentPrintPreference,
} from "./document-print-preferences"

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}
describe("scoped document print defaults", () => {
  it("separates choices between businesses and staff instead of a shared global default", () => {
    const local = storage()
    saveDocumentPrintPreference(local, "business-a:user-1", {
      template: "simple",
      paper: "thermal",
    })
    expect(readDocumentPrintPreference(local, "business-a:user-1")).toEqual({
      template: "simple",
      paper: "thermal",
    })
    expect(readDocumentPrintPreference(local, "business-b:user-1")).toBeNull()
    expect(readDocumentPrintPreference(local, "business-a:user-2")).toBeNull()
    expect(
      saveDocumentPrintPreference(local, "", {
        template: "simple",
        paper: "a4",
      })
    ).toBe(false)
  })
  it("fails safely when browser storage is unavailable or corrupt", () => {
    expect(
      readDocumentPrintPreference(
        { getItem: () => "{", setItem: () => undefined },
        "scope"
      )
    ).toBeNull()
    expect(
      readDocumentPrintPreference(
        {
          getItem: () =>
            JSON.stringify({ template: "unknown", paper: "thermal" }),
          setItem: () => undefined,
        },
        "scope"
      )
    ).toBeNull()
    const unavailable = {
      getItem: () => {
        throw new Error("Denied")
      },
      setItem: () => {
        throw new Error("Denied")
      },
    }
    expect(readDocumentPrintPreference(unavailable, "scope")).toBeNull()
    expect(
      saveDocumentPrintPreference(unavailable, "scope", {
        template: "detailed",
        paper: "a4",
      })
    ).toBe(false)
  })
})
