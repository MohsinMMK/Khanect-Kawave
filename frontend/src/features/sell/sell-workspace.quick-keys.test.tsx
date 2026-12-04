import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  json,
  openCart,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  entryOffered,
  findEntryOffered,
  openEntry,
  openedEntry,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

type Route = (input: string) => Promise<Response> | Response | undefined

const latte = {
  id: "latte",
  sku: "LATTE",
  name: "Latte",
  tracking_mode: "quantity",
  base_unit_symbol: "ea",
}
const cheese = {
  id: "cheese",
  sku: "CHEESE",
  name: "Cheddar",
  tracking_mode: "quantity",
  base_unit_symbol: "kg",
}
const cake = {
  id: "cake",
  sku: "CAKE",
  name: "Cake",
  tracking_mode: "quantity",
  base_unit_symbol: "ea",
}

const price = (value: string | null) =>
  json({
    price: value,
    source_type: value ? "base" : "manual",
    source_label: value ? "Base selling price" : "Manual price",
    price_group_id: null,
  })

const layout = {
  version: 1,
  can_edit: false,
  pages: [
    {
      name: "Drinks",
      keys: [
        { kind: "variant", id: "latte", name: "Latte", available: true },
        { kind: "service", id: "delivery", name: "Delivery", available: true },
        { kind: "variant", id: "cheese", name: "Cheddar", available: true },
        { kind: "variant", id: "cake", name: "Cake", available: true },
      ],
    },
    { name: "Empty", keys: [] },
  ],
}

// A cafe till with a latte, a weighed cheese, a cake with no saved price and
// a delivery service; `route` answers first.
function stubCafe(route: Route = () => undefined) {
  const fetchMock = vi.fn(async (input: string) => {
    const routed = await route(input)
    if (routed) return routed
    if (input.endsWith("/api/transaction-date"))
      return json(foundationDateReadiness("2026-09-15"))
    if (input.endsWith("/api/auth/me"))
      return json({ id: "owner", username: "owner", role: "owner" })
    if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
    if (input.endsWith("/api/pos-quick-keys")) return json(layout)
    if (input.endsWith("/api/pos/sell-variants"))
      return sellVariantList([latte, cheese, cake])
    if (input.endsWith("/api/catalog/unit-profiles"))
      return json([
        {
          variant_id: "cheese",
          tracking_mode: "quantity",
          base_unit_symbol: "kg",
          stock_precision_class: "measured",
          configuration_version: 1,
          status: "configured",
          packs: [],
        },
      ])
    if (input.endsWith("/api/services"))
      return json([{ id: "delivery", name: "Delivery", is_active: true }])
    if (input.includes("/api/pricing/resolve")) {
      if (input.includes("item_id=latte")) return price("14.00")
      if (input.includes("item_id=delivery")) return price("5.00")
      if (input.includes("item_id=cheese")) return price("40.00")
      return price(null)
    }
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

// A key is a Sell card: Add, which turns into a stepper once it is in.
async function keyButton(name: string) {
  const grid = await screen.findByRole("group", { name: "Drinks" })
  return within(grid).getByRole("button", { name: `Add ${name}` })
}

describe("sell quick keys", () => {
  it("opens on Keys, adds a tapped key at its saved price and joins a repeat to its line", async () => {
    stubCafe()
    renderSellWorkspace()
    const user = userEvent.setup()
    await waitFor(() => expect(openedEntry()).toBe("keys"))
    // A page without keys is not offered, so one page shows no page tabs.
    expect(screen.queryByRole("tablist", { name: "Quick key page" })).toBeNull()

    await user.click(await keyButton("Latte"))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    // The key's Add is now its stepper.
    const grid = screen.getByRole("group", { name: "Drinks" })
    await user.click(
      await within(grid).findByRole("button", {
        name: "Increase quantity for Latte",
      })
    )
    expect(within(grid).getByText("2 in sale")).toBeInTheDocument()
    await user.click(await keyButton("Delivery"))
    await screen.findByRole("button", { name: "Open cart, 2 items" })
    await openCart(user, 2)
    const cart = screen.getByRole("list", { name: "Cart items" })
    expect(within(cart).getByLabelText("Quantity for Latte")).toHaveValue("2")
    expect(within(cart).getByLabelText("Unit price for Latte")).toHaveValue(
      "14.00"
    )
  })

  it("holds checkout while a tap is still being priced", async () => {
    let releasePrice: () => void = () => undefined
    stubCafe((input) =>
      input.includes("/api/pricing/resolve") &&
      input.includes("item_id=delivery")
        ? new Promise<Response>((resolve) => {
            releasePrice = () => resolve(price("5.00"))
          })
        : undefined
    )
    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await keyButton("Latte"))
    const hold = await screen.findByRole("button", { name: "Hold sale" })
    await waitFor(() => expect(hold).toBeEnabled())

    await user.click(await keyButton("Delivery"))
    // Holding now would save a cart without the delivery.
    await waitFor(() => expect(hold).toBeDisabled())
    releasePrice()
    await screen.findByRole("button", { name: "Open cart, 2 items" })
    await waitFor(() => expect(hold).toBeEnabled())
  })

  it("refuses a second tap of a service in the cart", async () => {
    stubCafe()
    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await keyButton("Delivery"))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await user.click(await keyButton("Delivery"))
    expect(
      await screen.findByText(
        "Delivery is already in the cart. A service can be sold once per sale."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
  })

  it("opens the form for a weighed item or one without a saved price", async () => {
    stubCafe()
    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await keyButton("Cheddar"))
    await waitFor(() => expect(openedEntry()).toBe("item"))
    expect(
      await screen.findByRole("button", { name: /^Change accessory, Cheddar/ })
    ).toBeInTheDocument()
    await openEntry(user, "keys")
    await user.click(await keyButton("Cake"))
    expect(
      await screen.findByRole("button", { name: /^Change accessory, Cake/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open cart, 0 items" })
    ).toBeInTheDocument()
  })

  it("shows an archived key as not selling and keeps Sell on the item tabs without keys", async () => {
    stubCafe((input) =>
      input.endsWith("/api/pos-quick-keys")
        ? json({
            ...layout,
            pages: [
              {
                name: "Drinks",
                keys: [
                  {
                    kind: "variant",
                    id: "gone",
                    name: "Old tea",
                    available: false,
                  },
                ],
              },
            ],
          })
        : undefined
    )
    renderSellWorkspace()
    expect(await keyButton("Old tea")).toBeDisabled()
    expect(screen.getByText("Not selling")).toBeInTheDocument()
  })

  it("leaves Sell working when the quick keys cannot load", async () => {
    stubCafe((input) =>
      input.endsWith("/api/pos-quick-keys")
        ? json({ error: { code: "internal", message: "Down" } }, 500)
        : undefined
    )
    renderSellWorkspace()
    await findEntryOffered("item")
    expect(entryOffered("keys")).toBe(false)
  })
})
