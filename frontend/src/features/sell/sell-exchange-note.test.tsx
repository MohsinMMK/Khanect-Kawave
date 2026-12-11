import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vite-plus/test"

import { SellExchangeNote } from "./sell-exchange-note"

afterEach(() => vi.unstubAllGlobals())

it("says what changes hands, leaving out what came off the account", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: "r1",
            doc_number: "SR-1",
            settlements: [
              { id: "a", method: "cash", amount: "100.00" },
              { id: "b", method: "on_account", amount: "50.00" },
            ],
          }),
          { headers: { "content-type": "application/json" } }
        )
    )
  )
  const client = new QueryClient()
  const note = (total: string | null) => (
    <QueryClientProvider client={client}>
      <SellExchangeNote returnId="r1" saleTotal={total} />
    </QueryClientProvider>
  )
  const { rerender } = render(note(null))
  expect(await screen.findByText(/100\.00 back on SR-1/)).toBeInTheDocument()
  expect(screen.getByText(/Choose the new items/)).toBeInTheDocument()
  rerender(note("130.00"))
  expect(screen.getByText(/customer pays .*30\.00 more/)).toBeInTheDocument()
  rerender(note("80.00"))
  expect(screen.getByText(/Give the customer .*20\.00/)).toBeInTheDocument()
  rerender(note("100.00"))
  expect(screen.getByText(/Nothing more to pay/)).toBeInTheDocument()
})
