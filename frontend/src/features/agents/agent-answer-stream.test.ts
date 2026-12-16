import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { BusinessScopeChangedError } from "@/lib/business-scope"
import { ApiRequestError, apiStream } from "@/lib/http"

import {
  followAnswer,
  readAnswerEvents,
  type AgentAnswerEvent,
} from "./agent-answer-stream"

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiStream: vi.fn(),
}))

const stream = vi.mocked(apiStream)

/** A stream of these pieces (jsdom has no `ReadableStream`). */
function body(...chunks: (string | Uint8Array)[]) {
  const rest = chunks.map((chunk) =>
    typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk
  )
  return {
    getReader: () => ({
      read: async () => {
        const value = rest.shift()
        return { done: value === undefined, value }
      },
    }),
  } as unknown as ReadableStream<Uint8Array>
}

const event = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const FAILED = event("failed", { code: "ai_empty" })

afterEach(() => {
  stream.mockReset()
  vi.useRealTimers()
})

describe("answer events", () => {
  it("reads events cut anywhere, keep-alives and Windows line ends", async () => {
    const seen: AgentAnswerEvent[] = []
    const arabic = new TextEncoder().encode(event("text", { text: "مرحبا" }))
    await readAnswerEvents(
      body(
        "event: rea",
        "dy\r\ndata: {}\r\n\r\n: keep-alive\n\n",
        event("lookup", { id: 1, name: "who_owes", state: "running" }),
        // In the middle of a letter.
        arabic.slice(0, 29),
        arabic.slice(29),
        event("something_new", {}),
        "event: text\ndata: not json\n\n",
        FAILED
      ),
      (next) => seen.push(next)
    )
    expect(seen).toEqual([
      { type: "ready" },
      { type: "lookup", id: "1", name: "who_owes", running: true },
      { type: "text", text: "مرحبا" },
      { type: "failed", code: "ai_empty" },
    ])
  })
})

describe("following an answer", () => {
  const follow = (signal = new AbortController().signal) => {
    const events: AgentAnswerEvent[] = []
    return {
      events,
      end: followAnswer("chat 1", "m/1", signal, (next) => events.push(next)),
    }
  }

  it("connects again after a dropped line, then waits longer each time", async () => {
    vi.useFakeTimers()
    stream
      .mockResolvedValueOnce(body(event("ready", {})))
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(body(event("ready", {}), FAILED))
    const { end, events } = follow()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(stream).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(stream).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await end).toBe("ended")
    expect(stream).toHaveBeenCalledTimes(3)
    expect(stream.mock.calls[0]![0]).toBe(
      "/api/agent-chats/chat%201/answer/m%2F1"
    )
    expect(events.at(-1)).toEqual({ type: "failed", code: "ai_empty" })
  })

  it("gives up after a few drops", async () => {
    vi.useFakeTimers()
    stream.mockRejectedValue(new TypeError("network"))
    const { end } = follow()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await end).toBe("lost")
    expect(stream).toHaveBeenCalledTimes(5)
  })

  it("leaves a line that has gone silent", async () => {
    vi.useFakeTimers()
    stream.mockImplementation(
      (_path, options) =>
        new Promise((_, reject) =>
          options!.signal!.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          )
        )
    )
    const controller = new AbortController()
    const { end } = follow(controller.signal)
    await vi.advanceTimersByTimeAsync(42_000)
    expect(stream).toHaveBeenCalledTimes(2)
    controller.abort()
    expect(await end).toBe("stopped")
  })

  it.each([401, 403, 404])("does not ask again after a %i", async (status) => {
    stream.mockRejectedValue(new ApiRequestError("No", status))
    expect(await follow().end).toBe("lost")
    expect(stream).toHaveBeenCalledTimes(1)
  })

  it("stops for good when the shop changed", async () => {
    stream.mockRejectedValue(new BusinessScopeChangedError())
    expect(await follow().end).toBe("stopped")
    expect(stream).toHaveBeenCalledTimes(1)
  })

  it("says nothing after it was closed", async () => {
    const controller = new AbortController()
    let release = () => {}
    stream.mockResolvedValue({
      getReader: () => ({
        read: () =>
          new Promise((resolve) => {
            release = () =>
              resolve({ done: false, value: new TextEncoder().encode(FAILED) })
          }),
      }),
    } as unknown as ReadableStream<Uint8Array>)
    const { events } = follow(controller.signal)
    await vi.waitFor(() => expect(stream).toHaveBeenCalled())
    await Promise.resolve()
    controller.abort()
    release()
    await Promise.resolve()
    expect(events).toEqual([])
  })
})
