import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { SEARCH_SETTLE_MS, useUrlSearchText } from "./use-url-search-text"

type Props = {
  urlQuery: string
  commit: (query: string | undefined) => void
}

function renderSearch(urlQuery: string) {
  const commit = vi.fn<(query: string | undefined) => void>()
  const hook = renderHook(
    ({ urlQuery, commit }: Props) => useUrlSearchText(urlQuery, commit),
    { initialProps: { urlQuery, commit } }
  )
  return { ...hook, commit }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("useUrlSearchText", () => {
  it("commits the trimmed text once typing settles for 250 ms and undefined when the box is emptied", () => {
    const { result, commit } = renderSearch("")
    act(() => result.current[1]("  phone  "))
    expect(result.current[0]).toBe("  phone  ")
    act(() => {
      vi.advanceTimersByTime(SEARCH_SETTLE_MS - 1)
    })
    expect(commit).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(SEARCH_SETTLE_MS).toBe(250)
    expect(commit).toHaveBeenCalledExactlyOnceWith("phone")

    const { result: emptied, commit: emptiedCommit } = renderSearch("phone")
    act(() => emptied.current[1]("   "))
    act(() => {
      vi.advanceTimersByTime(SEARCH_SETTLE_MS)
    })
    expect(emptiedCommit).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it("replaces the text when the URL query changes from outside", () => {
    const { result, rerender, commit } = renderSearch("phone")
    rerender({ urlQuery: "case", commit })
    expect(result.current[0]).toBe("case")
    act(() => {
      vi.advanceTimersByTime(SEARCH_SETTLE_MS)
    })
    expect(commit).not.toHaveBeenCalled()
  })
})
