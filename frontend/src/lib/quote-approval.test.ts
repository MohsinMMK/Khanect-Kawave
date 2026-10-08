import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  approveCustomerQuote,
  captureQuoteToken,
  clearQuoteToken,
  declineCustomerQuote,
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

describe("customer decline adapter", () => {
  it("posts the bound decline anonymously with only the link bearer", async () => {
    sessionRuntime.beginCheck()
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    const body = {
      idempotency_key: "decline-key",
      expected_version: 4,
      revision_id: "revision",
      snapshot_hash: "a".repeat(64),
      recipient_email: "recipient@example.test",
      reason: "Too expensive",
    }
    await declineCustomerQuote("business", "quote", "grant-token", body)
    expect(fetch.mock.calls[0]).toEqual([
      "/api/public/businesses/business/quotes/quote/decline",
      expect.objectContaining({
        method: "POST",
        credentials: "omit",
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

describe("staff quote revision artifact/history adapters", () => {
  it("uses finalized S3 revision-scoped endpoints with S5 payloads and no ledger or retry endpoint substitution", async () => {
    const {
      listQuoteDeliveries,
      fetchQuoteDelivery,
      createQuoteArtifact,
      fetchQuoteArtifact,
    } = await import("./quote-approval")
    sessionRuntime.adopt(
      {
        id: "staff",
        username: "staff",
        role: "owner",
        current_business: { business_id: "business", display_name: "Business" },
        business_context: {
          business_id: "business",
          identity_id: "staff",
          credential_version: 1,
          membership_version: 1,
          context_key: "a".repeat(64),
        },
      },
      true
    )
    const fetch = vi.fn(
      async (_input: string, _init?: RequestInit) =>
        new Response("{}", { status: 200 })
    )
    vi.stubGlobal("fetch", fetch)
    await listQuoteDeliveries("quote", "revision")
    await fetchQuoteDelivery("quote", "revision", "delivery")
    const body = {
      expected_snapshot_version: 2,
      idempotency_key: "same-key",
      selection: {
        template: "detailed" as const,
        template_version: 1 as const,
        paper: "a4" as const,
      },
    }
    await createQuoteArtifact("quote", "revision", body)
    await fetchQuoteArtifact("quote", "revision", "artifact")
    const paths = fetch.mock.calls.map(([path]) => path)
    expect(paths).toEqual([
      "/api/sales-work/quote/quote-revisions/revision/deliveries",
      "/api/sales-work/quote/quote-revisions/revision/deliveries/delivery",
      "/api/sales-work/quote/quote-revisions/revision/artifacts",
      "/api/sales-work/quote/quote-revisions/revision/artifacts/artifact",
    ])
    expect(fetch.mock.calls[2]).toEqual([
      paths[2],
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(body),
        headers: expect.objectContaining({
          "X-Kawave-Business-Context": "a".repeat(64),
        }),
      }),
    ])
    expect(
      paths.every(
        (path) =>
          !path.startsWith("/api/documents/") && !path.endsWith("/retry")
      )
    ).toBe(true)
  })
})
