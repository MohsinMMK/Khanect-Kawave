import { useState } from "react"
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import type { Period } from "./types"
import { useDefaultPeriod } from "./use-default-period"

const january: Period = {
  id: "january",
  name: "January",
  starts_on: "2026-01-01",
  ends_on: "2026-01-31",
  status: "open",
}
const february: Period = {
  id: "february",
  name: "February",
  starts_on: "2026-02-01",
  ends_on: "2026-02-28",
  status: "open",
}

function useHarness({
  periods = [january, february],
  effectiveDate = "2026-01-15",
  locked = false,
  initialValue = "",
}: {
  periods?: Period[]
  effectiveDate?: string
  locked?: boolean
  initialValue?: string
}) {
  const [value, setValue] = useState(initialValue)
  const { markTouched, reset, isDefault } = useDefaultPeriod({
    periods,
    effectiveDate,
    value,
    onChange: setValue,
    locked,
  })
  return {
    value,
    isDefault,
    choose: (next: string) => {
      markTouched()
      setValue(next)
    },
    startAnother: () => {
      setValue("")
      reset()
    },
  }
}

describe("useDefaultPeriod", () => {
  it.each([
    ["no match", [february], ""],
    ["one match", [january], "january"],
    ["two matches", [january, { ...january, id: "overlap" }], ""],
    ["closed period", [{ ...january, status: "closed" }], ""],
  ] as const)("handles %s", (_name, periods, expected) => {
    const onChange = vi.fn()
    renderHook(() =>
      useDefaultPeriod({
        periods,
        effectiveDate: "2026-01-15",
        value: "",
        onChange,
      })
    )
    if (expected) expect(onChange).toHaveBeenCalledExactlyOnceWith(expected)
    else expect(onChange).not.toHaveBeenCalled()
  })

  it.each(["2026-01-01", "2026-01-31"])(
    "includes boundary %s and open-only records",
    (effectiveDate) => {
      const onChange = vi.fn()
      const { status: _status, ...openPeriod } = january
      renderHook(() =>
        useDefaultPeriod({
          periods: [openPeriod],
          effectiveDate,
          value: "",
          onChange,
        })
      )
      expect(onChange).toHaveBeenCalledExactlyOnceWith("january")
    }
  )

  it.each(["manual", ""])(
    "keeps manual choice %j through date and period changes",
    (manual) => {
      const { result, rerender } = renderHook(useHarness, {
        initialProps: {
          effectiveDate: "2026-01-15",
          periods: [january, february],
        },
      })
      expect(result.current.value).toBe("january")
      act(() => result.current.choose(manual))
      rerender({ effectiveDate: "2026-02-15", periods: [february] })
      expect(result.current.value).toBe(manual)
    }
  )

  it("keeps a preexisting selection without replacing it", () => {
    const { result } = renderHook(() => useHarness({ initialValue: "manual" }))
    expect(result.current.value).toBe("manual")
  })

  it("follows date and list changes while untouched", () => {
    const { result, rerender } = renderHook(useHarness, {
      initialProps: {
        effectiveDate: "2026-01-15",
        periods: [january, february],
      },
    })
    expect(result.current.value).toBe("january")
    rerender({ effectiveDate: "2026-02-15", periods: [january, february] })
    expect(result.current.value).toBe("february")
    rerender({
      effectiveDate: "2026-02-15",
      periods: [{ ...february, id: "new-february" }],
    })
    expect(result.current.value).toBe("new-february")
    rerender({ effectiveDate: "2026-02-15", periods: [] })
    expect(result.current.value).toBe("")
  })

  it("waits for periods to load", () => {
    const onChange = vi.fn()
    const { rerender } = renderHook(
      ({ periods }: { periods: Period[] | undefined }) =>
        useDefaultPeriod({
          periods,
          effectiveDate: "2026-01-15",
          value: "",
          onChange,
        }),
      { initialProps: { periods: undefined as Period[] | undefined } }
    )
    expect(onChange).not.toHaveBeenCalled()
    rerender({ periods: [january] })
    expect(onChange).toHaveBeenCalledExactlyOnceWith("january")
  })

  it("does nothing while locked, then re-evaluates on unlock", () => {
    const { result, rerender } = renderHook(useHarness, {
      initialProps: { locked: true, effectiveDate: "2026-01-15" },
    })
    expect(result.current.value).toBe("")
    rerender({ locked: false, effectiveDate: "2026-01-15" })
    expect(result.current.value).toBe("january")
    rerender({ locked: true, effectiveDate: "2026-02-15" })
    expect(result.current.value).toBe("january")
    rerender({ locked: false, effectiveDate: "2026-02-15" })
    expect(result.current.value).toBe("february")
  })

  it.each(["", "2026-02-30", "invalid"])(
    "does not guess from an invalid date %j",
    (effectiveDate) => {
      const onChange = vi.fn()
      renderHook(() =>
        useDefaultPeriod({
          periods: [january],
          effectiveDate,
          value: "",
          onChange,
        })
      )
      expect(onChange).not.toHaveBeenCalled()
    }
  )

  it("reports an automatic value as a default, not a user edit", () => {
    const { result } = renderHook(() => useHarness({}))
    expect(result.current.value).toBe("january")
    expect(result.current.isDefault).toBe(true)
    act(() => result.current.choose("february"))
    expect(result.current.value).toBe("february")
    expect(result.current.isDefault).toBe(false)
  })

  it("selects again after reset when a completed task starts another", () => {
    const { result } = renderHook(() => useHarness({ periods: [january] }))
    act(() => result.current.choose(""))
    expect(result.current.value).toBe("")
    act(() => result.current.startAnother())
    expect(result.current.value).toBe("january")
    expect(result.current.isDefault).toBe(true)
  })
})
