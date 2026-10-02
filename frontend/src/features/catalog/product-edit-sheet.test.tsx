import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vite-plus/test"

import { ProductEditSheet } from "./product-edit-sheet"

afterEach(() => vi.unstubAllGlobals())

it("updates product by brand_id without competing legacy brand text", async () => {
  const patches: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/brands")
        return new Response(
          JSON.stringify([
            {
              id: "brand-apple",
              name: "Apple",
              has_logo: true,
              is_active: true,
            },
          ])
        )
      if (init?.method === "PATCH") {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        patches.push(body)
        return new Response(JSON.stringify({ ...body, id: "p1" }))
      }
      return new Response(null, { status: 404 })
    })
  )
  const product = {
    id: "p1",
    name: "Phone",
    brand: "Old text",
    brand_id: null,
    category_id: null,
    category_name: null,
    attributes: [],
    notes: "",
    is_active: true,
  }
  const user = userEvent.setup()
  const onUpdated = vi.fn(async () => {})
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ProductEditSheet
        product={product}
        categoryOptions={[]}
        onOpenChange={onOpenChange}
        onUpdated={onUpdated}
        canWrite
      />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole("combobox", { name: "Brand" }))
  await user.click(await screen.findByRole("option", { name: "Apple" }))
  expect(screen.getByRole("combobox", { name: "Brand" })).toHaveTextContent(
    "Apple"
  )
  await user.click(screen.getByRole("button", { name: "Save changes" }))
  await waitFor(() => expect(patches).toHaveLength(1))
  expect(patches[0]).toHaveProperty("brand_id", "brand-apple")
  expect(patches[0]).not.toHaveProperty("brand")
})

it("keeps a linked brand when editing a model", async () => {
  const patches: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/brands")
        return new Response(
          JSON.stringify([
            {
              id: "brand-apple",
              name: "Apple",
              has_logo: false,
              is_active: true,
            },
          ])
        )
      if (init?.method === "PATCH") {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        patches.push(body)
        return new Response(JSON.stringify({ ...body, id: "p1" }))
      }
      return new Response(null, { status: 404 })
    })
  )
  const user = userEvent.setup()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ProductEditSheet
        product={{
          id: "p1",
          name: "Phone",
          brand: "Apple",
          brand_id: "brand-apple",
          brand_name: "Apple",
          category_id: null,
          category_name: null,
          attributes: [],
          notes: "",
          is_active: true,
        }}
        categoryOptions={[]}
        onOpenChange={vi.fn()}
        onUpdated={async () => {}}
        canWrite
      />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole("combobox", { name: "Brand" }))
  expect(screen.queryByRole("option", { name: "Unbranded" })).toBeNull()
  await user.click(await screen.findByRole("option", { name: "Apple" }))
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled()
  await user.type(screen.getByRole("textbox", { name: "Name" }), " model")
  await user.click(screen.getByRole("button", { name: "Save changes" }))
  await waitFor(() => expect(patches).toHaveLength(1))
  expect(patches[0]).not.toHaveProperty("brand_id")
  expect(patches[0]).not.toHaveProperty("brand")
})
