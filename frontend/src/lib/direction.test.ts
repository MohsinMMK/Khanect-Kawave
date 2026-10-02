import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  applyDocumentDirection,
  persistDirection,
  readStoredDirection,
} from "./direction"

afterEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute("dir")
  document.documentElement.lang = ""
})

describe("document direction", () => {
  it("defaults to English LTR", () => {
    expect(readStoredDirection()).toBe("ltr")
  })

  it("applies real document direction for RTL check", () => {
    applyDocumentDirection("rtl")
    expect(document.documentElement.dir).toBe("rtl")
    expect(document.documentElement.lang).toBe("en")
  })

  it("persists RTL choice without changing language", () => {
    persistDirection("rtl")
    expect(readStoredDirection()).toBe("rtl")
    applyDocumentDirection(readStoredDirection())
    expect(document.documentElement.dir).toBe("rtl")
    expect(document.documentElement.lang).toBe("en")
  })
})
