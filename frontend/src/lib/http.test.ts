import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { apiRequest, readCsrfToken } from "./http"
import { ApiRequestError } from "./http"

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie =
    "khanect_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/"
})

describe("http client", () => {
  it("reads CSRF cookie", () => {
    expect(readCsrfToken("khanect_csrf=abc%2Fdef; other=1")).toBe("abc/def")
  })

  it("sends CSRF header on mutating calls", async () => {
    document.cookie = "khanect_csrf=token-1; path=/"
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)

    await apiRequest("POST", "/api/sales", { body: { ok: true } })

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const headers = call[1].headers as Record<string, string>
    expect(headers["X-CSRF-Token"]).toBe("token-1")
    expect(call[1].credentials).toBe("include")
  })

  it("skips CSRF on login", async () => {
    document.cookie = "khanect_csrf=token-1; path=/"
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ id: "1", username: "o", role: "owner" }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
    )
    vi.stubGlobal("fetch", fetchMock)

    await apiRequest("POST", "/api/auth/login", {
      skipCsrf: true,
      body: { username: "o", password: "x" },
    })

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const headers = call[1].headers as Record<string, string>
    expect(headers["X-CSRF-Token"]).toBeUndefined()
  })

  it.each([500, 503])(
    "normalizes %s server failure as retryable service outage",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("proxy error", { status }))
      )

      await expect(apiRequest("POST", "/api/auth/login")).rejects.toMatchObject(
        {
          status,
          code: "service_unavailable",
          message: "Service unavailable. Check connection and retry.",
        }
      )
    }
  )

  it("normalizes rejected fetch as retryable service outage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")))
    )

    await expect(apiRequest("POST", "/api/auth/login")).rejects.toMatchObject({
      status: 0,
      code: "service_unavailable",
      message: "Service unavailable. Check connection and retry.",
    })
  })

  it("parses API error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: "forbidden", message: "not permitted" },
            }),
            { status: 403, headers: { "Content-Type": "application/json" } }
          )
      )
    )

    await expect(
      apiRequest("GET", "/api/reports/profit-and-loss")
    ).rejects.toMatchObject({
      name: "ApiRequestError",
      status: 403,
      code: "forbidden",
      message: "not permitted",
    })
    await expect(
      apiRequest("GET", "/api/reports/profit-and-loss")
    ).rejects.toBeInstanceOf(ApiRequestError)
  })
})
