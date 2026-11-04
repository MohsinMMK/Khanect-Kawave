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
  const brand = screen.getByRole("combobox", { name: "Brand" })
  await user.click(brand)
  await user.click(await screen.findByRole("option", { name: "Apple" }))
  await waitFor(() => expect(patches).toEqual([{ brand_id: "brand-apple" }]))
})

it("drops a new specification left blank", async () => {
  stubApi()
  const user = userEvent.setup()
  renderFields()
  await user.click(screen.getByRole("button", { name: "Add specification" }))
  expect(
    screen.getByRole("textbox", { name: "Specification name" })
  ).toHaveFocus()
  await user.click(screen.getByRole("textbox", { name: "Notes" }))
  expect(
    screen.queryByRole("textbox", { name: "Specification name" })
  ).toBeNull()
})

it("clears the category with its remove button", async () => {
  const patches = stubApi()
  const user = userEvent.setup()
  renderFields()
  await user.click(screen.getByRole("button", { name: "Remove category" }))
  await waitFor(() => expect(patches).toEqual([{ category_id: null }]))
})

it("adds a specification beside the saved ones and offers an empty Notes row", async () => {
  const patches = stubApi()
  const user = userEvent.setup()
  renderFields()
  expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("")
  await user.click(screen.getByRole("button", { name: "Add specification" }))
  await user.type(
    screen.getByRole("textbox", { name: "Specification name" }),
    "material"
  )
  await user.type(
    screen.getByRole("textbox", { name: "Specification value" }),
    "Metal{Enter}"
  )
  expect(
    await screen.findByText("This product already has that specification.")
  ).toBeInTheDocument()
  await user.clear(screen.getByRole("textbox", { name: "Specification name" }))
  await user.type(
    screen.getByRole("textbox", { name: "Specification name" }),
    "Connector{Enter}"
  )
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
  // Enter opens the next row, empty and ready to type.
  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: "Specification name" })
    ).toHaveFocus()
  )
  expect(
    screen.getByRole("textbox", { name: "Specification name" })
  ).toHaveValue("")
  expect(
    screen.getByRole("textbox", { name: "Specification value" })
  ).toHaveValue("")
})
