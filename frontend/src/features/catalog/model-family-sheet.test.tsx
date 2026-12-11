import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"

import { ModelFamilySheet } from "./model-family-sheet"

function json(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  setShopLocation(null)
})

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
    expect(screen.getByText("Add at least one value.")).toBeInTheDocument()
    expect(previews).toHaveLength(0)

    await user.click(await screen.findByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: /^iPhone 16$/ }))
    await user.type(
      screen.getByRole("combobox", { name: "Size" }),
      "256 GB{Enter}"
    )
    await user.type(
      screen.getByRole("combobox", { name: "Color" }),
      "Black{Enter}"
    )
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
          sku: "APP-IP16-256-GB-BLACK",
          base_selling_price: "",
          barcode: "",
          variations: [
            { name: "Size", value: "256 GB" },
            { name: "Color", value: "Black" },
          ],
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
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Cable")
    await user.click(screen.getByLabelText("Counted as"))
    await user.click(await screen.findByRole("option", { name: "Accessory" }))
    await user.type(
      screen.getByRole("combobox", { name: "Color" }),
      "White{Enter}"
    )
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

    // Only sizes and a price typed: closing still asks first.
    await user.type(
      await screen.findByRole("combobox", { name: "Size" }),
      "S, M,"
    )
    await user.type(screen.getByLabelText("Price · QAR"), "1299")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(onOpenChange).not.toHaveBeenCalled()

    // One price fills every size, and each can have its own.
    await user.type(screen.getByLabelText("Price, M"), "0")
    expect(screen.getByLabelText("Price, S")).toHaveValue("1299")
    expect(screen.getByLabelText("Price, M")).toHaveValue("12990")
    const barcodes = screen.getAllByLabelText(/^Barcode/)
    await user.type(barcodes[0], "0042")
    await user.type(barcodes[1], "0042")
    await user.click(screen.getByRole("button", { name: "Save items" }))
    const repeatedBarcode = await screen.findAllByText(
      "Each item needs its own barcode."
    )
    expect(repeatedBarcode).toHaveLength(2)
    expect(barcodes[0]).toHaveAttribute("aria-invalid", "true")
    await user.click(screen.getByRole("button", { name: "Remove M" }))
    expect(screen.queryByLabelText("Price, M")).toBeNull()
  })

  it.each([
    {
      currency: "KWD",
      scale: 3,
      accepted: "12.500",
      rejected: "12.5000",
      rule: "Enter a KWD amount with up to 3 decimals.",
    },
    {
      currency: "JPY",
      scale: 0,
      accepted: "1299",
      rejected: "12.50",
      rule: "Enter a JPY amount with no decimals.",
    },
  ])(
    "checks a price at the $currency shop's decimals",
    async ({ currency, scale, accepted, rejected, rule }) => {
      setShopLocation({
        country_code: currency === "KWD" ? "KW" : "JP",
        time_zone: currency === "KWD" ? "Asia/Kuwait" : "Asia/Tokyo",
        base_currency: currency,
        money_scale: scale,
      })
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => json([]))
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
            onCommitted={async () => {}}
          />
        </QueryClientProvider>
      )

      await user.type(
        await screen.findByRole("combobox", { name: "Size" }),
        "S,"
      )
      const price = screen.getByLabelText(`Price · ${currency}`)
      await user.type(price, rejected)
      await user.click(screen.getByRole("button", { name: "Save items" }))
      expect(await screen.findByText(rule)).toBeInTheDocument()

      await user.clear(price)
      await user.type(price, accepted)
      await user.click(screen.getByRole("button", { name: "Save items" }))
      await waitFor(() => expect(screen.queryByText(rule)).toBeNull())
    }
  )

  it("saves a new model's specifications on every item and its notes on the model", async () => {
    const previews: { rows: { attributes: unknown }[] }[] = []
    const patches: unknown[] = []
    let committed = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/api/brands"))
          return json([
            { id: "apple", name: "Apple", has_logo: false, is_active: true },
          ])
        if (url.endsWith("/api/products"))
          return json(
            committed
              ? [{ id: "iphone-16", brand_id: "apple", name: "iPhone 16" }]
              : []
          )
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/catalog/categories")) return json([])
        if (url.endsWith("/api/catalog/imports/preview")) {
          previews.push(JSON.parse(init?.body as string))
          return json({
            preview_token: "reviewed-token",
            row_count: 2,
            product_create_count: 1,
            variant_create_count: 2,
            service_create_count: 0,
            error_count: 0,
            rows: [],
            issues: [],
          })
        }
        if (url.endsWith("/api/catalog/imports/commit")) {
          committed = true
          return json({
            imported_rows: 2,
            products_created: 1,
            variants_created: 2,
            trims_created: 0,
            services_created: 0,
            replayed: false,
          })
        }
        if (url.endsWith("/api/products/iphone-16")) {
          patches.push(JSON.parse(init?.body as string))
          return json({ id: "iphone-16" })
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
          onCommitted={async () => {}}
        />
      </QueryClientProvider>
    )

    await user.click(await screen.findByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: /^iPhone 16$/ }))
    // A phone suggests phone specifications; only filled ones are saved.
    await user.click(screen.getByRole("button", { name: "Add specifications" }))
    await user.type(screen.getByLabelText("Display"), "6.1-inch OLED")
    await user.type(screen.getByLabelText("Battery"), "3561 mAh")
    // Add specification puts the cursor on the new row's name.
    await user.click(screen.getByRole("button", { name: "Add specification" }))
    expect(
      screen.getByRole("textbox", { name: "Specification name" })
    ).toHaveFocus()
    await user.keyboard("Material{Tab}Aluminium")
    await user.type(screen.getByLabelText("Notes"), "Dual eSIM")
    await user.type(
      screen.getByRole("combobox", { name: "Size" }),
      "128 GB, 256 GB,"
    )
    await user.tab()
    await user.click(screen.getByRole("button", { name: "Save items" }))

    await waitFor(() => expect(previews).toHaveLength(1))
    const attributes = [
      { name: "Display", value: "6.1-inch OLED" },
      { name: "Battery", value: "3561 mAh" },
      { name: "Material", value: "Aluminium" },
    ]
    expect(previews[0].rows.map((row) => row.attributes)).toEqual([
      attributes,
      attributes,
    ])
    await waitFor(() => expect(patches).toEqual([{ notes: "Dual eSIM" }]))
  })
})
