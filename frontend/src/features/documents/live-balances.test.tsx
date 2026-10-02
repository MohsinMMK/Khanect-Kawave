import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { LiveBalances } from "./live-balances"
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))
afterEach(() => vi.unstubAllGlobals())
function show(customerSide = true) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <LiveBalances
        documentId="invoice"
        partyId="party"
        customerSide={customerSide}
      />
    </QueryClientProvider>
  )
}
describe("live residual balance", () => {
  it("shows exact original, allocated and remaining amounts separately without inferring paid status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              business_id: "business",
              document_id: "invoice",
              allocation_detail_availability: "partial_for_role",
              balances: [
                {
                  entry_id: "receivable",
                  entry_kind: "receivable",
                  original_amount: "100.00",
                  allocated_amount: "25.00",
                  open_amount: "75.00",
                  allocations: [],
                },
              ],
            }),
            { status: 200 }
          )
      )
    )
    const view = show()
    expect(await screen.findByText("Remaining")).toBeInTheDocument()
    const remaining = screen.getByText("Remaining").closest("div")!
    expect(within(remaining).getByText("QAR 75.00")).toBeInTheDocument()
    expect(view.container).toHaveTextContent("QAR 100.00")
    expect(view.container).toHaveTextContent("QAR 25.00")
    expect(view.container).not.toHaveTextContent("Paid")
    expect(
      screen.getByText(
        "Some allocation details are unavailable for your access."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("Record customer payment")).toBeInTheDocument()
  })
  it("keeps supplier payment actions separate even when the same party has both roles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              business_id: "business",
              document_id: "invoice",
              balances: [],
              allocation_detail_availability: "available",
            }),
            { status: 200 }
          )
      )
    )
    show(false)
    expect(
      await screen.findByText(
        "No ledger balance entries are recorded for this document."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("Current supplier balance")).toBeInTheDocument()
    expect(screen.getByText("Record supplier payment")).toBeInTheDocument()
    expect(
      screen.queryByText("Record customer payment")
    ).not.toBeInTheDocument()
  })
})
