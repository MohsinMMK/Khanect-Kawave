import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { QuoteArtifactRevision } from "./quote-delivery-history"
import { QuotePdfDialog } from "./quote-pdf-dialog"
import { deferredResponse, json, urlOf } from "./quotes-test-support"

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

const settings = {
  shop_name: "Kawave",
  base_currency: "QAR",
  money_scale: 2,
  rounding_mode: "half_away",
  document_paper_default: "a5",
}

afterEach(() => vi.unstubAllGlobals())

/** Serves the shop settings when the test releases them. */
function stubSettings() {
  const response = deferredResponse()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      urlOf(input).endsWith("/api/settings") ? response.promise : json({})
    )
  )
  return () => response.resolve(json(settings))
}

function show() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <QuotePdfDialog
        open
        onOpenChange={() => undefined}
        quote={quote}
        onReload={async () => quote}
      />
    </QueryClientProvider>
  )
}

describe("QuotePdfDialog paper", () => {
  it("starts at the Invoices & quotes default paper unless one was chosen first", async () => {
    const release = stubSettings()
    show()
    const paper = screen.getByLabelText("Quote PDF paper")
    expect(paper).toHaveTextContent("A4")
    release()
    await waitFor(() => expect(paper).toHaveTextContent("A5"))
    cleanup()

    // A paper chosen before the settings arrive is kept.
    const releaseLate = stubSettings()
    const user = userEvent.setup()
    show()
    const chosen = screen.getByLabelText("Quote PDF paper")
    await user.click(chosen)
    await user.click(
      await screen.findByRole("option", { name: "80 mm thermal" })
    )
    releaseLate()
    await waitFor(() =>
      expect(
        vi
          .mocked(globalThis.fetch)
          .mock.calls.some(([input]) => urlOf(input).endsWith("/api/settings"))
      ).toBe(true)
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(chosen).toHaveTextContent("80 mm thermal")
  })
})
