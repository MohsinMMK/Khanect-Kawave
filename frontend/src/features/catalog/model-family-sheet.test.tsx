import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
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
  it("previews one chosen configuration and commits it without an invented price", async () => {
    const previews: unknown[] = []
    const commits: unknown[] = []
    const onCommitted = vi.fn(async () => {})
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

    await user.click(await screen.findByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: /^iPhone 16$/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Memory / size"), "256 GB")
    await user.type(screen.getByLabelText("Color / finish"), "Black")
    await user.click(screen.getByRole("button", { name: "Suggest" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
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
    await user.click(
      await screen.findByRole("button", { name: "Save options" })
    )
    await waitFor(() => expect(commits).toHaveLength(1))
    expect(commits[0]).toMatchObject({
      preview_token: "reviewed-token",
      rows: (previews[0] as { rows: unknown[] }).rows,
    })
    expect(onCommitted).toHaveBeenCalledTimes(1)
  })
})
