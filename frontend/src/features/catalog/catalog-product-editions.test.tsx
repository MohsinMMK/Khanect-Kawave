import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import {
  deleteProductTrim,
  fetchProductTrims,
  updateProductTrim,
} from "@/lib/api"
import type { ProductTrim } from "@/lib/types"

import { testProduct, testVariant } from "./catalog-database-test-fixtures"
import { ProductEditions } from "./catalog-product-editions"
import type { ProductSummary } from "./catalog-register-model"

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchProductTrims: vi.fn(),
  updateProductTrim: vi.fn(),
  deleteProductTrim: vi.fn(),
}))

const pro: ProductTrim = {
  id: "t-pro",
  product_id: "p-iphone",
  name: "Pro",
  position: 0,
  is_active: true,
}

function show({ canWrite = true, active = true } = {}) {
  const product = testProduct({
    id: "p-iphone",
    name: "iPhone 17",
    is_active: active,
  })
  const summary = {
    id: product.id,
    product,
    items: ["a", "b"].map((id) =>
      testVariant({ id, product_id: product.id, trim_id: "t-pro" })
    ),
  } as unknown as ProductSummary
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ProductEditions summary={summary} canWrite={canWrite} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.mocked(fetchProductTrims).mockResolvedValue([pro])
  vi.mocked(updateProductTrim).mockResolvedValue(pro)
  vi.mocked(deleteProductTrim).mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("a product's editions", () => {
  it("renames one in place", async () => {
    const user = userEvent.setup()
    show()
    const field = await screen.findByLabelText("Edition")
    await user.clear(field)
    await user.type(field, "Pro Max{Enter}")
    await waitFor(() =>
      expect(updateProductTrim).toHaveBeenCalledWith("p-iphone", "t-pro", {
        name: "Pro Max",
      })
    )
  })

  it("says what happens to the items before removing one", async () => {
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Remove Pro" }))
    expect(
      await screen.findByText(
        "Its 2 items stay in the catalog, without an edition."
      )
    ).toBeTruthy()
    expect(deleteProductTrim).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Remove" }))
    await waitFor(() =>
      expect(deleteProductTrim).toHaveBeenCalledWith("p-iphone", "t-pro")
    )
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  })

  it("keeps the question open and shows why when it is refused", async () => {
    vi.mocked(deleteProductTrim).mockRejectedValue(new Error("Try again."))
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Remove Pro" }))
    await user.click(await screen.findByRole("button", { name: "Remove" }))
    expect(await screen.findByText("Not removed")).toBeTruthy()
    expect(screen.getByRole("alertdialog")).toBeTruthy()
  })

  it.each([
    ["without the catalog permission", { canWrite: false }],
    ["on an archived product", { active: false }],
  ])("only shows them %s", async (_when, access) => {
    show(access)
    await screen.findByText("Editions")
    expect(screen.queryByRole("button", { name: "Remove Pro" })).toBeNull()
    for (const field of screen.queryAllByRole("textbox"))
      expect(field).toHaveProperty("readOnly", true)
  })

  it("shows nothing for a product without editions", async () => {
    vi.mocked(fetchProductTrims).mockResolvedValue([])
    const { container } = show()
    await waitFor(() => expect(fetchProductTrims).toHaveBeenCalled())
    expect(container.textContent).toBe("")
  })
})
