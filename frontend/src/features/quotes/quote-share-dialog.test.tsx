import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { QuoteRevision } from "@/lib/quote-approval"
import { QuoteShareDialog } from "./quote-share-dialog"
import { bodyOf, json, urlOf } from "./quotes-test-support"

function revision(patch: Partial<QuoteRevision> = {}): QuoteRevision {
  return {
    quote_id: "work-1",
    revision_id: "rev-1",
    revision_number: 1,
    version: 4,
    snapshot_hash: "b".repeat(64),
    expires_at: "2099-01-15T20:59:00Z",
    issued_at: "2026-11-01T09:00:00Z",
    state: "pending",
    non_reserving: false,
    render_document_sha256: "a".repeat(64),
    render_document: {} as QuoteRevision["render_document"],
    snapshot: {} as QuoteRevision["snapshot"],
    ...patch,
  }
}

function show(quote = revision()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const onOpenChange = vi.fn()
  const onChanged = vi.fn(async () => undefined)
  render(
    <QueryClientProvider client={client}>
      <QuoteShareDialog
        work={{ id: "work-1", party_id: "customer-1", work_number: "Q-7" }}
        quote={quote}
        open
        onOpenChange={onOpenChange}
        onChanged={onChanged}
      />
    </QueryClientProvider>
  )
  return { onChanged, onOpenChange, user: userEvent.setup() }
}

afterEach(() => vi.unstubAllGlobals())

describe("QuoteShareDialog", () => {
  it("lets staff close after a share the server could not make", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "POST"
          ? json({ error: { code: "unavailable", message: "Down" } }, 503)
          : json([])
      )
    )
    const { onOpenChange, user } = show()
    const dialog = await screen.findByRole("dialog", { name: "Share quote" })
    await user.click(within(dialog).getByRole("button", { name: "Copy link" }))
    expect(
      await within(dialog).findByText(
        "Share links are not set up for this shop yet."
      )
    ).toBeVisible()
    const done = within(dialog).getByRole("button", { name: "Done" })
    expect(done).toBeEnabled()
    await user.click(done)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("reloads the quote when it changed before the share", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "POST"
          ? json({ error: { code: "conflict", message: "Changed" } }, 409)
          : json([])
      )
    )
    const { onChanged, user } = show()
    const dialog = await screen.findByRole("dialog", { name: "Share quote" })
    await user.click(within(dialog).getByRole("button", { name: "Copy link" }))
    expect(
      await within(dialog).findByText(
        "The quote changed. Share again to use the latest."
      )
    ).toBeVisible()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it("explains an expired quote instead of asking the server", async () => {
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    const { user } = show(revision({ expires_at: "2020-01-01T00:00:00Z" }))
    const dialog = await screen.findByRole("dialog", { name: "Share quote" })
    await user.click(
      within(dialog).getByRole("button", { name: "Share on WhatsApp" })
    )
    expect(
      await within(dialog).findByText("This quote has expired")
    ).toBeVisible()
    expect(
      fetchMock.mock.calls.some(
        (call) =>
          (call as unknown[] as [string, RequestInit?])[1]?.method === "POST"
      )
    ).toBe(false)
  })

  it("shares again at the version the revoke returned", async () => {
    const posts: { url: string; body: unknown }[] = []
    const link = {
      id: "grant-1",
      quote_id: "work-1",
      revision_id: "rev-1",
      revision_number: 1,
      channel: "whatsapp",
      scope: "view",
      state: "active",
      recipient_email: null,
      created_at: "2026-11-01T09:00:00Z",
      expires_at: "2099-01-15T20:59:00Z",
      created_by_name: null,
      revoked_at: null,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (init?.method !== "POST") return json([link])
        posts.push({ url, body: bodyOf(init) })
        if (url.endsWith("/revoke"))
          return json({
            quote_id: "work-1",
            revision_id: "rev-1",
            version: 5,
            status: "revoked",
          })
        // The first share is a replay: its address can't be shown again.
        const replay = posts.length === 1
        return json(
          {
            ...link,
            id: replay ? "grant-1" : "grant-2",
            url: replay ? null : "https://example.test/q/abc",
            replayed: replay,
          },
          replay ? 200 : 201
        )
      })
    )
    const { user } = show()
    const dialog = await screen.findByRole("dialog", { name: "Share quote" })
    await user.click(
      within(dialog).getByRole("button", { name: "Share on WhatsApp" })
    )
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Revoke and share again",
      })
    )
    expect(await within(dialog).findByLabelText("Quote link")).toHaveValue(
      "https://example.test/q/abc"
    )
    expect(posts.map((post) => post.url.split("/").pop())).toEqual([
      "share-links",
      "revoke",
      "share-links",
    ])
    expect(posts[0].body).toMatchObject({ expected_version: 4 })
    expect(posts[1].body).toMatchObject({ expected_version: 4 })
    expect(posts[2].body).toMatchObject({
      expected_version: 5,
      channel: "whatsapp",
    })
  })
})
