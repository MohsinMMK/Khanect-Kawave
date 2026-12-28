import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "@/lib/toast"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  findPageScan,
  openEntry,
  openSaleOptions,
  openedEntry,
  cartPane,
  showCart,
  showItems,
  discardSale,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)
// The camera reads the phone's IMEI as soon as it opens.
vi.mock("./identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    title,
    onScan,
    onOpenChange,
  }: {
    title?: string
    onScan?: (code: string) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onScan?.("356000000000001")
        onOpenChange(false)
      }}
    >
      Read code in {title}
    </button>
  ),
}))

registerSellWorkspaceTestHooks()

const phones = { category_id: "phones", category_name: "Phones" }
const cases = { category_id: "cases", category_name: "Cases" }

// A phone shop: a serialized phone, a priced case and a sold-out case. Its
// phone has IMEI 356000000000001 in stock and its case barcode CASE-BC.
function stubPhoneShop() {
  const fetchMock = vi.fn(async (input: string) => {
    if (input.includes("/api/devices?imei=356000000000001"))
      return json([
        {
          id: "unit-1",
          variant_id: "iphone",
          status: "available",
          identifiers: [{ kind: "imei", value: "356000000000001" }],
        },
      ])
    if (input.endsWith("/api/catalog/barcodes/CASE-BC"))
      return json({
        id: "case",
        product_id: "case-product",
        sku: "CASE",
        barcode: "CASE-BC",
        name: "Clear case",
        tracking_mode: "quantity",
        is_active: true,
      })
    if (input.includes("/api/catalog/barcodes/"))
      return json({ error: { code: "not_found", message: "Not found" } }, 404)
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
  await openEntry(user, "browse")
  return screen.findByRole("group", { name: "All items" })
}

describe("sell photo cards", () => {
  it("adds a tapped item and counts it on its card", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    const addCase = within(grid).getByRole("button", { name: "Add Clear case" })
    const caseCard = addCase.closest('[data-slot="sell-item-card"]')
    expect(caseCard).toHaveTextContent("5 in stock")
    expect(
      within(grid).getByRole("button", { name: /Add Leather case/ })
    ).toBeDisabled()

    await user.click(addCase)
    await screen.findByRole("button", { name: "Cart 1 item" })
    await waitFor(() => expect(caseCard).toHaveTextContent("1 in sale"))
    // Add turns into a stepper that changes the same line.
    await user.click(
      within(grid).getByRole("button", { name: /Increase.*Clear case/i })
    )
    await waitFor(() => expect(caseCard).toHaveTextContent("2 in sale"))
    expect(
      within(grid).getByRole("group", { name: "Quantity for Clear case" })
    ).toHaveTextContent("2")
    await user.click(
      within(grid).getByRole("button", { name: /Decrease.*Clear case/i })
    )
    await user.click(
      await within(grid).findByRole("button", {
        name: "Remove Clear case from the sale",
      })
    )
    await screen.findByRole("button", { name: "Cart 0 items" })
    expect(
      within(grid).getByRole("button", { name: "Add Clear case" })
    ).toBeInTheDocument()
  })

  it("keeps the keyboard on the card as Add turns into the stepper", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    within(grid).getByRole("button", { name: "Add Clear case" }).focus()
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(
        within(grid).getByRole("button", { name: /Increase.*Clear case/i })
      ).toHaveFocus()
    )
    within(grid)
      .getByRole("button", { name: /Decrease.*Clear case|Remove Clear case/i })
      .focus()
    await user.keyboard("{Enter}")
    await screen.findByRole("button", { name: "Cart 0 items" })
    // The last line gone, the sale starts over at the scan field.
    expect(
      screen.getByRole("textbox", { name: "Search or scan" })
    ).toHaveFocus()
  })

  it("opens the device picker for a phone instead of adding it", async () => {
    const fetchMock = stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    await user.click(
      within(grid).getByRole("button", { name: /^Add iPhone 16/ })
    )

    await waitFor(() => expect(openedEntry()).toBe("device"))
    expect(screen.getByText(/Units of/)).toHaveTextContent("Units of iPhone 16")
    // A tracked unit is never priced as a counted item.
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes("item_id=iphone")
      )
    ).toBe(false)
    expect(
      screen.getByRole("button", { name: "Cart 0 items" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "All devices" }))
    expect(screen.queryByText(/Units of/)).toBeNull()
  })

  it("opens on the cards and adds a scanned phone, or opens a scanned barcode's item", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const scan = await findPageScan()
    await waitFor(() => expect(scan).toHaveFocus())
    expect(openedEntry()).toBe("browse")

    // A phone's IMEI adds that unit at its saved price, staying on the cards.
    await user.keyboard("356000000000001{Enter}")
    await screen.findByRole("button", { name: "Cart 1 item" })
    expect(openedEntry()).toBe("browse")
    await waitFor(() => expect(scan).toHaveFocus())
    expect(scan).toHaveValue("")

    // A code no device has is tried as a barcode, opening its item's form.
    await user.keyboard("CASE-BC{Enter}")
    await waitFor(() => expect(openedEntry()).toBe("item"))
    expect(
      screen.getByRole("button", { name: /^Change accessory, Clear case/ })
    ).toBeInTheDocument()

    // A code nothing has opens the item form with the reason, ready to rescan.
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.type(await findPageScan(), "NOPE{Enter}")
    const barcode = await screen.findByLabelText("Scan to fill")
    await waitFor(() => expect(barcode).toHaveFocus())
    expect(barcode).toHaveValue("NOPE")
    expect(screen.getByText(/Barcode not found/)).toBeInTheDocument()
  })

  it("keeps the customer while a scanned barcode is being looked up", async () => {
    const shop = stubPhoneShop()
    let finishLookup: (() => void) | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/pos/sell-customers"))
          return json([
            {
              id: "trade",
              display_name: "Trade customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
        if (input.endsWith("/api/catalog/barcodes/CASE-BC"))
          await new Promise<void>((resolve) => {
            finishLookup = resolve
          })
        return shop(input)
      })
    )
    const refused = vi.spyOn(toast, "error")
    renderSellWorkspace()
    const user = userEvent.setup()
    await user.type(await findPageScan(), "CASE-BC{Enter}")
    await waitFor(() => expect(finishLookup).toBeDefined())

    await openSaleOptions(user)
    const picker = within(
      screen.getByRole("dialog", { name: "Order and customer" })
    ).getByRole("combobox")
    await user.click(picker)
    await user.click(
      await screen.findByRole("option", { name: /Trade customer/ })
    )
    expect(refused).toHaveBeenCalledWith(
      "Wait for the cart change to save before changing customer"
    )
    expect(
      screen.queryByRole("button", { name: /Change Trade customer/ })
    ).toBeNull()
    finishLookup?.()
    await waitFor(() => expect(openedEntry()).toBe("item"))
  })

  it("opens the cart in the items' place on a phone, with Discard in its bar", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 375,
    })
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    await findPageScan()
    // A phone opens on the items, the cart closed, its bar nowhere.
    expect(screen.queryByRole("region", { name: "Cart" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Cart actions" })).toBeNull()

    await showCart(user)
    expect(cartPane()).toBeInTheDocument()
    expect(screen.queryByRole("textbox", { name: "Scan" })).toBeNull()
    await discardSale(user)
    expect(
      await screen.findByRole("alertdialog", { name: /discard/i })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))

    // Closing the cart brings the same items back.
    await showItems(user)
    expect(screen.queryByRole("region", { name: "Cart" })).toBeNull()
    expect(await findPageScan()).toBeInTheDocument()
  })

  it("adds what the camera reads from the scan field", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    await findPageScan()
    await user.click(screen.getByRole("button", { name: "Scan with camera" }))
    await user.click(
      screen.getByRole("button", {
        name: "Read code in Scan IMEI, serial or barcode",
      })
    )
    await screen.findByRole("button", { name: "Cart 1 item" })
    expect(openedEntry()).toBe("browse")
  })

  it("switches the cards to List rows that still add and step", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    const grid = await browse(user)
    const chooseView = async (name: string) => {
      await user.click(screen.getByRole("button", { name: "View" }))
      await user.click(await screen.findByRole("menuitemradio", { name }))
    }
    await user.click(screen.getByRole("button", { name: "View" }))
    expect(
      await screen.findByRole("menuitemradio", { name: "Gallery" })
    ).toHaveAttribute("aria-checked", "true")
    await user.click(screen.getByRole("menuitemradio", { name: "List" }))
    await waitFor(() =>
      expect(grid.querySelectorAll('[data-slot="sell-item-row"]')).toHaveLength(
        3
      )
    )
    expect(grid.querySelector('[data-slot="sell-item-card"]')).toBeNull()
    const addCase = within(grid).getByRole("button", { name: "Add Clear case" })
    const caseRow = addCase.closest('[data-slot="sell-item-row"]')
    expect(caseRow).toHaveTextContent("5 in stock")
    await user.click(addCase)
    await waitFor(() => expect(caseRow).toHaveTextContent("1 in sale"))
    await user.click(
      within(grid).getByRole("button", { name: /Increase.*Clear case/i })
    )
    await waitFor(() => expect(caseRow).toHaveTextContent("2 in sale"))

    await chooseView("Gallery")
    await waitFor(() =>
      expect(
        grid.querySelectorAll('[data-slot="sell-item-card"]')
      ).toHaveLength(3)
    )
  })

  it("narrows the cards by section and search", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    await browse(user)
    // A word that finds cards narrows them; Enter does not scan it.
    await user.type(await findPageScan(), "clear{Enter}")
    const grid = screen.getByRole("group", { name: "All items" })
    await waitFor(() =>
      expect(
        grid.querySelectorAll('[data-slot="sell-item-card"]')
      ).toHaveLength(1)
    )
    expect(screen.getByText("1 item")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Cart 1 item/ })).toBeNull()
  })

  it("does not scan a name sold in another section", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    await browse(user)
    const sections = screen.getByRole("group", { name: "Section" })
    await user.click(within(sections).getByRole("button", { name: "Phones" }))
    // Leather case is in Cases: Phones shows nothing, and the form stays shut.
    await user.type(await findPageScan(), "leather{Enter}")
    await waitFor(() => expect(screen.getByText("0 items")).toBeInTheDocument())
    expect(openedEntry()).toBe("browse")
    expect(screen.queryByLabelText("Scan to fill")).toBeNull()
  })

  it("holds the item controls above the cards as they scroll", async () => {
    stubPhoneShop()
    renderSellWorkspace()
    const user = userEvent.setup()
    await browse(user)
    // jsdom lays nothing out, so this checks what sits in the pinned block.
    const pin = document.querySelector('[data-slot="sell-items-pin"]')
    expect(pin).toHaveClass("sticky")
    const sections = screen.getByRole("group", { name: "Section" })
    const scan = await findPageScan()
    const view = screen.getByRole("button", { name: "View" })
    for (const control of [sections, scan, view])
      expect(pin).toContainElement(control)
    expect(pin).not.toContainElement(
      screen.getByRole("group", { name: "All items" })
    )
    // On phones row 1 (search, + Item, help) scrolls away; the section tabs
    // and the Filter, Sort and View buttons stay.
    const head = document.querySelector('[data-slot="sell-items-head"]')
    expect(head).toContainElement(scan)
    expect(head).toContainElement(
      screen.getByRole("button", { name: "Enter an item by hand" })
    )
    expect(head).toContainElement(
      screen.getByRole("heading", { name: "Add an item" })
    )
    expect(head).not.toContainElement(sections)
    expect(head).not.toContainElement(view)
  })
})
