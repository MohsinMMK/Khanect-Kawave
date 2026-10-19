import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vite-plus/test"

import { RecordSection } from "@/components/record-profile"
import type { Product } from "@/lib/types"

import {
  ProductBrandField,
  ProductCategoryField,
  ProductSpecificationFields,
} from "./product-detail-fields"

afterEach(() => vi.unstubAllGlobals())

const product: Product = {
  id: "p1",
  name: "Phone",
  brand: "Old text",
  brand_id: null,
  category_id: "cat-phones",
  category_name: "Phones",
  attributes: [{ name: "Material", value: "Glass" }],
  notes: "",
  is_active: true,
}

function stubApi() {
  const patches: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        patches.push(body)
        return new Response(JSON.stringify({ ...product, ...body }))
      }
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
      if (url === "/api/catalog/categories")
        return new Response(
          JSON.stringify([
            { id: "cat-phones", name: "Phones", is_active: true },
          ])
        )
      return new Response(null, { status: 404 })
    })
  )
  return patches
}

function renderFields() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RecordSection title="Product">
        <ProductBrandField product={product} canEdit />
        <ProductCategoryField product={product} canEdit />
        <ProductSpecificationFields product={product} canEdit />
      </RecordSection>
    </QueryClientProvider>
  )
}

it("saves a chosen brand by brand_id alone", async () => {
  const patches = stubApi()
  const user = userEvent.setup()
  renderFields()
  await user.click(screen.getByRole("button", { name: /Old text/ }))
  await screen.findByRole("option", { name: "Apple" })
  await user.selectOptions(screen.getByRole("combobox"), "brand-apple")
  await user.click(screen.getByRole("button", { name: "Save brand" }))
  await waitFor(() => expect(patches).toEqual([{ brand_id: "brand-apple" }]))
})

it("clears the category with its remove button", async () => {
  const patches = stubApi()
  const user = userEvent.setup()
  renderFields()
  await user.click(screen.getByRole("button", { name: /Edit category/ }))
  await user.click(screen.getByRole("button", { name: "Remove category" }))
  await waitFor(() => expect(patches).toEqual([{ category_id: null }]))
})

it("adds a specification beside the saved ones and offers an empty Notes row", async () => {
  const patches = stubApi()
  const user = userEvent.setup()
  renderFields()
  expect(screen.getByRole("button", { name: "Add notes" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Add specification" }))
  await user.type(
    screen.getByRole("textbox", { name: "Specification name" }),
    "material"
  )
  await user.type(
    screen.getByRole("textbox", { name: "Specification value" }),
    "Metal"
  )
  await user.click(screen.getByRole("button", { name: "Save specification" }))
  expect(
    await screen.findByText("This product already has that specification.")
  ).toBeInTheDocument()
  await user.clear(screen.getByRole("textbox", { name: "Specification name" }))
  await user.type(
    screen.getByRole("textbox", { name: "Specification name" }),
    "Connector"
  )
  await user.click(screen.getByRole("button", { name: "Save specification" }))
  await waitFor(() =>
    expect(patches).toEqual([
      {
        attributes: [
          { name: "Material", value: "Glass" },
          { name: "Connector", value: "Metal" },
        ],
      },
    ])
  )
})
