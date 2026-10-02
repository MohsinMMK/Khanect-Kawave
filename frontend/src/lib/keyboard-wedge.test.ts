import { describe, expect, it } from "vite-plus/test"

import { shouldSubmitKeyboardWedge } from "./keyboard-wedge"

describe("shouldSubmitKeyboardWedge", () => {
  it("submits only a non-empty unmodified configured suffix", () => {
    expect(
      shouldSubmitKeyboardWedge({
        key: "Tab",
        suffix: "tab",
        value: "001234",
      })
    ).toBe(true)
  })

  it("keeps empty and modified Tab navigation available", () => {
    expect(
      shouldSubmitKeyboardWedge({ key: "Tab", suffix: "tab", value: "" })
    ).toBe(false)
    expect(
      shouldSubmitKeyboardWedge({
        key: "Tab",
        suffix: "tab",
        value: "001234",
        shiftKey: true,
      })
    ).toBe(false)
  })
})
