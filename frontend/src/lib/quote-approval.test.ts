import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  approveCustomerQuote,
  captureQuoteToken,
  clearQuoteToken,
  fetchCustomerQuote,
} from "./quote-approval"
import { sessionRuntime } from "./session-runtime"
afterEach(() => {
  clearQuoteToken()
  window.history.replaceState(null, "", "/")
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
})
describe("purpose-bound customer approval", () => {
  it("removes fragment credentials from history and retains them only in memory for StrictMode", () => {
    const state = { key: "existing-history" }
    window.history.replaceState(
      state,
      "",
      "/quotes/business/quote#token=private-link-token"
    )
    expect(captureQuoteToken()).toBe("private-link-token")
    expect(window.location.hash).toBe("")
    expect(window.history.state).toEqual(state)
    expect(captureQuoteToken()).toBe("private-link-token")
    clearQuoteToken()
    expect(captureQuoteToken()).toBeNull()
  })
  it("rejects malformed or oversized credentials and still clears the fragment", () => {
    for (const token of ["bad token", "a".repeat(2049)]) {
      window.history.replaceState(
        null,
        "",
        `/quotes/business/quote#token=${encodeURIComponent(token)}`
      )
      expect(captureQuoteToken()).toBeNull()
      expect(window.location.hash).toBe("")
    }
  })
  it("sends no staff session or business hints and binds approval to reviewed revision, recipient and consent", async () => {
    sessionRuntime.beginCheck()
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    await fetchCustomerQuote("business", "quote", "grant-token")
    const body = {
      idempotency_key: "original",
      expected_version: 4,
      revision_id: "revision",
      snapshot_hash: "a".repeat(64),
      recipient_email: "recipient@example.test",
      signer_name: "Customer",
      consent: true as const,
      consent_version: "v1",
    }
    await approveCustomerQuote("business", "quote", "grant-token", body)
    expect(fetch.mock.calls).toHaveLength(2)
    expect(fetch.mock.calls[1]).toEqual([
      "/api/public/businesses/business/quotes/quote/approve",
      expect.objectContaining({
        credentials: "omit",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          Authorization: "Bearer grant-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    ])
  })
})
