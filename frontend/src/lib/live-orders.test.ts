import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { listenForOrders, readEvents } from "./live-orders"

/** A stream of these pieces (jsdom has no `ReadableStream`). */
function body(...chunks: string[]) {
  const rest = chunks.map((chunk) => new TextEncoder().encode(chunk))
  return {
    getReader: () => ({
      read: async () => {
        const value = rest.shift()
        return { done: value === undefined, value }
      },
    }),
  } as unknown as ReadableStream<Uint8Array>
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("live orders", () => {
  it("reads event names across chunks and ignores keep-alives", async () => {
    const names: string[] = []
    await readEvents(
      body("event: rea", "dy\ndata:\n\n:\n\nevent: chan", "ged\ndata:\n\n"),
      (name) => names.push(name)
    )
    expect(names).toEqual(["ready", "changed"])
  })

  it("asks again when a stream ends, and reads what it missed", async () => {
    const controller = new AbortController()
    const onChange = vi.fn()
    let streams = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        streams += 1
        if (streams === 3) controller.abort()
        return { ok: true, body: body("event: ready\ndata: 1\n\n") }
      })
    )
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 })
    await listenForOrders(controller.signal, onChange)
    expect(streams).toBe(3)
    // Not for the first opening: the screens have just read.
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("stops when the person may not listen", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 403 }))
    vi.stubGlobal("fetch", fetch)
    await listenForOrders(new AbortController().signal, vi.fn())
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
