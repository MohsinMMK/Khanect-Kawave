import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { keys } from "@/lib/query-keys"
import { SaleCustomerBalance } from "./sale-customer-balance"

afterEach(() => vi.unstubAllGlobals())

describe("Sell customer balance cache", () => {
  it("reads shared open-document arrays without changing their cached shape", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity } },
    })
    const documents = [
      {
        document_id: "invoice",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "0.10",
      },
      {
        document_id: "second",
        doc_number: "SI-2",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "0.20",
      },
    ]
    client.setQueryData(
      keys.partyOpenDocuments("customer", "receivable"),
      documents
    )
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    render(
      <QueryClientProvider client={client}>
        <SaleCustomerBalance partyId="customer" />
      </QueryClientProvider>
    )
    expect(screen.getByText(/Customer owes/)).toHaveTextContent("QAR 0.30")
    expect(
      client.getQueryData(keys.partyOpenDocuments("customer", "receivable"))
    ).toEqual(documents)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
