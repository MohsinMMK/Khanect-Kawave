import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { Product, Variant } from "@/lib/types"

import { ReceivedLabels } from "./received-labels"

const product: Product = {
  id: "product-pixel",
  name: "Pixel 9",
  brand: "Google",
  category_id: null,
  category_name: null,
  attributes: [],
  notes: "",
  is_active: true,
}

function variant(id: string, name: string, sku: string): Variant {
  return {
    id,
    product_id: product.id,
    sku,
    barcode: sku,
    name,
    tracking_mode: "serialized",
    condition_default: "new",
    required_identifier_kind: "imei",
    base_selling_price: "2899.00",
    trim_id: null,
    trim_name: null,
    is_active: true,
  }
}

const obsidian = variant("variant-obsidian", "128 GB · Obsidian", "PX9-128-OBS")
const porcelain = variant(
  "variant-porcelain",
  "128 GB · Porcelain",
  "PX9-128-PRC"
)

afterEach(() => vi.unstubAllGlobals())

function renderLabels(entries: { variant: Variant; count: number }[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (input: RequestInfo | URL) =>
        // The shop has no label printers saved; every other read is products.
        new Response(
          JSON.stringify(
            (input instanceof Request ? input.url : input.toString()).includes(
              "label-printers"
            )
              ? []
              : [product]
          ),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
    )
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ReceivedLabels entries={entries} />
    </QueryClientProvider>
  )
}

describe("ReceivedLabels", () => {
  it("adds up repeated lines, prints every item in one run and prints one item from its row without Print all", async () => {
    const user = userEvent.setup()
    renderLabels([
      { variant: obsidian, count: 2 },
      { variant: porcelain, count: 1 },
      { variant: obsidian, count: 1 },
      { variant: porcelain, count: 0 },
    ])

    expect(
      screen.getByText(/PX9-128-OBS/).closest("[data-slot=item]")
    ).toHaveTextContent("3 labels")
    expect(
      screen.getAllByRole("button", { name: /^Print labels for / })
    ).toHaveLength(2)

    await user.click(screen.getByRole("button", { name: "Print all 4 labels" }))
    const dialog = await screen.findByRole("dialog", { name: "Print labels" })
    expect(
      await within(dialog).findByLabelText("Pixel 9 · 128 GB · Obsidian")
    ).toHaveValue("3")
    expect(
      within(dialog).getByLabelText("Pixel 9 · 128 GB · Porcelain")
    ).toHaveValue("1")

    cleanup()
    renderLabels([{ variant: porcelain, count: 2 }])

    expect(screen.queryByRole("button", { name: /^Print all/ })).toBeNull()
    await user.click(
      screen.getByRole("button", {
        name: "Print labels for 128 GB · Porcelain",
      })
    )
    const rowDialog = await screen.findByRole("dialog", {
      name: "Product label preview",
    })
    expect(within(rowDialog).getByLabelText("Quantity")).toHaveValue("2")
  })
})
