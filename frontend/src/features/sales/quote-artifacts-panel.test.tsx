import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  QuoteArtifactsPanel,
  type QuoteArtifactRevision,
} from "./quote-artifacts-panel"
import type { DocumentDelivery } from "@/lib/document-delivery"
const quote: QuoteArtifactRevision = {
  quote_id: "quote",
  revision_id: "revision",
  revision_number: 2,
  snapshot_hash: "a".repeat(64),
  snapshot: {
    business: {
      display_name: "Recorded business",
      legal_name: null,
      address: null,
      phone: null,
      email: null,
    },
    customer: null,
    quote_number: "QT-42",
    currency: "QAR",
    tax_label: "Not a tax invoice",
    terms: null,
    payment_terms_days: null,
    customer_reference: null,
    lines: [],
    gross: "0.00",
    discount: "0.00",
    net: "0.00",
  },
}
const delivery: DocumentDelivery = {
  id: "delivery",
  document_id: "quote",
  snapshot_version: 2,
  snapshot_checksum: quote.snapshot_hash,
  artifact_id: null,
  recipient: { email: "recipient@example.test", display_name: null },
  version: 1,
  status: "provider_accepted",
  attempts: 1,
  max_attempts: 3,
  retry_at: null,
  provider_message_id: "provider-id",
  provider_accepted_at: "2026-10-02T18:00:00Z",
  delivered_confirmed_at: null,
  local_captured_at: null,
  last_error_code: null,
  created_at: "2026-10-02T18:00:00Z",
  updated_at: "2026-10-02T18:00:00Z",
}
afterEach(() => vi.unstubAllGlobals())
function show(canReadHistory = true) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <QuoteArtifactsPanel
        quote={quote}
        canExport={false}
        canReadHistory={canReadHistory}
        onReload={async () => quote}
      />
    </QueryClientProvider>
  )
}
describe("staff quote delivery history", () => {
  it("shows provider acceptance without claiming inbox receipt or exposing an unsupported retry", async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify([delivery]), { status: 200 })
    )
    vi.stubGlobal("fetch", fetch)
    show()
    expect(
      await screen.findByText(
        "Accepted by email provider · receipt unconfirmed"
      )
    ).toBeInTheDocument()
    expect(screen.getByText("recipient@example.test")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /retry/i })
    ).not.toBeInTheDocument()
    expect(fetch.mock.calls[0]).toEqual([
      "/api/sales-work/quote/quote-revisions/revision/deliveries",
      expect.anything(),
    ])
  })
  it("refuses a wrong-revision response before showing its recipient", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              {
                ...delivery,
                snapshot_checksum: "b".repeat(64),
                recipient: {
                  email: "foreign@example.test",
                  display_name: null,
                },
              },
            ]),
            { status: 200 }
          )
      )
    )
    show()
    expect(
      await screen.findByText(
        "Delivery records do not match this quotation revision. Reload before continuing."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("foreign@example.test")).not.toBeInTheDocument()
  })
  it("does not request staff delivery data without its presentation capability", () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    show(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(
      screen.queryByText("Email delivery · revision 2")
    ).not.toBeInTheDocument()
  })
})
