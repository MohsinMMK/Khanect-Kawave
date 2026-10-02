import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { apiRequest } from "./http"
import { BusinessScopeChangedError } from "./business-scope"
import { sessionRuntime } from "./session-runtime"
const user = {
  id: "a",
  username: "staff",
  role: "owner" as const,
  business_context: {
    business_id: "business-a",
    identity_id: "a",
    credential_version: 1,
    membership_version: 1,
    context_key: "a".repeat(64),
  },
  current_business: { business_id: "business-a", display_name: "A" },
}
afterEach(() => {
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
})
describe("session-pinned HTTP boundary", () => {
  it("sends server-observed business and rejects a conflicting editor hint before dispatch", async () => {
    sessionRuntime.adopt(user, true)
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    await apiRequest("GET", "/api/documents/a")
    expect(fetch.mock.calls[0]).toEqual([
      "/api/documents/a",
      expect.objectContaining({
        headers: expect.objectContaining({
          "X-Kawave-Expected-Business": "business-a",
          "X-Kawave-Business-Context": "a".repeat(64),
        }),
      }),
    ])
    await expect(
      apiRequest("POST", "/api/sales", {
        headers: { "X-Kawave-Expected-Business": "old-business" },
      })
    ).rejects.toBeInstanceOf(BusinessScopeChangedError)
    expect(fetch).toHaveBeenCalledOnce()
  })
  it("rejects a response that finishes after business switch", async () => {
    sessionRuntime.adopt(user, true)
    let resolve!: (response: Response) => void
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((accept) => {
            resolve = accept
          })
      )
    )
    const operation = apiRequest("GET", "/api/documents/a")
    sessionRuntime.adopt(
      { ...user, current_business: { business_id: "b", display_name: "B" } },
      true
    )
    const outcome = expect(operation).rejects.toBeInstanceOf(
      BusinessScopeChangedError
    )
    resolve(new Response('{"private":"old-business"}', { status: 200 }))
    await outcome
  })
  it("omits session cookies, CSRF and business hints for a public token flow even during session change", async () => {
    sessionRuntime.beginCheck()
    document.cookie = "khanect_csrf=private; path=/"
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    await apiRequest("POST", "/api/auth/invitations/inspect", {
      anonymous: true,
      body: { token: "fixture-token" },
    })
    expect(fetch.mock.calls[0]).toEqual([
      expect.any(String),
      expect.objectContaining({
        credentials: "omit",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
      }),
    ])
    document.cookie =
      "khanect_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/"
  })
})

describe("private PDF boundary", () => {
  it("pins binary requests and refuses non-PDF responses", async () => {
    const { apiBlob } = await import("./http")
    sessionRuntime.adopt(user, true)
    const fetch = vi.fn(
      async () =>
        new Response("private html", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        })
    )
    vi.stubGlobal("fetch", fetch)
    await expect(
      apiBlob("/api/documents/a/artifacts/file/download")
    ).rejects.toMatchObject({ code: "artifact_integrity" })
    expect(fetch.mock.calls[0]).toEqual([
      expect.any(String),
      expect.objectContaining({
        credentials: "include",
        cache: "no-store",
        headers: expect.objectContaining({
          Accept: "application/pdf",
          "X-Kawave-Business-Context": "a".repeat(64),
        }),
      }),
    ])
    await expect(
      apiBlob("/api/documents/a/artifacts/file/download", {
        headers: { "X-Kawave-Business-Context": "b".repeat(64) },
      })
    ).rejects.toBeInstanceOf(BusinessScopeChangedError)
    expect(fetch).toHaveBeenCalledOnce()
  })
  it("rejects late PDF bytes after switching authority", async () => {
    const { apiBlob } = await import("./http")
    sessionRuntime.adopt(user, true)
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
    const request = apiBlob("/api/documents/a/artifacts/file/download")
    const outcome = expect(request).rejects.toBeInstanceOf(
      BusinessScopeChangedError
    )
    sessionRuntime.adopt(null, true)
    finish(
      new Response("%PDF-1.4", {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      })
    )
    await outcome
  })
})
