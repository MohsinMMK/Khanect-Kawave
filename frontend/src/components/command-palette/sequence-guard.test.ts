import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import {
  beginKeySequence,
  consumeKeySequence,
  endKeySequence,
  isKeySequencePending,
} from "./sequence-guard"

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  endKeySequence()
  vi.useRealTimers()
})

describe("sequence-guard", () => {
  it("expires the pending sequence after 1.5 s", () => {
    beginKeySequence()
    expect(isKeySequencePending()).toBe(true)
    vi.advanceTimersByTime(1499)
    expect(isKeySequencePending()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(isKeySequencePending()).toBe(false)
  })

  it("consume reports pending and clears in a microtask", async () => {
    beginKeySequence()
    expect(consumeKeySequence()).toBe(true)
    // The marker survives the current dispatch so every listener on the
    // same event still sees the pending sequence.
    expect(isKeySequencePending()).toBe(true)
    await Promise.resolve()
    expect(isKeySequencePending()).toBe(false)
  })

  it("consume reports false when no sequence is pending", () => {
    expect(consumeKeySequence()).toBe(false)
  })
})
