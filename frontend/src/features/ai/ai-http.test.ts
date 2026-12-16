import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  ApiRequestError,
  apiRequest,
  apiStream,
  isDefiniteRejection,
} from "@/lib/http"

const answerWith = (status: number, body: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        })
    )
  )

afterEach(() => vi.unstubAllGlobals())

describe("AI stops over the network", () => {
  it.each([
    [409, "ai_off"],
    [409, "ai_limit_reached"],
    [429, "ai_busy"],
    [503, "ai_paused"],
    [503, "ai_key_unreachable"],
    [422, "ai_key_refused"],
  ])("keeps the code and the facts of a %i %s", async (status, code) => {
    const details = { owner: true, resets_at: "2026-12-31T21:00:00Z" }
    answerWith(status, { error: { code, message: "No", details } })
    for (const ask of [
      () => apiRequest("POST", "/api/agent-chats", { body: {} }),
      () => apiStream("/api/agent-chats/c/answer/q"),
    ]) {
      const error = await ask().catch((thrown: unknown) => thrown)
      expect(error).toMatchObject({ status, code, details })
      // Nothing was saved, so nothing has to be looked up first.
      expect(isDefiniteRejection(error)).toBe(true)
    }
  })

  it("has empty facts where the server sends none", async () => {
    answerWith(503, { error: { code: "ai_paused" } })
    const error = (await apiRequest("POST", "/api/agent-chats").catch(
      (thrown: unknown) => thrown
    )) as ApiRequestError
    expect(error.details).toEqual({})
    expect(error.message).not.toBe("")
  })

  it("never takes another 503 for a stop", async () => {
    answerWith(503, { error: { code: "internal", message: "No" } })
    const error = await apiRequest("POST", "/api/agent-chats").catch(
      (thrown: unknown) => thrown
    )
    expect(isDefiniteRejection(error)).toBe(false)
  })
})
