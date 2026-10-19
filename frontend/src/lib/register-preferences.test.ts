import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "./register-preferences"

const IDS = ["name", "phone", "email", "owed"] as const

afterEach(() => window.localStorage.clear())

describe("useStoredColumnOrder", () => {
  it("swaps a column with its nearest shown neighbour, remembers it, drops unknown ids and adds new columns at their default place", () => {
    const { result } = renderHook(() => useStoredColumnOrder("test.order", IDS))
    expect(result.current.order).toEqual(IDS)
    // Email is hidden, so Owed moving left lands before Phone.
    act(() => result.current.move("owed", -1, ["name", "phone", "owed"]))
    expect(result.current.order).toEqual(["name", "owed", "email", "phone"])
    expect(JSON.parse(window.localStorage.getItem("test.order")!)).toEqual([
      "name",
      "owed",
      "email",
      "phone",
    ])
    // The ends do not move further.
    act(() => result.current.move("name", -1, IDS))
    expect(result.current.order[0]).toBe("name")

    window.localStorage.setItem(
      "test.order",
      JSON.stringify(["owed", "gone", "name", "owed"])
    )
    const { result: reloaded } = renderHook(() =>
      useStoredColumnOrder("test.order", IDS)
    )
    expect(reloaded.current.order).toEqual(["owed", "name", "phone", "email"])
  })
})

describe("useStoredHiddenColumns", () => {
  it("hides the defaults until the viewer first chooses", () => {
    const { result } = renderHook(() =>
      useStoredHiddenColumns("test.hidden", IDS, ["email"])
    )
    expect(result.current.hidden).toEqual(["email"])
    act(() => result.current.toggle("email", true))
    expect(result.current.hidden).toEqual([])
    const again = renderHook(() =>
      useStoredHiddenColumns("test.hidden", IDS, ["email"])
    )
    expect(again.result.current.hidden).toEqual([])
  })
})
