import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ModelFamilySheet } from "./model-family-sheet"

function json(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe("ModelFamilySheet", () => {
  it("checks and saves the chosen items in one step without an invented price, and saves nothing on catalog problems", async () => {
    const previews: unknown[] = []
    const commits: unknown[] = []
    const onCommitted = vi.fn(
      async (_saved: { brandId: string; productName: string }) => {}
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/api/brands"))
          return json([
            { id: "apple", name: "Apple", has_logo: false, is_active: true },
          ])
        if (url.endsWith("/api/products")) return json([])
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/catalog/categories")) return json([])
        if (url.endsWith("/api/catalog/imports/preview")) {
          previews.push(JSON.parse(init?.body as string))
          return json({
            preview_token: "reviewed-token",
            row_count: 1,
            product_create_count: 1,
            variant_create_count: 1,
            service_create_count: 0,
            error_count: 0,
            rows: [],
            issues: [],
          })
        }
        if (url.endsWith("/api/catalog/imports/commit")) {
          commits.push(JSON.parse(init?.body as string))
          return json({
            imported_rows: 1,
            products_created: 1,
            variants_created: 1,
            trims_created: 0,
            services_created: 0,
            replayed: false,
          })
        }
        return json({ error: { code: "not_found", message: url } })
      })
    )
    const user = userEvent.setup()
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ModelFamilySheet
          open
          onOpenChange={() => {}}
          canWrite
          onCommitted={onCommitted}
        />
      </QueryClientProvider>
    )

    // Errors wait for the first save.
    expect(screen.queryByText("Choose a brand.")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save items" }))
    expect(await screen.findByText("Choose a brand.")).toBeInTheDocument()
    expect(screen.getByText("Enter an item code.")).toBeInTheDocument()
    expect(previews).toHaveLength(0)

    await user.click(await screen.findByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: /^iPhone 16$/ }))
    await user.type(screen.getByLabelText("Memory / size"), "256 GB")
    await user.type(screen.getByLabelText("Color / finish"), "Black")
    await user.click(screen.getByRole("button", { name: "Suggest" }))
    expect(
      screen.queryByRole("button", { name: "Continue" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save items" }))
    await waitFor(() => expect(previews).toHaveLength(1))
    expect(previews[0]).toMatchObject({
      rows: [
        {
          brand: "Apple",
          product_name: "iPhone 16",
          variant_name: "256 GB · Black",
          base_selling_price: "",
          barcode: "",
        },
      ],
    })
    await waitFor(() => expect(commits).toHaveLength(1))
    expect(commits[0]).toMatchObject({
      preview_token: "reviewed-token",
      rows: (previews[0] as { rows: unknown[] }).rows,
    })
    expect(onCommitted).toHaveBeenCalledTimes(1)
    expect(onCommitted).toHaveBeenCalledWith({
      brandId: "apple",
      productName: "iPhone 16",
    })

    cleanup()
    const problemCommits: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/brands"))
          return json([
            { id: "apple", name: "Apple", has_logo: false, is_active: true },
          ])
        if (url.endsWith("/api/catalog/imports/preview"))
          return json({
            preview_token: "bad-token",
            row_count: 1,
            product_create_count: 0,
            variant_create_count: 0,
            service_create_count: 0,
            error_count: 1,
            rows: [],
            issues: [
              { row_number: 1, field: "sku", message: "Item code is in use." },
            ],
          })
        if (url.endsWith("/api/catalog/imports/commit")) {
          problemCommits.push(url)
          return json({})
        }
        return json([])
      })
    )
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ModelFamilySheet
          open
          onOpenChange={() => {}}
          canWrite
          onCommitted={async () => {}}
        />
      </QueryClientProvider>
    )

    await user.click(await screen.findByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.type(screen.getByRole("textbox", { name: "Model" }), "Cable")
    await user.selectOptions(
      screen.getByLabelText("Counted as"),
      "Accessory (counted by quantity)"
    )
    await user.type(screen.getByLabelText("Color / finish"), "White")
    await user.type(screen.getByLabelText("Item code"), "CABLE-W")
    await user.click(screen.getByRole("button", { name: "Save items" }))
    expect(
      await screen.findByText("Item 1: Item code is in use.")
    ).toBeInTheDocument()
    expect(problemCommits).toHaveLength(0)
  })

  it("asks before discarding a price or barcode and marks a repeated barcode on the barcode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/brands")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ModelFamilySheet
          open
          onOpenChange={onOpenChange}
          canWrite
          onCommitted={async () => {}}
        />
      </QueryClientProvider>
    )

    // Only a price typed: closing still asks first.
    await user.type(await screen.findByLabelText("Price · QAR"), "1299")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Add another item" }))
    const barcodes = screen.getAllByLabelText("Barcode")
    await user.type(barcodes[0], "0042")
    await user.type(barcodes[1], "0042")
    await user.click(screen.getByRole("button", { name: "Save items" }))
    const repeatedBarcode = await screen.findAllByText(
      "Each item needs its own barcode."
    )
    expect(repeatedBarcode).toHaveLength(2)
    expect(barcodes[0]).toHaveAttribute("aria-invalid", "true")
    expect(
      screen.getAllByLabelText("Item code")[0]
    ).toHaveAccessibleDescription("Enter an item code.")
  })
})
