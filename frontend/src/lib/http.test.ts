import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  apiRequest,
  apiText,
  isDefiniteRejection,
  readCsrfToken,
  requiredStepPath,
} from "./http"
import { BusinessScopeController } from "./business-scope"
import { ApiRequestError } from "./http"

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie =
    "khanect_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/"
})

describe("http client", () => {
  it("reads the CSRF cookie, sends it on mutating calls and skips it on login", async () => {
    expect(readCsrfToken("khanect_csrf=abc%2Fdef; other=1")).toBe("abc/def")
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

    await apiRequest("POST", "/api/auth/login", {
      skipCsrf: true,
      body: { username: "o", password: "x" },
    })
    const loginCall = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ]
    const loginHeaders = loginCall[1].headers as Record<string, string>
    expect(loginHeaders["X-CSRF-Token"]).toBeUndefined()
  })

  it("sends Console calls with the Console CSRF cookie and no shop headers", async () => {
    document.cookie = "khanect_csrf=shop-token; path=/"
    document.cookie = "khanect_console_csrf=console-token; path=/"
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetchMock)

    await apiRequest("POST", "/api/console/auth/sign-out")

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const headers = call[1].headers as Record<string, string>
    expect(headers["X-CSRF-Token"]).toBe("console-token")
    expect(headers["X-Kawave-Business-Context"]).toBeUndefined()
    expect(headers["X-Kawave-Expected-Business"]).toBeUndefined()
    expect(call[1].credentials).toBe("include")
    document.cookie =
      "khanect_console_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/"
  })

  it("sends an unfinished account step to its page without a loop", () => {
    expect(requiredStepPath("password_required", "/sales")).toBe(
      "/create-password"
    )
    expect(requiredStepPath("password_required", "/create-password")).toBe(null)
    expect(requiredStepPath("access_pending", "/")).toBe("/access")
    // Setup stays open while the shop waits; the waiting page is the target.
    expect(requiredStepPath("access_pending", "/onboarding")).toBe(null)
    expect(requiredStepPath("access_pending", "/access")).toBe(null)
    // The first-password page sends a waiting shop on to /access itself.
    expect(requiredStepPath("access_pending", "/create-password")).toBe(null)
    // Console pages have their own accounts; a shop's steps never move them.
    expect(requiredStepPath("access_pending", "/console")).toBe(null)
    expect(requiredStepPath("password_required", "/console/b-1")).toBe(null)
    expect(requiredStepPath("access_pending", "/console/profile")).toBe(null)
    expect(requiredStepPath("forbidden", "/")).toBe(null)
  })

  it("treats unfinished account steps and credit-limit refusals as definite rejections at their own status", () => {
    for (const code of ["password_required", "access_pending"]) {
      expect(isDefiniteRejection(new ApiRequestError("held", 403, code))).toBe(
        true
      )
      expect(isDefiniteRejection(new ApiRequestError("held", 409, code))).toBe(
        false
      )
    }
    const refusal = (status: number, code: string) =>
      isDefiniteRejection(new ApiRequestError("over", status, code))
    expect(refusal(409, "credit_limit_exceeded")).toBe(true)
    expect(refusal(400, "credit_reason_required")).toBe(true)
    expect(refusal(400, "credit_limit_exceeded")).toBe(false)
    expect(refusal(409, "credit_reason_required")).toBe(false)
  })

  it("normalizes 500 and 503 failures, hidden server codes and rejected fetch as retryable service outage", async () => {
    for (const status of [500, 503]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("proxy error", { status }))
      )

      await expect(
        apiRequest("POST", "/api/auth/login"),
        `status ${status}`
      ).rejects.toMatchObject({
        status,
        code: "service_unavailable",
        message: "Service unavailable. Check connection and retry.",
      })
    }

    // Other server failure codes stay behind the outage message.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: "internal", message: "database exploded" },
            }),
            { status: 500, headers: { "Content-Type": "application/json" } }
          )
      )
    )
    await expect(apiRequest("POST", "/api/sales")).rejects.toMatchObject({
      status: 500,
      code: "service_unavailable",
      message: "Service unavailable. Check connection and retry.",
    })

    // A rejected fetch is an outage too.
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

  it("keeps the backend's try-again reason and leaves the outcome uncertain", async () => {
    const message =
      "Another change was saving at the same time. Nothing was saved. Try again."
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: "try_again", message, request_id: "req-1" },
            }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          )
      )
    )

    const error = await apiRequest("POST", "/api/sales").catch(
      (caught: unknown) => caught
    )
    expect(error).toMatchObject({
      status: 503,
      code: "try_again",
      message,
      requestId: "req-1",
    })
    // Not a definite rejection: a retry must resend the same idempotency key.
    expect(isDefiniteRejection(error)).toBe(false)
  })

  it("gives the pool_saturated and statement_timeout 503s their calm retry messages", async () => {
    for (const [code, message] of [
      ["pool_saturated", "The system is busy. Try again in a moment."],
      [
        "statement_timeout",
        "This took too long to finish. Try again; for a report, choose a shorter date range.",
      ],
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(JSON.stringify({ error: { code, message: "" } }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            })
        )
      )

      const error = await apiRequest("POST", "/api/sales").catch(
        (caught: unknown) => caught
      )
      expect(error).toMatchObject({ status: 503, code, message })
      expect(isDefiniteRejection(error)).toBe(false)
    }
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
  it("retains validated field errors, per-field codes and the current revision from the envelope", async () => {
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

    // Per-field codes come from details.fields.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "validation_failed",
                message: "Check the permissions",
                details: { fields: { backdate: "not_adjustable", bad: 1 } },
              },
            }),
            { status: 400 }
          )
      )
    )
    await expect(
      apiRequest("PUT", "/api/business/staff/u1/permissions")
    ).rejects.toMatchObject({
      status: 400,
      fieldErrors: { backdate: "not_adjustable" },
    })
  })
  it("rejects late old-business json and csv responses instead of exposing their data", async () => {
    for (const format of ["json", "csv"]) {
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
      await expect(pending, format).rejects.toMatchObject({
        name: "BusinessScopeChangedError",
      })
    }
  })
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

describe("definite application rejection", () => {
  const basePairs: readonly (readonly [number, string])[] = [
    [400, "validation_failed"],
    [401, "unauthenticated"],
    [403, "forbidden"],
    [403, "csrf_rejected"],
    [404, "not_found"],
    [409, "conflict"],
    [409, "period_closed"],
    [409, "version_conflict"],
  ]

  it("recognizes only each listed status and code pair", () => {
    for (const [status, code] of basePairs) {
      expect(
        isDefiniteRejection(new ApiRequestError("rejected", status, code)),
        `${status} ${code}`
      ).toBe(true)
      for (const mismatchedStatus of [0, 400, 401, 403, 404, 409, 500, 503]) {
        if (mismatchedStatus === status) continue
        expect(
          isDefiniteRejection(
            new ApiRequestError("uncertain", mismatchedStatus, code),
            { 400: [code], 401: [code], 403: [code], 404: [code], 409: [code] }
          ),
          `${code} at ${mismatchedStatus}`
        ).toBe(false)
      }
    }
  })

  it("keeps unknown codes and key mismatches uncertain at 400, 409, 500 and 503, and non-API errors uncertain", () => {
    for (const status of [400, 409, 500, 503]) {
      expect(
        isDefiniteRejection(
          new ApiRequestError("unknown", status, "unknown_code")
        ),
        `unknown_code at ${status}`
      ).toBe(false)
      expect(
        isDefiniteRejection(
          new ApiRequestError("mismatch", status, "idempotency_mismatch"),
          { 400: ["idempotency_mismatch"], 409: ["idempotency_mismatch"] }
        ),
        `idempotency_mismatch at ${status}`
      ).toBe(false)
    }
    const errors: unknown[] = [
      new TypeError("Failed to fetch"),
      { status: 400, code: "validation_failed" },
      null,
      undefined,
    ]
    for (const error of errors) {
      expect(isDefiniteRejection(error), String(error)).toBe(false)
    }
  })

  it("requires the explicit journal opt-in at HTTP 400 and team opt-in at HTTP 409", () => {
    for (const status of [0, 400, 409, 500, 503]) {
      const error = new ApiRequestError(
        "unbalanced",
        status,
        "unbalanced_journal"
      )
      expect(isDefiniteRejection(error), `no opt-in at ${status}`).toBe(false)
      expect(
        isDefiniteRejection(error, { 400: ["unbalanced_journal"] }),
        `opt-in at ${status}`
      ).toBe(status === 400)
    }
    for (const status of [0, 400, 409, 500, 503]) {
      const error = new ApiRequestError(
        "last admin",
        status,
        "last_active_admin"
      )
      expect(isDefiniteRejection(error), `no opt-in at ${status}`).toBe(false)
      expect(
        isDefiniteRejection(error, { 409: ["last_active_admin"] }),
        `team opt-in at ${status}`
      ).toBe(status === 409)
      expect(
        isDefiniteRejection(error, { 400: ["unbalanced_journal"] }),
        `journal opt-in at ${status}`
      ).toBe(false)
    }
  })
})
