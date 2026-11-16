import { renderHook } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import {
  hasRetainedPosting,
  useRetainedPostingGuard,
} from "./retained-posting-guard"

describe("useRetainedPostingGuard", () => {
  it("reads the latest inline predicate and unregisters once on unmount", () => {
    const { rerender, unmount } = renderHook(
      ({ retained }: { retained: boolean }) =>
        useRetainedPostingGuard(() => retained),
      { initialProps: { retained: false } }
    )
    expect(hasRetainedPosting()).toBe(false)

    rerender({ retained: true })
    expect(hasRetainedPosting()).toBe(true)

    rerender({ retained: false })
    expect(hasRetainedPosting()).toBe(false)

    rerender({ retained: true })
    unmount()
    expect(hasRetainedPosting()).toBe(false)
  })
})
