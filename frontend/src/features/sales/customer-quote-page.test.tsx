import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { clearQuoteToken, type CustomerQuote } from "@/lib/quote-approval"
import { CustomerQuotePage } from "./customer-quote-page"

afterEach(() => {
  clearQuoteToken()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function failure(status: number, code: string) {
  return json({ error: { code, message: code } }, status)
}

function customerQuote(overrides: Partial<CustomerQuote> = {}): CustomerQuote {
  return {
    quote_id: "quote-1",
    revision_id: "revision-1",
    revision_number: 2,
    version: 7,
    snapshot_hash: "c".repeat(64),
    expires_at: "2099-01-01T00:00:00Z",
    state: "pending",
    non_reserving: true,
    render_document_sha256: "d".repeat(64),
    render_document: {} as CustomerQuote["render_document"],
    recipient_email: "maya@example.test",
    consent_version: "v1",
    consent_text: "I accept this quotation.",
    snapshot: {
      business: {
        display_name: "Pearl Mobiles",
        legal_name: null,
        address: "Shop 4, Souq Waqif, Doha",
        phone: null,
        email: "sales@pearl.example",
      },
      customer: {
        display_name: "Maya Stores",
        legal_name: null,
        address: null,
        phone: null,
        email: "maya@example.test",
      },
      quote_number: "QT-000009",
      currency: "QAR",
      tax_label: "Tax not applied",
      terms: null,
      payment_terms_days: null,
      customer_reference: null,
      lines: [
        {
          line_no: 1,
          description: "USB-C Cable",
          sku: "CABLE-1",
          quantity: "2.0000",
          unit_symbol: "pc",
          unit_price: "10.00",
          gross: "20.00",
          discount: "0.00",
          net: "20.00",
        },
      ],
      gross: "20.00",
      discount: "0.00",
      net: "20.00",
    },
    ...overrides,
  }
}

const receipt = {
  decline_id: "decline-1",
  business_id: "business-1",
  quote_id: "quote-1",
  revision_id: "revision-1",
  snapshot_hash: "c".repeat(64),
  version: 8,
  declined_at: "2026-10-08T09:30:00Z",
}

type Call = { url: string; method: string; body: unknown; init?: RequestInit }

function stubPublicQuote({
  quotes = [customerQuote()],
  decline = () => json(receipt),
}: {
  quotes?: CustomerQuote[]
  decline?: (attempt: number) => Response
} = {}) {
  const calls: Call[] = []
  let reads = 0
  let declines = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      calls.push({
        url,
        method,
        init,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      })
      if (url.endsWith("/decline") && method === "POST") {
        declines += 1
        return decline(declines)
      }
      if (url.endsWith("/quotes/quote-1") && method === "GET") {
        const next = quotes[Math.min(reads, quotes.length - 1)]
        reads += 1
        return json(next)
      }
      return failure(404, "not_found")
    })
  )
  return {
    calls,
    declinePosts: () => calls.filter((call) => call.url.endsWith("/decline")),
  }
}

let tokenCounter = 0
function renderCustomerQuote() {
  tokenCounter += 1
  window.history.replaceState(
    null,
    "",
    `/quotes/business-1/quote-1#token=link-token-${tokenCounter}`
  )
  const rootRoute = createRootRoute()
  const quoteRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes/$businessId/$quoteId",
    component: () => (
      <CustomerQuotePage businessId="business-1" quoteId="quote-1" />
    ),
  })
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: () => <p>Login</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([quoteRoute, loginRoute]),
    history: createMemoryHistory({
      initialEntries: ["/quotes/business-1/quote-1"],
    }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

async function openDecline(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Decline" }))
  return screen.findByRole("dialog", { name: "Decline this quotation?" })
}

describe("CustomerQuotePage", () => {
  it("brands the page with the frozen business identity and skips missing contacts", async () => {
    stubPublicQuote()
    renderCustomerQuote()
    const header = (
      await screen.findByRole("heading", { name: "Review quotation", level: 1 })
    ).closest("header")
    expect(header).not.toBeNull()
    const banner = within(header as HTMLElement)
    expect(banner.getByText("Pearl Mobiles")).toBeInTheDocument()
    expect(banner.getByText("Shop 4, Souq Waqif, Doha")).toBeInTheDocument()
    expect(banner.getByText("sales@pearl.example")).toBeInTheDocument()
    expect(screen.queryByText("Khanect Kawave")).toBeNull()
    expect(screen.queryByText(/Powered by/i)).toBeNull()
  })

  it("declines with an optional reason bound to the reviewed revision", async () => {
    const { declinePosts } = stubPublicQuote()
    const user = userEvent.setup()
    renderCustomerQuote()
    const dialog = await openDecline(user)
    await user.type(
      within(dialog).getByLabelText("Reason (optional)"),
      "  Found it cheaper  "
    )
    expect(within(dialog).getByText(/20\/1000 characters/)).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Decline quotation" })
    )
    expect(await screen.findByText("Quotation declined")).toBeInTheDocument()
    expect(declinePosts()).toHaveLength(1)
    const [post] = declinePosts()
    expect(post.url).toBe(
      "/api/public/businesses/business-1/quotes/quote-1/decline"
    )
    expect(post.body).toEqual({
      idempotency_key: expect.any(String),
      expected_version: 7,
      revision_id: "revision-1",
      snapshot_hash: "c".repeat(64),
      recipient_email: "maya@example.test",
      reason: "Found it cheaper",
    })
    expect(post.init).toMatchObject({ credentials: "omit" })
    expect(
      screen.queryByRole("button", { name: "Accept this quotation" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull()
  })

  it("sends no reason when it is left blank", async () => {
    const { declinePosts } = stubPublicQuote()
    const user = userEvent.setup()
    renderCustomerQuote()
    const dialog = await openDecline(user)
    await user.click(
      within(dialog).getByRole("button", { name: "Decline quotation" })
    )
    await waitFor(() => expect(declinePosts()).toHaveLength(1))
    expect((declinePosts()[0].body as { reason: unknown }).reason).toBeNull()
  })

  it("keeps an uncertain decline open and retries the identical command", async () => {
    const { declinePosts } = stubPublicQuote({
      decline: (attempt) =>
        attempt === 1 ? failure(503, "unavailable") : json(receipt),
    })
    const user = userEvent.setup()
    renderCustomerQuote()
    const dialog = await openDecline(user)
    await user.type(within(dialog).getByLabelText("Reason (optional)"), "No")
    await user.click(
      within(dialog).getByRole("button", { name: "Decline quotation" })
    )
    const retry = await within(dialog).findByRole("button", {
      name: "Retry original decline",
    })
    expect(
      within(dialog).getByText(/Retry sends the same decline and request key/)
    ).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Reason (optional)")).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("dialog", { name: "Decline this quotation?" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Accept this quotation",
        hidden: true,
      })
    ).toBeDisabled()
    await user.click(retry)
    expect(await screen.findByText("Quotation declined")).toBeInTheDocument()
    expect(declinePosts()).toHaveLength(2)
    expect(declinePosts()[1].body).toEqual(declinePosts()[0].body)
  })

  it("asks for review after a revision conflict and reloads the quotation", async () => {
    stubPublicQuote({
      quotes: [
        customerQuote(),
        customerQuote({ version: 9, revision_number: 3, revision_id: "r-3" }),
      ],
      decline: () => failure(409, "quote_revision_conflict"),
    })
    const user = userEvent.setup()
    renderCustomerQuote()
    const dialog = await openDecline(user)
    await user.click(
      within(dialog).getByRole("button", { name: "Decline quotation" })
    )
    expect(
      await within(dialog).findByText(/This quotation changed/)
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("button", { name: "Decline quotation" })
    ).toBeDisabled()
    await user.click(
      within(dialog).getByRole("button", { name: "Reload for review" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Decline this quotation?" })
      ).toBeNull()
    )
    expect(
      await screen.findByText(
        /Approval is bound to maya@example.test and revision 3/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled()
  })

  it("retires the link when the server reports it unavailable", async () => {
    stubPublicQuote({ decline: () => failure(404, "quote_link_unavailable") })
    const user = userEvent.setup()
    renderCustomerQuote()
    const dialog = await openDecline(user)
    await user.click(
      within(dialog).getByRole("button", { name: "Decline quotation" })
    )
    expect(
      await screen.findByText("Quotation link unavailable")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("dialog", { name: "Decline this quotation?" })
    ).toBeNull()
  })

  it("shows the frozen logo, payment details and footer through the link's bearer token", async () => {
    const create = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:frozen-logo")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    const quote = customerQuote()
    quote.snapshot.issuer_presentation = {
      logo: {
        asset_id: "asset-1",
        sha256: "a".repeat(64),
        mime: "image/png",
      },
      payment_details: "QNB 1234\nIBAN QA00",
      return_policy: "Returns within 7 days.",
      footer_text: "Thank you!",
    }
    const logoRequests: RequestInit[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/quotes/quote-1/logo")) {
          logoRequests.push(init ?? {})
          return new Response(new Blob([new Uint8Array([137, 80])]), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          })
        }
        if (url.endsWith("/quotes/quote-1")) return json(quote)
        return failure(404, "not_found")
      })
    )
    const view = renderCustomerQuote()
    const header = (
      await screen.findByRole("heading", { name: "Review quotation", level: 1 })
    ).closest("header") as HTMLElement
    await waitFor(() =>
      expect(header.querySelector("img")).toHaveAttribute(
        "src",
        "blob:frozen-logo"
      )
    )
    expect(logoRequests).toHaveLength(1)
    expect(logoRequests[0]?.credentials).toBe("omit")
    const logoHeaders = logoRequests[0]?.headers as
      | Record<string, string>
      | undefined
    expect(logoHeaders?.Authorization).toMatch(/^Bearer link-token-/)
    expect(create).toHaveBeenCalledOnce()
    expect(screen.getByText("Payment details")).toBeInTheDocument()
    expect(screen.getByText(/QNB 1234/)).toBeInTheDocument()
    expect(screen.getByText("Returns within 7 days.")).toBeInTheDocument()
    expect(screen.getByText("Thank you!")).toBeInTheDocument()
    view.unmount()
    expect(revoke).toHaveBeenCalledWith("blob:frozen-logo")
    create.mockRestore()
    revoke.mockRestore()
  })

  it("requests no logo when the revision froze none", async () => {
    const { calls } = stubPublicQuote()
    renderCustomerQuote()
    await screen.findByText("USB-C Cable")
    expect(calls.some((call) => call.url.endsWith("/logo"))).toBe(false)
    expect(screen.queryByText("Payment details")).toBeNull()
  })

  it("shows an already declined quotation without approval controls", async () => {
    stubPublicQuote({
      quotes: [
        customerQuote({
          state: "declined",
          declined_at: "2026-10-05T07:15:00Z",
        }),
      ],
    })
    renderCustomerQuote()
    expect(await screen.findByText("Quotation declined")).toBeInTheDocument()
    expect(
      screen.getByText(/This quotation was declined on/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Accept this quotation" })
    ).toBeNull()
  })
})
