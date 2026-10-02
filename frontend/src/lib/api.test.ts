import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ApiRequestError, fetchHealth, fetchReady } from "./api"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("API client", () => {
  it("parses health JSON", async () => {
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
  })

  it("treats readiness 503 JSON as a truthful not-ready payload", async () => {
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
  })

  it("rejects non-JSON health failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 502 }))
    )

    await expect(fetchHealth()).rejects.toBeInstanceOf(ApiRequestError)
  })
})
