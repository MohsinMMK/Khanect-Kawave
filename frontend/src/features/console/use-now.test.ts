import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { useNow } from "./use-now"

describe("useNow", () => {
  afterEach(() => void vi.useRealTimers())

  it("is never earlier than the data it is compared with", () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const { result, rerender } = renderHook(
      ({ loadedAt }) => useNow(loadedAt),
      { initialProps: { loadedAt: 1_000_000 } }
    )
    expect(result.current).toBe(1_000_000)
    rerender({ loadedAt: 1_020_000 })
    expect(result.current).toBe(1_020_000)
  })
})
