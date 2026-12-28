import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { previewPromotions } from "@/lib/api"
import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"
import {
  DEFAULT_SCALE_LABEL_CONFIG,
  ean13CheckDigit,
  writeScaleLabelConfig,
} from "@/lib/scale-label"
import {
  changeAccessory,
  chooseCheckoutCustomer,
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  openCart,
  openSaleOptions,
  openMoreDetails,
  pickAccessory,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariant,
  sellVariantList,
  chooseService,
  findEntryOffered,
  openEntry,
  backToCart,
  reviewBack,
  cartPane,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

// Cheddar sold by the kilogram, barcode 001234, at this price per kg.
function stubWeighedCheese(unitPrice: string) {
  const cheese = {
    id: "cheese-1",
    product_id: "product-1",
    sku: "CHEESE-001",
    barcode: "001234",
    name: "Cheddar",
    tracking_mode: "quantity",
    condition_default: "new",
    required_identifier_kind: null,
    base_selling_price: null,
    is_active: true,
  }
  const fetch = vi.fn(async (input: string) => {
    if (input.endsWith("/api/transaction-date"))
      return json(foundationDateReadiness("2026-09-15"))
    if (input.endsWith("/api/auth/me"))
      return json({ id: "owner", username: "owner", role: "owner" })
    if (input.endsWith("/api/pos/sell-variants"))
      return sellVariantList([cheese])
    if (input.endsWith("/api/catalog/unit-profiles"))
      return json([
        {
          variant_id: "cheese-1",
          tracking_mode: "quantity",
          base_unit_id: "kg",
          base_unit_name: "Kilogram",
          base_unit_symbol: "kg",
          stock_precision_class: "measured",
          configuration_version: 1,
          status: "configured",
          packs: [],
        },
      ])
    if (input.endsWith("/api/catalog/barcodes/001234")) return json(cheese)
    if (input.includes("/api/catalog/barcodes/"))
      return json({ error: { code: "not_found", message: "Not found" } }, 404)
    if (input.includes("/api/pricing/resolve"))
      return json({
        price: unitPrice,
        source_type: "base_price",
        source_label: "Base price",
        price_group_id: null,
      })
    if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
    return json([])
  })
  vi.stubGlobal("fetch", fetch)
}

describe("sequential sale", () => {
  function resetBetweenRenders() {
    cleanup()
    window.localStorage.clear()
    vi.mocked(previewPromotions).mockReset()
  }

  it("fills the accessory from the inline scan field: Enter shows a miss, a Tab-terminated wedge picks it, no dialog opens", async () => {
    const fetch = vi.fn(async (input: string) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/auth/me"))
        return json({ id: "owner", username: "owner", role: "owner" })
      if (input.endsWith("/api/pos/sell-variants"))
        return sellVariantList([
          {
            id: "case-1",
            product_id: "product-1",
            sku: "CASE-001",
            barcode: "001234",
            name: "Clear case",
            tracking_mode: "quantity",
            condition_default: "new",
            required_identifier_kind: null,
            base_selling_price: null,
            is_active: true,
          },
        ])
      if (input.endsWith("/api/catalog/unit-profiles")) return json([])
      if (input.endsWith("/api/catalog/barcodes/999"))
        return json({ error: { code: "not_found", message: "Not found" } }, 404)
      if (input.endsWith("/api/catalog/barcodes/001234"))
        return json({
          id: "case-1",
          product_id: "product-1",
          sku: "CASE-001",
          barcode: "001234",
          name: "Clear case",
          tracking_mode: "quantity",
          condition_default: "new",
          required_identifier_kind: null,
          base_selling_price: null,
          is_active: true,
        })
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "10.00",
          source_type: "base_price",
          source_label: "Base price",
          price_group_id: null,
        })
      if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
      return json([])
    })
    vi.stubGlobal("fetch", fetch)
    window.localStorage.setItem(
      KEYBOARD_WEDGE_STORAGE_KEY,
      JSON.stringify({ suffix: "tab" })
    )
    renderSellWorkspace()
    const user = userEvent.setup()

    await findEntryOffered("device")
    expect(screen.queryByRole("button", { name: "Find barcode" })).toBeNull()
    await openEntry(user, "item")
    const scannerInput = screen.getByRole("textbox", { name: "Scan to fill" })
    const camera = screen.getByRole("button", {
      name: "Scan accessory barcode with camera",
    })
    expect(camera).toHaveAttribute("aria-haspopup", "dialog")
    // The camera sits inside the field, like the IMEI scanner.
    expect(camera.closest('[data-slot="input-group"]')).toBe(
      scannerInput.closest('[data-slot="input-group"]')
    )
    expect(camera.closest('[data-slot="input-group"]')).not.toBeNull()
    await user.type(scannerInput, "999{Enter}")
    expect(await screen.findByText(/^Barcode not found\./)).toBeInTheDocument()
    expect(scannerInput).toHaveAttribute("aria-invalid", "true")
    expect(scannerInput).toHaveAccessibleDescription(/^Barcode not found\./)
    await user.clear(scannerInput)
    expect(scannerInput).toHaveAttribute("aria-invalid", "false")
    await user.type(scannerInput, "001234{Tab}")

    // Find an accessory shows only what the scan chose.
    const chosen = await screen.findByRole("region", {
      name: "Chosen accessory",
    })
    expect(chosen).toHaveTextContent("Clear case")
    expect(chosen).toHaveTextContent("CASE-001")
    // The field clears and keeps focus for the next scan; no dialog opens.
    await waitFor(() => expect(scannerInput).toHaveValue(""))
    expect(scannerInput).toHaveFocus()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(fetch).not.toHaveBeenCalledWith(
      "/api/sales",
      expect.objectContaining({ method: "POST" })
    )
  })

  it("reads a scale label as the weighed item and its weight, and a plain scan goes back to one", async () => {
    stubWeighedCheese("40.00")
    writeScaleLabelConfig({ ...DEFAULT_SCALE_LABEL_CONFIG, enabled: true })
    // Prefix 2, item code 001234, 1.250 kg, then the check digit.
    const first12 = "200123401250"
    const label = `${first12}${ean13CheckDigit(first12)}`
    renderSellWorkspace()
    const user = userEvent.setup()

    await findEntryOffered("device")
    await openEntry(user, "item")
    const scannerInput = screen.getByRole("textbox", { name: "Scan to fill" })
    await user.type(scannerInput, `${label}{Enter}`)

    const chosen = await screen.findByRole("region", {
      name: "Chosen accessory",
    })
    expect(chosen).toHaveTextContent("Cheddar")
    await waitFor(() =>
      expect(document.querySelector("#acc-qty")).toHaveValue("1.250")
    )
    expect(scannerInput).toHaveValue("")

    await user.type(scannerInput, "001234{Enter}")
    await waitFor(() =>
      expect(document.querySelector("#acc-qty")).toHaveValue("1")
    )
  })

  it("refuses a price label's quantity once the price changed before Add", async () => {
    stubWeighedCheese("40.00")
    writeScaleLabelConfig({
      ...DEFAULT_SCALE_LABEL_CONFIG,
      enabled: true,
      value: "price",
    })
    // Prefix 2, item code 001234, price 7.50, then the check digit.
    const first12 = "200123400750"
    renderSellWorkspace()
    const user = userEvent.setup()

    await findEntryOffered("device")
    await openEntry(user, "item")
    await user.type(
      screen.getByRole("textbox", { name: "Scan to fill" }),
      `${first12}${ean13CheckDigit(first12)}{Enter}`
    )
    await waitFor(() =>
      expect(document.querySelector("#acc-qty")).toHaveValue("0.1875")
    )
    const price = screen.getByLabelText("Unit price (QAR)")
    await waitFor(() => expect(price).toHaveValue("40.00"))
    await user.clear(price)
    await user.type(price, "50.00")
    await user.click(screen.getByRole("button", { name: "Add accessory" }))

    expect(
      await screen.findByText(/The price changed after the label was scanned/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Cart items" })).toBeNull()
  })

  it("joins a second price label to its line at the weight both prices come to", async () => {
    stubWeighedCheese("90.00")
    writeScaleLabelConfig({
      ...DEFAULT_SCALE_LABEL_CONFIG,
      enabled: true,
      value: "price",
    })
    // Prefix 2, item code 001234, price 5.00, then the check digit.
    const first12 = "200123400500"
    const label = `${first12}${ean13CheckDigit(first12)}`
    renderSellWorkspace()
    const user = userEvent.setup()

    await findEntryOffered("device")
    await openEntry(user, "item")
    const scannerInput = screen.getByRole("textbox", { name: "Scan to fill" })
    const cart = () => screen.getByRole("list", { name: "Cart items" })

    await user.type(scannerInput, `${label}{Enter}`)
    await waitFor(() =>
      expect(document.querySelector("#acc-qty")).toHaveValue("0.0556")
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("90.00")
    )
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await waitFor(() =>
      expect(
        within(cart()).getByLabelText("Quantity for Cheddar", {
          selector: "input",
        })
      ).toHaveValue("0.0556")
    )

    await user.type(scannerInput, `${label}{Enter}`)
    await waitFor(() =>
      expect(document.querySelector("#acc-qty")).toHaveValue("0.0556")
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("90.00")
    )
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    // 0.0556 twice would charge 10.01; 0.1111 charges the labels' 10.00.
    await waitFor(() =>
      expect(
        within(cart()).getByLabelText("Quantity for Cheddar", {
          selector: "input",
        })
      ).toHaveValue("0.1111")
    )
  })

  it("uses automatic preview net, manual replacement, and explicit stale-promotion review before retry", async () => {
    vi.mocked(previewPromotions).mockImplementationOnce(async () => ({
      discount: "10.00",
      net: "40.00",
      token: "automatic-discount-token",
    }))
    const posts: {
      idempotency_key: string
      settlements: { amount: string }[]
      discount_amount?: string
      manual_discount_reason?: string
      promotion_preview_token?: string | null
    }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/periods/open"))
          return json([
            {
              id: "period",
              name: "September",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
            },
          ])
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: null,
            source_type: "manual",
            source_label: "Manual price",
            price_group_id: null,
          })
        if (input.endsWith("/api/sales") && init?.method === "POST") {
          posts.push(
            JSON.parse(typeof init.body === "string" ? init.body : "{}")
          )
          return posts.length === 1
            ? json(
                {
                  error: {
                    code: "conflict",
                    message:
                      "The discounts changed. Review them and try again.",
                  },
                },
                409
              )
            : json({ id: "sale", doc_number: "SI-1", party_id: null }, 201)
        }
        return json([])
      })
    )
    renderSellWorkspace()
    const user = userEvent.setup()
    expect(
      await screen.findByRole("button", { name: "Cart 0 items" })
    ).toBeInTheDocument()
    await openCart(user, 0)
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    const policyHelp = screen.getByRole("button", { name: "How a sale goes" })
    expect(
      screen.queryByText(/No tax is currently applied/)
    ).not.toBeInTheDocument()
    // The trigger also opens on hover; a bare click avoids racing its delay.
    policyHelp.focus()
    fireEvent.click(policyHelp)
    expect(
      await screen.findByText(/No tax is currently applied/)
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByText(/No tax is currently applied/)
      ).not.toBeInTheDocument()
    )
    expect(policyHelp).toHaveFocus()
    expect(screen.getByLabelText("IMEI or serial")).toBeInTheDocument()
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
    await chooseService(user, "Setup")
    await user.type(screen.getByLabelText("Fee (QAR)"), "50")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user, "Card terminal")
    // The checkout takes the page: the items are out of reach.
    expect(screen.queryByRole("region", { name: "New sale" })).toBeNull()
    const total = () =>
      within(screen.getByRole("region", { name: "Bill" })).getByRole("status", {
        name: "Total",
      })
    await waitFor(() => expect(total()).toHaveTextContent("40.00"))
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    // More than is left to pay cannot complete the sale.
    await user.click(screen.getByRole("button", { name: "Pay another way" }))
    await user.click(
      screen.getByRole("button", { name: "Split between payments" })
    )
    await choosePaymentMethod(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "50")
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "40")
    await user.type(screen.getByLabelText("Terminal reference"), "TERMINAL-1")
    // The automatic promotion's preview may still be on its way.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await backToCart(user)
    await openCart(user, 1)
    expect(
      within(cartPane()).getByRole("heading", { level: 2 })
    ).toHaveTextContent("Walk-in customer")
    await continueToPayment(user, "Card terminal")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue(
      "TERMINAL-1"
    )
    await user.click(screen.getByRole("button", { name: /^Discount\s*Add/ }))
    await user.clear(screen.getByLabelText("Manual discount"))
    await user.type(screen.getByLabelText("Manual discount"), "5.00")
    await user.type(
      screen.getByLabelText("Promotion replacement reason"),
      "staff replacement"
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    expect(posts).toHaveLength(0)
    expect(screen.getByLabelText("Terminal reference")).toHaveValue(
      "TERMINAL-1"
    )
    // Part of the sale cannot complete it: Add payment is offered instead.
    await user.click(screen.getByRole("button", { name: "Pay another way" }))
    await user.click(
      screen.getByRole("button", { name: "Split between payments" })
    )
    await choosePaymentMethod(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "30")
    expect(
      screen.queryByRole("button", { name: "Complete sale" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add payment" })).toBeEnabled()
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "45")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Promotion changed. Check the total."
    )
    expect(posts).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.click(
      await screen.findByRole("button", { name: "Review renewed promotion" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    expect(
      await screen.findByRole("heading", { name: "Sale complete" })
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole("link", { name: "See the invoice" })
    )
    expect(await screen.findByText("Posted sale")).toBeInTheDocument()
    expect(posts[1].idempotency_key).toBe(posts[0].idempotency_key)
    expect(posts[1].settlements[0].amount).toBe("45.00")
    expect(posts[1].discount_amount).toBe("5.00")
    expect(posts[0].manual_discount_reason).toBe("staff replacement")
    // The renewed preview has no promotion to replace, so the reason the
    // server would refuse is no longer sent.
    expect(posts[1]).not.toHaveProperty("manual_discount_reason")
    expect(posts[1].promotion_preview_token).toBe("reviewed-promotion-token")
  })

  it("posts a fully promoted zero-net sale without settlement rows", async () => {
    vi.mocked(previewPromotions).mockImplementationOnce(async () => ({
      discount: "50.00",
      net: "0.00",
      token: "fully-discounted-token",
    }))
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/periods/open"))
          return json([
            {
              id: "period",
              name: "September",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
            },
          ])
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: null,
            source_type: "manual",
            source_label: "Manual price",
            price_group_id: null,
          })
        if (input.endsWith("/api/sales") && init?.method === "POST") {
          posts.push(
            JSON.parse(typeof init.body === "string" ? init.body : "{}")
          )
          return json({ id: "sale", doc_number: "SI-0", party_id: null }, 201)
        }
        return json([])
      })
    )
    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseService(user, "Setup")
    await user.type(screen.getByLabelText("Fee (QAR)"), "50")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    expect(
      await screen.findByText(
        "Discount covers the full sale. No payment is needed."
      )
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual(
      expect.objectContaining({
        settlements: [],
        promotion_preview_token: "fully-discounted-token",
      })
    )
  })

  it("keeps the prior customer when repricing fails and requires confirmation for a manual-price fallback", async () => {
    let failedRepricing = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/pos/sell-customers"))
          return json([
            {
              id: "failed-customer",
              display_name: "Unavailable pricing",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
            {
              id: "manual-customer",
              display_name: "Manual customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
        if (input.includes("party_id=failed-customer")) {
          failedRepricing += 1
          return json({ error: { message: "Pricing refresh failed" } }, 500)
        }
        if (input.includes("party_id=manual-customer"))
          return json({
            price: null,
            source_type: "manual",
            source_label: "Manual price required",
            price_group_id: null,
          })
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "90.00",
            source_type: "price_group",
            source_label: "Retail",
            price_group_id: "retail",
          })
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseService(user, "Setup")
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("90.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    await chooseCheckoutCustomer(user, "Unavailable pricing")

    await waitFor(() => expect(failedRepricing).toBeGreaterThan(0))
    const customers = within(screen.getByRole("list", { name: "Customers" }))
    // The prior customer stays: the sale is still for the walk-in.
    await waitFor(() =>
      expect(
        customers.getByRole("button", { name: /Walk-in customer/ })
      ).toBeEnabled()
    )
    expect(
      customers.getByRole("button", { name: /Walk-in customer/ })
    ).toHaveAttribute("aria-current", "true")
    expect((await screen.findAllByText("QAR 90.00")).length).toBeGreaterThan(0)

    await chooseCheckoutCustomer(user, "Manual customer")
    expect(
      await screen.findByText("Price needs confirmation")
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Confirm Setup at QAR 90.00" })
    )
    expect(
      screen.queryByText("Price needs confirmation")
    ).not.toBeInTheDocument()
  })

  it("serializes customer switches while cart repricing is in flight", async () => {
    let finishRepricing: ((response: Response) => void) | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/pos/sell-customers"))
          return json([
            {
              id: "slow-customer",
              display_name: "Slow customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
        if (input.includes("party_id=slow-customer")) {
          return new Promise<Response>((resolve) => {
            finishRepricing = resolve
          })
        }
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "90.00",
            source_type: "price_group",
            source_label: "Retail",
            price_group_id: "retail",
          })
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseService(user, "Setup")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    await chooseCheckoutCustomer(user, "Slow customer")

    const slow = () =>
      within(screen.getByRole("list", { name: "Customers" })).getByRole(
        "button",
        { name: /Slow customer/ }
      )
    await waitFor(() => expect(slow()).toBeDisabled())
    expect(reviewBack()).toBeDisabled()
    expect(screen.getByText("Updating prices…")).toBeInTheDocument()
    finishRepricing?.(
      json({
        price: "80.00",
        source_type: "price_group",
        source_label: "Trade",
        price_group_id: "trade",
      })
    )
    await waitFor(() =>
      expect(screen.getAllByText("QAR 80.00").length).toBeGreaterThan(0)
    )
  })

  it("adds nothing at the old customer's prices while the cart's customer changes", async () => {
    let finishRepricing: ((response: Response) => void) | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/pos/sell-customers"))
          return json([
            {
              id: "slow-customer",
              display_name: "Slow customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
        if (input.includes("party_id=slow-customer")) {
          return new Promise<Response>((resolve) => {
            finishRepricing = resolve
          })
        }
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "90.00",
            source_type: "price_group",
            source_label: "Retail",
            price_group_id: "retail",
          })
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseService(user, "Setup")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await openSaleOptions(user)
    const items = () =>
      screen.getByRole("group", { name: "Add sale items", hidden: true })
    expect(items()).toBeEnabled()
    await user.click(
      within(
        screen.getByRole("dialog", { name: "Order and customer" })
      ).getByRole("combobox")
    )
    await user.click(
      await screen.findByRole("option", { name: /Slow customer/ })
    )
    await waitFor(() => expect(items()).toBeDisabled())
    finishRepricing?.(
      json({
        price: "80.00",
        source_type: "price_group",
        source_label: "Trade",
        price_group_id: "trade",
      })
    )
    await waitFor(() => expect(items()).toBeEnabled())
  })

  it("keeps accessory and service pricing bound to the current selection and protects edits", async () => {
    const forms = [
      {
        tab: "Accessory",
        endpoint: "/api/pos/sell-variants",
        items: [
          {
            id: "accessory-a",
            sku: "A",
            name: "Cable A",
            tracking_mode: "quantity",
            is_active: true,
          },
          {
            id: "accessory-b",
            sku: "B",
            name: "Cable B",
            tracking_mode: "quantity",
            is_active: true,
          },
        ].map(sellVariant),
        // Accessories are rows in Find an accessory, picked by item code.
        options: ["A", "B"],
        prices: ["10.00", "20.00"],
        labels: ["A group", "B group"],
        priceLabel: "Unit price (QAR)",
        typed: "77",
      },
      {
        tab: "Service",
        endpoint: "/api/services",
        items: [
          { id: "service-a", name: "Setup A", is_active: true },
          { id: "service-b", name: "Setup B", is_active: true },
        ],
        options: ["Setup A", "Setup B"],
        prices: ["30.00", "40.00"],
        labels: ["A service", "B service"],
        priceLabel: "Fee (QAR)",
        typed: "88",
      },
    ]

    for (const form of forms) {
      resetBetweenRenders()
      const pendingByItem = new Map<
        string,
        ReturnType<typeof deferred<Response>>[]
      >()
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-09-15"))
          if (input.endsWith("/api/auth/me"))
            return json({ id: "owner", username: "owner", role: "owner" })
          if (input.endsWith(form.endpoint)) return json(form.items)
          if (input.includes("/api/pricing/resolve")) {
            const itemId = new URL(input, "http://localhost").searchParams.get(
              "item_id"
            )!
            const request = deferred<Response>()
            pendingByItem.set(itemId, [
              ...(pendingByItem.get(itemId) ?? []),
              request,
            ])
            return request.promise
          }
          if (input.endsWith("/api/settings"))
            return json(shopSettingsFixture())
          return json([])
        })
      )

      const noun = form.tab.toLowerCase()
      const [idA, idB] = form.items.map((item) => item.id)
      const saved = (index: 0 | 1) =>
        json({
          price: form.prices[index],
          source_type: "price_group",
          source_label: form.labels[index],
          price_group_id: index === 0 ? "a" : "b",
        })
      renderSellWorkspace()
      const user = userEvent.setup()
      await openEntry(user, form.tab === "Accessory" ? "item" : "service")
      const accessory = form.tab === "Accessory"
      // An accessory's price shows only once one is chosen, so look it up
      // each time.
      const price = () => screen.getByLabelText(form.priceLabel)
      const choose = async (option: string) => {
        if (accessory) return pickAccessory(user, option)
        await user.click(screen.getByRole("combobox", { name: form.tab }))
        await user.click(await screen.findByRole("option", { name: option }))
      }
      // Change puts a chosen accessory back.
      const clearChoice = async () => {
        if (accessory) return changeAccessory(user)
        await choose(`Clear ${noun}`)
      }

      // A late answer for an earlier selection never overwrites the current one.
      await choose(form.options[0])
      await waitFor(() => expect(pendingByItem.get(idA)).toHaveLength(1))
      await choose(form.options[1])
      await waitFor(() => expect(pendingByItem.get(idB)).toHaveLength(1))
      await act(async () => pendingByItem.get(idB)![0].resolve(saved(1)))
      await waitFor(() => expect(price()).toHaveValue(form.prices[1]))
      await act(async () => pendingByItem.get(idA)![0].resolve(saved(0)))
      expect(price()).toHaveValue(form.prices[1])

      // A typed price survives the saved price arriving afterwards.
      await choose(form.options[0])
      await waitFor(() => expect(pendingByItem.get(idA)).toHaveLength(2))
      await user.type(price(), form.typed)
      await act(async () => pendingByItem.get(idA)![1].resolve(saved(0)))
      await waitFor(() => expect(price()).toHaveValue(form.typed))
      expect(
        screen.getByText(`${form.labels[0]}: QAR ${form.prices[0]}`)
      ).toBeInTheDocument()

      // Clearing the selection ignores the pending answer.
      await choose(form.options[1])
      await waitFor(() => expect(pendingByItem.get(idB)).toHaveLength(2))
      await clearChoice()
      await act(async () => pendingByItem.get(idB)![1].resolve(saved(1)))
      if (accessory) {
        expect(screen.queryByLabelText(form.priceLabel)).toBeNull()
        expect(
          screen.queryByRole("region", { name: "Chosen accessory" })
        ).toBeNull()
      } else {
        expect(price()).toHaveValue("")
        expect(price()).toBeDisabled()
        expect(
          screen.getByRole("combobox", { name: form.tab })
        ).toHaveTextContent(`Select ${noun}`)
      }

      // A failed lookup blocks Add.
      await choose(form.options[0])
      await waitFor(() => expect(pendingByItem.get(idA)).toHaveLength(3))
      await act(async () =>
        pendingByItem
          .get(idA)![2]
          .resolve(json({ error: { message: "Pricing unavailable" } }, 500))
      )
      expect(
        await screen.findByText(
          "Service unavailable. Check connection and retry."
        )
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: `Add ${noun}` })).toBeDisabled()
    }
  })

  it("recovers from an invalid quantity, price or fee without retrying the saved price, but keeps a failed final lookup blocking", async () => {
    let finalPrice: Promise<Response> | null = null
    let resolveCalls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/pos/sell-variants")) {
          return sellVariantList([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.includes("/api/pricing/resolve")) {
          resolveCalls += 1
          if (finalPrice && resolveCalls > 1) return finalPrice
          return json({
            price: input.includes("item_id=service") ? "50.00" : "20.00",
            source_type: "base",
            source_label: "Base selling price",
            price_group_id: null,
          })
        }
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )
    const rows = [
      {
        tab: "Accessory",
        option: "CASE",
        priceLabel: "Unit price (QAR)",
        field: "Quantity",
        invalid: "0",
        message: "Enter a positive quantity with up to 4 decimals",
        valid: "1",
      },
      {
        tab: "Accessory",
        option: "CASE",
        priceLabel: "Unit price (QAR)",
        field: "Unit price (QAR)",
        invalid: "invalid",
        message: "Enter a QAR price with up to 2 decimals",
        valid: "25",
      },
      {
        tab: "Service",
        option: "Setup",
        priceLabel: "Fee (QAR)",
        field: "Fee (QAR)",
        invalid: "invalid",
        message: "Enter a QAR fee with up to 2 decimals",
        valid: "55",
      },
    ]

    for (const row of rows) {
      resetBetweenRenders()
      renderSellWorkspace()
      const user = userEvent.setup()
      await openEntry(user, row.tab === "Accessory" ? "item" : "service")
      if (row.tab === "Accessory") await pickAccessory(user, row.option)
      else {
        await user.click(screen.getByRole("combobox", { name: row.tab }))
        await user.click(
          await screen.findByRole("option", { name: row.option })
        )
      }
      await waitFor(() =>
        expect(screen.getByLabelText(row.priceLabel)).not.toHaveValue("")
      )
      const field = screen.getByLabelText(row.field)
      const add = screen.getByRole("button", {
        name: `Add ${row.tab.toLowerCase()}`,
      })

      await user.clear(field)
      await user.type(field, row.invalid)
      await user.click(add)
      expect(screen.getByText(row.message)).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Reload saved price" })
      ).not.toBeInTheDocument()

      await user.clear(field)
      await user.type(field, row.valid)
      expect(add).toBeEnabled()
      await user.click(add)
      await openCart(user, 1)
      expect(
        screen.getByRole("button", { name: "Cart 1 item" })
      ).toBeInTheDocument()
    }

    resetBetweenRenders()
    const failedFinalPrice = deferred<Response>()
    finalPrice = failedFinalPrice.promise
    resolveCalls = 0
    renderSellWorkspace()
    const user = userEvent.setup()
    await openEntry(user, "item")
    await pickAccessory(user, "CASE")
    // A pick from the list starts at Quantity.
    await waitFor(() => expect(screen.getByLabelText("Quantity")).toHaveFocus())
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    const add = screen.getByRole("button", { name: "Add accessory" })
    await user.click(add)
    await act(async () => {
      failedFinalPrice.resolve(
        json({ error: { message: "Accessory pricing unavailable" } }, 500)
      )
    })
    expect(
      await screen.findByText(
        "Service unavailable. Check connection and retry."
      )
    ).toBeInTheDocument()
    expect(add).toBeDisabled()

    const quantity = screen.getByLabelText("Quantity")
    await user.clear(quantity)
    await user.type(quantity, "2")
    expect(add).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Reload saved price" })
    ).toBeInTheDocument()
  })

  it("adds a service only once while final price validation is pending", async () => {
    const finalPrice = deferred<Response>()
    let resolveCalls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.includes("/api/pricing/resolve")) {
          resolveCalls += 1
          return resolveCalls === 1
            ? json({
                price: "50.00",
                source_type: "base",
                source_label: "Base selling price",
                price_group_id: null,
              })
            : finalPrice.promise
        }
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseService(user, "Setup")
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
    )
    const add = screen.getByRole("button", { name: "Add service" })
    await user.dblClick(add)
    await waitFor(() => expect(add).toBeDisabled())
    expect(resolveCalls).toBe(2)
    await act(async () => {
      finalPrice.resolve(
        json({
          price: "50.00",
          source_type: "base",
          source_label: "Base selling price",
          price_group_id: null,
        })
      )
    })
    await openCart(user, 1)
    expect(
      screen.getByRole("button", { name: "Cart 1 item" })
    ).toBeInTheDocument()
    expect(resolveCalls).toBe(2)
  })

  it("blocks cashier pack price entry without a pack-specific saved price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "cashier", username: "cashier", role: "cashier" })
        if (input.endsWith("/api/pos/sell-variants")) {
          return sellVariantList([
            {
              id: "cable",
              sku: "CAB-1",
              name: "Cable",
              tracking_mode: "quantity",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) {
          return json([
            {
              variant_id: "cable",
              tracking_mode: "quantity",
              base_unit_symbol: "ea",
              stock_precision_class: "whole",
              configuration_version: 2,
              status: "configured",
              packs: [
                {
                  id: "box-12",
                  pack_key: "box",
                  version: 1,
                  variant_id: "cable",
                  name: "Box",
                  symbol: "box",
                  stock_numerator: "12",
                  stock_denominator: "1",
                  is_active: true,
                  superseded_by_id: null,
                },
              ],
            },
          ])
        }
        if (input.includes("/api/pricing/resolve")) {
          return json({
            price: "20.00",
            source_type: "base",
            source_label: "Base selling price",
            price_group_id: null,
          })
        }
        if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await openEntry(user, "item")
    await pickAccessory(user, "CAB-1")
    await user.click(await screen.findByRole("combobox", { name: "Unit" }))
    await user.click(await screen.findByRole("option", { name: /Box \(box\)/ }))
    expect(
      await screen.findByText("You do not have permission to set a pack price")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Unit price (QAR) per box")).toHaveValue("")
    expect(screen.getByRole("button", { name: "Add accessory" })).toBeDisabled()
  })

  it("adds a scanned device only once while lookup is pending, by double click or repeated Enter", async () => {
    for (const repeat of ["double click", "repeated Enter"] as const) {
      resetBetweenRenders()
      const deviceLookup = deferred<Response>()
      let deviceRequests = 0
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-09-15"))
          if (input.endsWith("/api/auth/me"))
            return json({ id: "owner", username: "owner", role: "owner" })
          if (input.endsWith("/api/pos/sell-variants")) {
            return sellVariantList([
              {
                id: "phone-variant",
                sku: "PHONE",
                name: "Phone",
                tracking_mode: "serialized",
                is_active: true,
              },
            ])
          }
          if (input.includes("/api/devices?")) {
            deviceRequests += 1
            // Preview and add each read their own copy of the one held response.
            return deviceLookup.promise.then((response) => response.clone())
          }
          if (input.includes("/api/pricing/resolve")) {
            return json({
              price: "100.00",
              source_type: "base",
              source_label: "Base selling price",
              price_group_id: null,
            })
          }
          if (input.endsWith("/api/settings"))
            return json(shopSettingsFixture())
          return json([])
        })
      )

      renderSellWorkspace()
      const user = userEvent.setup()
      await openEntry(user, "device")
      const identifier = await screen.findByLabelText("IMEI or serial")
      await user.type(identifier, "123456")
      // The read-only device preview looks the typed code up 300 ms after typing.
      // Let it go first so only the add's lookup is counted after it.
      await waitFor(() => expect(deviceRequests).toBe(1), { timeout: 5000 })
      const add = screen.getByRole("button", { name: "Add device" })
      if (repeat === "double click") {
        await user.dblClick(add)
      } else {
        act(() => {
          fireEvent.keyDown(identifier, { key: "Enter" })
          fireEvent.keyDown(identifier, { key: "Enter" })
          fireEvent.click(add)
        })
      }
      await waitFor(() => expect(add).toBeDisabled())
      expect(deviceRequests).toBe(2)
      await act(async () => {
        deviceLookup.resolve(
          json([
            {
              id: "device-1",
              variant_id: "phone-variant",
              status: "available",
              identifiers: [{ kind: "imei", value: "123456" }],
            },
          ])
        )
      })
      await openCart(user, 1)
      expect(
        screen.getByRole("button", { name: "Cart 1 item" })
      ).toBeInTheDocument()
      expect(deviceRequests).toBe(2)
    }
  })
})
