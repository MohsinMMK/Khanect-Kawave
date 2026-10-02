import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { apiRequest, apiText, readCsrfToken } from "./http"
import { BusinessScopeController } from "./business-scope"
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

describe("HTTP revision and workspace recovery", () => {
  it("retains validated field errors and current revision from the existing envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "conflict",
                message: "Review the newer revision",
                details: { current_version: 7 },
                request_id: "request-1",
                field_errors: { memo: "Too long", invalid: 123 },
              },
            }),
            { status: 409 }
          )
      )
    )
    await expect(
      apiRequest("PUT", "/api/sales-work/one")
    ).rejects.toMatchObject({
      status: 409,
      code: "conflict",
      currentVersion: 7,
      requestId: "request-1",
      fieldErrors: { memo: "Too long" },
    })
  })
  it.each(["json", "csv"])(
    "rejects late old-business %s responses instead of exposing their data",
    async (format) => {
      const controller = new BusinessScopeController()
      controller.activate({ businessId: "a", membershipId: "a-member" })
      const captured = controller.capture()
      let finish!: (response: Response) => void
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              finish = resolve
            })
        )
      )
      const pending =
        format === "json"
          ? apiRequest("GET", "/api/documents", {
              assertCurrent: captured.assertCurrent,
            })
          : apiText("GET", "/api/reports.csv", {
              assertCurrent: captured.assertCurrent,
            })
      controller.activate({ businessId: "b", membershipId: "b-member" })
      finish(
        new Response(
          format === "json" ? JSON.stringify({ private: "a" }) : "private,a"
        )
      )
      await expect(pending).rejects.toMatchObject({
        name: "BusinessScopeChangedError",
      })
    }
  )
  it("passes abort signals and distinguishes cancellation from network failure", async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => {
      controller.abort()
      throw new DOMException("Aborted", "AbortError")
    })
    vi.stubGlobal("fetch", fetchMock)
    await expect(
      apiRequest("GET", "/api/documents", { signal: controller.signal })
    ).rejects.toMatchObject({ code: "request_cancelled" })
    expect(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].signal
    ).toBe(controller.signal)
  })
})
