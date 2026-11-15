import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { toast } from "@/lib/toast"

import {
  CatalogLabelPrint,
  CatalogLabelSample,
} from "./catalog-label-print-lazy"

const labelCode = vi.hoisted(() => ({ loads: false }))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchLabelPrinters: async () => [],
}))

vi.mock("./catalog-label-print", () => {
  if (!labelCode.loads) throw new Error("Failed to fetch module")
  return {
    CatalogLabelPrint: () => <p>Label sheet</p>,
    CatalogLabelSample: () => <p>Label sample</p>,
  }
})

const identity = {
  brand: "Google",
  productName: "Pixel 9",
  variantName: "128 GB",
  sku: "PX9-128",
  barcode: null,
  price: "100.00",
}

afterEach(() => {
  cleanup()
  labelCode.loads = false
  vi.restoreAllMocks()
})

function ItemForm() {
  const [printing, setPrinting] = useState(false)
  return (
    <form>
      <input aria-label="Item name" defaultValue="Half typed" />
      <button type="button" onClick={() => setPrinting(true)}>
        Print labels
      </button>
      <CatalogLabelSample {...identity} />
      <CatalogLabelPrint
        open={printing}
        onOpenChange={setPrinting}
        products={[]}
        variants={[]}
      />
    </form>
  )
}

describe("label code that fails to load", () => {
  it("keeps the form, says so and loads on the next try", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const failure = vi.spyOn(toast, "error")
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ItemForm />
      </QueryClientProvider>
    )
    const typed = () => screen.getByLabelText<HTMLInputElement>("Item name")
    const print = screen.getByRole("button", { name: "Print labels" })

    expect(
      await screen.findByText("Label preview could not load.")
    ).toBeTruthy()
    await userEvent.click(print)
    await vi.waitFor(() =>
      expect(failure).toHaveBeenCalledWith(
        "Labels could not load.",
        expect.anything()
      )
    )
    expect(failure).toHaveBeenCalledTimes(1)
    expect(typed().value).toBe("Half typed")

    labelCode.loads = true
    await userEvent.click(screen.getByRole("button", { name: /try again/i }))
    expect(await screen.findByText("Label sample")).toBeTruthy()
    await userEvent.click(print)
    expect(await screen.findByText("Label sheet")).toBeTruthy()
    expect(typed().value).toBe("Half typed")
  })
})
