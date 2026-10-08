import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"
import { QuoteCommandDialog } from "./quote-command-dialog"
import { defaultQuoteValidUntil } from "./quote-issue-defaults"
import { plannedSale } from "./quotes-test-support"
import type { QuoteRevisionCommandState } from "./use-quote-revision-command"

describe("defaultQuoteValidUntil", () => {
  // 8 Oct 2026 22:30 in Qatar (19:30 UTC).
  const now = Date.parse("2026-10-08T19:30:00Z")

  it("ends on the Qatar day the configured validity reaches", () => {
    expect(defaultQuoteValidUntil(10, now)).toBe("2026-10-18T23:59")
    expect(defaultQuoteValidUntil(1, now)).toBe("2026-10-09T23:59")
  })

  it("keeps the seven-days-from-now default without a validity", () => {
    expect(defaultQuoteValidUntil(null, now)).toBe("2026-10-15T22:30")
    expect(defaultQuoteValidUntil(undefined, now)).toBe("2026-10-15T22:30")
  })
})

function renderIssue(settings: Partial<ShopSettings>) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(keys.settings, settings)
  const run = vi.fn(async () => null)
  const command = {
    frozen: false,
    pending: false,
    uncertain: false,
    needsReview: false,
    error: null,
    run,
    retry: vi.fn(),
    reviewed: vi.fn(),
  } as unknown as QuoteRevisionCommandState
  render(
    <QueryClientProvider client={client}>
      <QuoteCommandDialog
        work={{ ...plannedSale(), revalidation_token: "token-1" }}
        quote={undefined}
        action="issue"
        onActionChange={vi.fn()}
        command={command}
        onChanged={vi.fn(async () => undefined)}
        refetchRevision={vi.fn(async () => ({ error: null }))}
        onNotice={vi.fn()}
      />
    </QueryClientProvider>
  )
  return { run, user: userEvent.setup() }
}

describe("Issue detailed quotation defaults", () => {
  it("prefills validity and offered terms from Invoices & quotes settings", async () => {
    const { run, user } = renderIssue({
      quote_validity_days: 10,
      quote_default_terms: "50% deposit on order.",
    })
    expect(screen.getByLabelText("Valid until (Qatar time)")).toHaveValue(
      defaultQuoteValidUntil(10)
    )
    expect(
      screen.getByText(/Prefilled from the 10-day quote validity/)
    ).toBeInTheDocument()
    const terms = screen.getByLabelText("Offered terms (optional)")
    expect(terms).toHaveValue("50% deposit on order.")
    expect(terms).toHaveAccessibleDescription(
      "Default terms from Invoices & quotes settings. Edit or clear them for this quotation."
    )
    await user.type(terms, " Delivery in 3 days.")
    expect(terms).toHaveAccessibleDescription(
      "Edited for this quotation. The default terms in settings are unchanged."
    )
    await user.click(screen.getByRole("button", { name: "Issue revision" }))
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "issue",
        body: expect.objectContaining({
          terms: "50% deposit on order. Delivery in 3 days.",
        }),
      })
    )
  })

  it("starts empty with the seven-day default when nothing is configured", () => {
    renderIssue({ quote_validity_days: null, quote_default_terms: null })
    expect(screen.getByLabelText("Offered terms (optional)")).toHaveValue("")
    expect(screen.queryByText(/Prefilled from the/)).toBeNull()
    const expiry = screen.getByLabelText("Valid until (Qatar time)")
    expect((expiry as HTMLInputElement).value).not.toMatch(/T23:59$/)
  })
})
