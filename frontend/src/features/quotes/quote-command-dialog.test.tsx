import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import type { SalesWorkItem } from "@/lib/types"
import { QuoteCommandDialog } from "./quote-command-dialog"
import { defaultQuoteValidUntil } from "./quote-issue-defaults"
import {
  defaultQuoteOffer,
  readOfferEdits,
  writeOfferEdits,
  type QuoteOffer,
} from "./quote-offer"
import { plannedSale } from "./quotes-test-support"
import type { QuoteRevisionCommandState } from "./use-quote-revision-command"

afterEach(() => sessionStorage.clear())

describe("quote offer defaults", () => {
  // 8 Oct 2026 22:30 in Qatar (19:30 UTC).
  const now = Date.parse("2026-10-08T19:30:00Z")

  it("ends on the configured Qatar day, falls back to seven days and keeps draft edits", () => {
    expect(defaultQuoteValidUntil(10, now)).toBe("2026-10-18T23:59")
    expect(defaultQuoteValidUntil(1, now)).toBe("2026-10-09T23:59")
    expect(defaultQuoteValidUntil(null, now)).toBe("2026-10-15T22:30")
    expect(defaultQuoteValidUntil(undefined, now)).toBe("2026-10-15T22:30")
    expect(
      defaultQuoteOffer(
        { quote_validity_days: 10, quote_default_terms: "50% deposit." },
        now
      )
    ).toEqual({
      validUntil: "2026-10-18",
      terms: "50% deposit.",
      reference: "",
    })
    expect(defaultQuoteOffer(null, now).terms).toBe("")

    writeOfferEdits("work-1", { reference: "PO-7" })
    expect(readOfferEdits("work-1")).toEqual({ reference: "PO-7" })
    expect(readOfferEdits("work-2")).toEqual({})
    writeOfferEdits("work-1", null)
    expect(readOfferEdits("work-1")).toEqual({})
  })
})

const offer: QuoteOffer = {
  validUntil: "2099-01-15",
  terms: "  50% deposit on order.  ",
  reference: " PO-7 ",
}

function renderIssue(
  workPatch: Partial<SalesWorkItem> = {},
  issueOffer: QuoteOffer | undefined = offer
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(keys.settings, {})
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
        work={{ ...plannedSale(), revalidation_token: "token-1", ...workPatch }}
        offer={issueOffer}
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

const equalTotals = {
  keep_preview: { gross: "24.00", discount: "0.00", net: "24.00" },
  refresh_preview: { gross: "24.00", discount: "0.00", net: "24.00" },
  refresh_revalidation_token: "refresh-token",
}

describe("Send quote", () => {
  it("sends the editor's offer at the saved prices when the totals are equal", async () => {
    const { user, run } = renderIssue(equalTotals)
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(screen.getByText(/Total ·/)).toHaveTextContent("QAR 24.00")
    await user.click(screen.getByRole("button", { name: "Send quote" }))
    expect(run).toHaveBeenCalledWith({
      kind: "issue",
      body: {
        idempotency_key: expect.stringMatching(/^quote-issue-/),
        expected_version: plannedSale().version,
        revalidation_token: "token-1",
        price_action: "keep",
        expires_at: "2099-01-15T20:59:00.000Z",
        terms: "50% deposit on order.",
        customer_reference: "PO-7",
      },
    })
  })

  it("sends the current-price token when staff choose current prices", async () => {
    const { user, run } = renderIssue({
      ...equalTotals,
      refresh_preview: { gross: "30.00", discount: "0.00", net: "30.00" },
    })
    expect(
      screen.getByRole("radio", { name: /Keep saved prices/ })
    ).toBeChecked()
    await user.click(screen.getByRole("radio", { name: /Use current prices/ }))
    await user.click(screen.getByRole("button", { name: "Send quote" }))
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          price_action: "refresh",
          revalidation_token: "refresh-token",
        }),
      })
    )
  })

  it("refuses to send without a future Valid until", async () => {
    const { user, run } = renderIssue(equalTotals, {
      ...offer,
      validUntil: "2020-01-01",
    })
    await user.click(screen.getByRole("button", { name: "Send quote" }))
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Choose a future Valid until date/
    )
    expect(run).not.toHaveBeenCalled()
  })
})
