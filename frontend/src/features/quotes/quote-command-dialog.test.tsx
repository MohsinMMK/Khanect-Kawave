import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem } from "@/lib/types"
import { QuoteCommandDialog } from "./quote-command-dialog"
import type { QuoteOffer } from "./quote-offer"
import { plannedSale } from "./quotes-test-support"
import type { QuoteRevisionCommandState } from "./use-quote-revision-command"

const offer: QuoteOffer = {
  validUntil: "2099-01-15",
  terms: "  50% deposit on order.  ",
  reference: " PO-7 ",
}

function renderIssue(
  workPatch: Partial<SalesWorkItem> = {},
  issueOffer: QuoteOffer | undefined = offer,
  commandPatch: Partial<QuoteRevisionCommandState> = {}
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
    ...commandPatch,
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

describe("Refused quote action", () => {
  it("shows the server's reason with the reload step under it", () => {
    const reason =
      "Some items are no longer available. Approving does not reserve stock."
    renderIssue(equalTotals, offer, {
      needsReview: true,
      error: new ApiRequestError(reason, 409, "conflict"),
    })
    const alert = screen.getByText(reason).closest('[role="alert"]')
    expect(alert).toHaveTextContent(
      "Reload the quote and check the latest details before another action."
    )
    expect(
      screen.getByRole("button", { name: "Reload for review" })
    ).toBeInTheDocument()
  })

  it("keeps only the reload step for a version conflict", () => {
    renderIssue(equalTotals, offer, {
      needsReview: true,
      error: new ApiRequestError(
        "This changed since you opened it. Reload and try again.",
        409,
        "version_conflict"
      ),
    })
    expect(
      screen.getByText(
        "Reload the quote and check the latest details before another action."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        "This changed since you opened it. Reload and try again."
      )
    ).not.toBeInTheDocument()
  })
})
