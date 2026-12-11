import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  openCart,
  openCartLine,
  openEntry,
  reviewBack,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

// The size segments watch their own width.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

const coffee = { category_id: "coffee", category_name: "Coffee" }
const made = {
  tracking_mode: "quantity",
  stock_mode: "made_to_order",
  base_unit_symbol: "ea",
  ...coffee,
}

// A café: Americano in two sizes needs a milk and may take extras; a flat
// white may take extras; water has none.
function stubCafe({
  milkRequired = true,
  withKeys = false,
  tableService = false,
} = {}) {
  const fetchMock = vi.fn(async (input: string) => {
    if (withKeys && input.endsWith("/api/pos-quick-keys"))
      return json({
        version: 1,
        can_edit: false,
        pages: [
          {
            name: "Coffee",
            keys: [
              {
                kind: "variant",
                id: "americano-s",
                name: "Americano Small",
                available: true,
                price: "12.00",
              },
              {
                kind: "variant",
                id: "americano-m",
                name: "Americano Medium",
                available: true,
                price: "15.00",
              },
              {
                kind: "variant",
                id: "water",
                name: "Water",
                available: true,
                price: "3.00",
              },
            ],
          },
        ],
      })
    if (input.endsWith("/api/transaction-date"))
      return json(foundationDateReadiness("2026-12-04"))
    if (input.endsWith("/api/auth/me"))
      return json({ id: "owner", username: "owner", role: "owner" })
    if (input.endsWith("/api/settings"))
      return json(
        tableService
          ? shopSettingsFixture({
              business_profile: "restaurant",
              capabilities: {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: false,
                delivery: false,
                table_service: true,
                rooms: false,
              },
            })
          : shopSettingsFixture()
      )
    if (input.endsWith("/api/option-groups"))
      return json({
        can_edit: false,
        groups: [
          {
            id: "milk",
            name: "Milk",
            min_choices: milkRequired ? 1 : 0,
            max_choices: 1,
            product_ids: ["americano"],
            choices: [
              { id: "whole", name: "Whole", price: "0.00" },
              { id: "oat", name: "Oat", price: "2.00" },
            ],
          },
          {
            id: "extras",
            name: "Extras",
            min_choices: 0,
            max_choices: 2,
            product_ids: ["americano", "flat-white"],
            choices: [
              { id: "shot", name: "Extra shot", price: "3.00" },
              { id: "syrup", name: "Syrup", price: "2.00" },
              { id: "cream", name: "Cream", price: "1.00" },
            ],
          },
        ],
      })
    if (input.endsWith("/api/pos/sell-variants"))
      return sellVariantList([
        {
          id: "americano-s",
          product_id: "americano",
          sku: "AM-S",
          name: "Small",
          product_name: "Americano",
          base_selling_price: "12.00",
          ...made,
        },
        {
          id: "americano-m",
          product_id: "americano",
          sku: "AM-M",
          name: "Medium",
          product_name: "Americano",
          base_selling_price: "15.00",
          ...made,
        },
        {
          id: "flat-white",
          product_id: "flat-white",
          sku: "FW",
          name: "Flat white",
          product_name: "Flat white",
          base_selling_price: "16.00",
          ...made,
        },
        {
          id: "water",
          product_id: "water",
          sku: "WATER",
          name: "Water",
          product_name: "Water",
          tracking_mode: "quantity",
          base_unit_symbol: "ea",
          base_selling_price: "3.00",
          on_hand: "20",
          ...coffee,
        },
      ])
    if (input.includes("/api/pricing/resolve")) {
      const price = input.includes("americano-m")
        ? "15.00"
        : input.includes("flat-white")
          ? "16.00"
          : input.includes("water")
            ? "3.00"
            : "12.00"
      return json({
        price,
        source_type: "base",
        source_label: "Base selling price",
        price_group_id: null,
      })
    }
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

async function browse(user: ReturnType<typeof userEvent.setup>) {
  await openEntry(user, "browse")
  return screen.findByRole("group", { name: "All items" })
}

function card(grid: HTMLElement, name: string) {
  return within(grid)
    .getByRole("button", { name: `Add-ons for ${name}` })
    .closest<HTMLElement>('[data-slot="sell-item-card"]')!
}

describe("sell add-on panel", () => {
  it("opens under the card for a required choice and adds what was chosen", async () => {
    stubCafe()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    await within(grid).findByRole("button", { name: "Add-ons for Americano" })

    // Add asks for the milk first, in place: no pop-up.
    await user.click(
      within(grid).getByRole("button", { name: "Add Americano Small" })
    )
    const panel = await within(grid).findByRole("region", {
      name: "Add-ons for Americano Small",
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(panel).toHaveFocus()
    expect(
      within(grid).getByRole("button", { name: "Add-ons for Americano" })
    ).toHaveAttribute("aria-expanded", "true")

    // Nothing is added until the milk is chosen.
    await user.click(within(panel).getByRole("button", { name: /Add to sale/ }))
    expect(within(panel).getByText("Choose Milk.")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Cart 0 items" })
    ).toBeInTheDocument()

    await user.click(within(panel).getByRole("button", { name: /Oat/ }))
    await user.click(within(panel).getByRole("button", { name: /Extra shot/ }))
    // The panel's own count: two of them.
    await user.click(
      within(panel).getByRole("button", {
        name: "Increase quantity for Americano Small",
      })
    )
    // (12.00 + 2.00 + 3.00) × 2
    const confirm = within(panel).getByRole("button", { name: /Add to sale/ })
    expect(confirm).toHaveTextContent("34.00")
    await user.click(confirm)

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 1 item" })
      ).toBeInTheDocument()
    )
    expect(within(grid).queryByRole("region")).toBeNull()
    expect(card(grid, "Americano")).toHaveTextContent("2 in sale")
    await waitFor(() =>
      expect(
        within(grid).getByRole("button", { name: "Add-ons for Americano" })
      ).toHaveFocus()
    )
  })

  it("adds the item alone from Add, and the chevron opens and Escape closes its panel", async () => {
    stubCafe()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    const toggle = await within(grid).findByRole("button", {
      name: "Add-ons for Flat white",
    })
    // Water has no add-ons, so no chevron.
    expect(
      within(grid).queryByRole("button", { name: "Add-ons for Water" })
    ).toBeNull()

    await user.click(
      within(grid).getByRole("button", { name: "Add Flat white" })
    )
    await waitFor(() =>
      expect(
        within(card(grid, "Flat white")).getByText("1 in sale")
      ).toBeInTheDocument()
    )
    expect(within(grid).queryByRole("region")).toBeNull()

    await user.click(toggle)
    const panel = await within(grid).findByRole("region", {
      name: "Add-ons for Flat white",
    })
    // Two extras at most: the third waits.
    await user.click(within(panel).getByRole("button", { name: /Extra shot/ }))
    await user.click(within(panel).getByRole("button", { name: /Syrup/ }))
    expect(within(panel).getByRole("button", { name: /Cream/ })).toBeDisabled()

    await user.keyboard("{Escape}")
    expect(within(grid).queryByRole("region")).toBeNull()
    await waitFor(() => expect(toggle).toHaveFocus())
    expect(
      screen.getByRole("button", { name: "Cart 1 item" })
    ).toBeInTheDocument()
  })

  it("changes a cart line's add-ons in place, and joins a line that matches", async () => {
    stubCafe()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    const toggle = await within(grid).findByRole("button", {
      name: "Add-ons for Americano",
    })

    // Two Americanos: one with whole milk, one with oat milk.
    for (const milk of [/Whole/, /Oat/]) {
      await user.click(toggle)
      const panel = await within(grid).findByRole("region", {
        name: "Add-ons for Americano Small",
      })
      await user.click(within(panel).getByRole("button", { name: milk }))
      await user.click(
        within(panel).getByRole("button", { name: /Add to sale/ })
      )
      await waitFor(() => expect(within(grid).queryByRole("region")).toBeNull())
    }
    await openCart(user, 2)
    const cart = screen.getByRole("list", { name: "Cart items" })
    const addonRow = () =>
      within(cart).getByRole("button", { name: /Add-ons for Americano/ })

    // The oat line takes an extra shot as well: 12.00 + 2.00 + 3.00.
    await openCartLine(user, "Americano", 1)
    await user.click(addonRow())
    let panel = await within(cart).findByRole("region", {
      name: /Add-ons for Americano/,
    })
    expect(panel).toHaveFocus()
    await user.click(within(panel).getByRole("button", { name: /Extra shot/ }))
    expect(
      within(panel).getByRole("button", { name: /Save/ })
    ).toHaveTextContent("17.00")
    await user.click(within(panel).getByRole("button", { name: /Save/ }))
    await waitFor(() => expect(within(cart).queryByRole("region")).toBeNull())
    expect(within(cart).getByText(/Oat, Extra shot$/)).toBeInTheDocument()
    await waitFor(() => expect(addonRow()).toHaveFocus())

    // Back to whole milk alone: it is now the first line's twin, so the two
    // become one line of two.
    await user.click(addonRow())
    panel = await within(cart).findByRole("region", {
      name: /Add-ons for Americano/,
    })
    await user.click(within(panel).getByRole("button", { name: /Whole/ }))
    await user.click(within(panel).getByRole("button", { name: /Extra shot/ }))
    await user.click(within(panel).getByRole("button", { name: /Save/ }))
    await waitFor(() =>
      expect(within(cart).getAllByRole("listitem")).toHaveLength(1)
    )
    expect(within(cart).getByText(/· Whole$/)).toBeInTheDocument()
    expect(within(cart).getByLabelText(/Quantity for/)).toHaveValue("2")
  })

  it("keeps a line with a kitchen note apart instead of joining its twin", async () => {
    stubCafe({ tableService: true })
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    const toggle = await within(grid).findByRole("button", {
      name: "Add-ons for Americano",
    })
    for (const milk of [/Whole/, /Oat/]) {
      await user.click(toggle)
      const panel = await within(grid).findByRole("region", {
        name: "Add-ons for Americano Small",
      })
      await user.click(within(panel).getByRole("button", { name: milk }))
      await user.click(
        within(panel).getByRole("button", { name: /Add to sale/ })
      )
      await waitFor(() => expect(within(grid).queryByRole("region")).toBeNull())
    }
    await openCart(user, 2)
    const cart = screen.getByRole("list", { name: "Cart items" })
    // The oat line carries a note for the kitchen.
    await openCartLine(user, "Americano", 1)
    await user.type(
      within(cart).getByRole("textbox", {
        name: /Kitchen note for Americano/,
      }),
      "Extra hot{Enter}"
    )

    // Turned into the whole-milk line's twin, it would lose the note: the
    // panel says so and keeps both lines.
    await user.click(
      within(cart).getByRole("button", { name: /Add-ons for Americano/ })
    )
    const panel = await within(cart).findByRole("region", {
      name: /Add-ons for Americano/,
    })
    await user.click(within(panel).getByRole("button", { name: /Whole/ }))
    await user.click(within(panel).getByRole("button", { name: /Save/ }))
    expect(
      await within(panel).findByText(
        /is already in the cart with these add-ons/
      )
    ).toBeInTheDocument()
    expect(within(cart).getAllByRole("listitem")).toHaveLength(2)
    expect(within(cart).getByDisplayValue("Extra hot")).toBeInTheDocument()
  })

  it("opens a key's panel under its own card, apart from another size's key", async () => {
    stubCafe({ withKeys: true })
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await screen.findByRole("group", { name: "Coffee" })
    const toggles = await within(grid).findAllByRole("button", {
      name: /^Add-ons for Americano/,
    })
    // One key each: the two sizes are two cards, each named with its size.
    expect(toggles).toHaveLength(2)
    expect(
      within(grid).queryByRole("button", { name: /^Add-ons for Water/ })
    ).toBeNull()

    // The milk is required, so Add asks for it first, under this key only.
    await user.click(
      within(grid).getByRole("button", { name: /^Add Americano.*Small/ })
    )
    const panel = await within(grid).findByRole("region", {
      name: /^Add-ons for Americano.*Small/,
    })
    expect(within(grid).getAllByRole("region")).toHaveLength(1)
    expect(toggles[0]).toHaveAttribute("aria-expanded", "true")
    expect(toggles[1]).toHaveAttribute("aria-expanded", "false")

    await user.click(within(panel).getByRole("button", { name: /Oat/ }))
    // 12.00 + 2.00 at the key's saved price.
    const confirm = within(panel).getByRole("button", { name: /Add to sale/ })
    expect(confirm).toHaveTextContent("14.00")
    await user.click(confirm)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 1 item" })
      ).toBeInTheDocument()
    )
    expect(within(grid).queryByRole("region")).toBeNull()
    await waitFor(() => expect(toggles[0]).toHaveFocus())
    // Only the small one's card counts it.
    expect(within(grid).getAllByText("1 in sale")).toHaveLength(1)

    // A key without add-ons adds at once, and Add becomes its stepper.
    await user.click(within(grid).getByRole("button", { name: /^Add Water/ }))
    await within(grid).findByRole("button", {
      name: /^Increase quantity for Water/,
    })
  })
})

describe("sell payment total", () => {
  it("waits for the new total after the cart changes instead of using the old one", async () => {
    stubCafe({ tableService: true })
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    for (const name of ["Add Flat white", "Add Water"])
      await user.click(await within(grid).findByRole("button", { name }))
    await openCart(user, 2)
    const next = () =>
      screen.getByRole("button", { name: "Continue to payment" })
    const due = () =>
      within(screen.getByRole("region", { name: "Bill" })).getByRole("status", {
        name: "Total",
      })
    await waitFor(() => expect(next()).toBeEnabled())
    await user.click(next())
    // A shop with tables starts at how they pay.
    await screen.findByRole("heading", { name: "How are they paying?" })
    await waitFor(() => expect(due()).toHaveTextContent("19.00"))
    await user.click(reviewBack())

    // Nothing waits between the change and Payment, so the preview still
    // belongs to the old cart.
    await openCartLine(user, "Flat white")
    fireEvent.click(screen.getByRole("button", { name: "Remove Flat white" }))
    fireEvent.click(next())
    expect(due()).toHaveTextContent("Checking…")
    expect(screen.queryByRole("button", { name: "Split the bill" })).toBeNull()
    fireEvent.click(
      within(screen.getByRole("list", { name: "Payment methods" })).getByRole(
        "button",
        { name: /^Cash/ }
      )
    )
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()

    await waitFor(() => expect(due()).toHaveTextContent("3.00"))
    await user.click(screen.getByRole("button", { name: "Pay another way" }))
    expect(
      screen.getByRole("button", { name: "Split the bill" })
    ).toBeInTheDocument()
  })
})
