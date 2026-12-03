import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

const phones = { category_id: "phones", category_name: "Phones" }
const cases = { category_id: "cases", category_name: "Cases" }

// A phone shop: a serialized phone, a priced case and a sold-out case.
function stubPhoneShop() {
  const fetchMock = vi.fn(async (input: string) => {
    if (input.endsWith("/api/transaction-date"))
      return json(foundationDateReadiness("2026-09-15"))
    if (input.endsWith("/api/auth/me"))
      return json({ id: "owner", username: "owner", role: "owner" })
    if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
    if (input.endsWith("/api/pos/sell-variants"))
      return sellVariantList([
        {
          id: "iphone",
          sku: "IPHONE",
          name: "iPhone 16 128GB",
          product_name: "iPhone 16",
          brand_name: "Apple",
          tracking_mode: "serialized",
          base_selling_price: "3200.00",
          on_hand: "2",
          ...phones,
        },
        {
          id: "case",
          sku: "CASE",
          name: "Clear case",
          product_name: "Clear case",
          tracking_mode: "quantity",
          base_unit_symbol: "ea",
          base_selling_price: "45.00",
          on_hand: "5",
          ...cases,
        },
        {
          id: "gone",
          sku: "GONE",
          name: "Leather case",
          product_name: "Leather case",
          tracking_mode: "quantity",
          base_unit_symbol: "ea",
          base_selling_price: "90.00",
          sold_out: true,
          ...cases,
        },
      ])
    if (input.includes("/api/pricing/resolve"))
      return json({
        price: "45.00",
        source_type: "base",
        source_label: "Base selling price",
        price_group_id: null,
      })
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

async function browse(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("tab", { name: "Browse" }))
  return screen.findByRole("group", { name: "All items" })
}

describe("sell photo cards", () => {
  it("adds a tapped item and counts it on its card", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    const caseCard = within(grid).getByRole("button", { name: /Clear case/ })
    expect(caseCard).toHaveTextContent("5 in stock")
    expect(
      within(grid).getByRole("button", { name: /Leather case/ })
    ).toBeDisabled()

    await user.click(caseCard)
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await waitFor(() => expect(caseCard).toHaveTextContent("1 in sale"))
  })

  it("opens the device picker for a phone instead of adding it", async () => {
    const fetchMock = stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    await user.click(within(grid).getByRole("button", { name: /iPhone 16/ }))

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Device" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    )
    expect(screen.getByText(/Units of/)).toHaveTextContent("Units of iPhone 16")
    // A tracked unit is never priced as a counted item.
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes("item_id=iphone")
      )
    ).toBe(false)
    expect(
      screen.getByRole("button", { name: "Open cart, 0 items" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "All devices" }))
    expect(screen.queryByText(/Units of/)).toBeNull()
  })

  it("narrows the cards by section and search", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    await browse(user)
    await user.type(screen.getByLabelText("Search items"), "clear")
    const grid = screen.getByRole("group", { name: "All items" })
    await waitFor(() =>
      expect(within(grid).getAllByRole("button")).toHaveLength(1)
    )
    expect(screen.getByText("1 item")).toBeInTheDocument()
  })
})
