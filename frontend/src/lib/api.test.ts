import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ApiRequestError, fetchHealth, fetchReady } from "./api"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("API client", () => {
  it("parses health JSON, treats readiness 503 JSON as truthful not-ready and rejects non-JSON health failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ status: "ok", service: "khanect-api" }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
      )
    )

    await expect(fetchHealth()).resolves.toEqual({
      status: "ok",
      service: "khanect-api",
    })

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ready: false, database: "missing" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          })
      )
    )

    await expect(fetchReady()).resolves.toEqual({
      ready: false,
      database: "missing",
    })

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 502 }))
    )

    await expect(fetchHealth()).rejects.toBeInstanceOf(ApiRequestError)
  })
})
