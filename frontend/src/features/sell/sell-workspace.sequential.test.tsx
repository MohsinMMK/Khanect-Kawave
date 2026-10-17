import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { previewPromotions } from "@/lib/api"
import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"
import {
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  openCart,
  openMoreDetails,
  registerSellWorkspaceTestHooks,
  removePaymentIfApplied,
  renderSellWorkspace,
} from "./sell-workspace.test-support"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

describe("sequential sale", () => {
  it("keeps an empty mobile accessory form compact and opens barcode lookup in a drawer", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    const accessory = screen.getByRole("combobox", { name: "Accessory" })
    await waitFor(() =>
      expect(accessory).toHaveTextContent("No accessories available")
    )
    expect(accessory).toBeDisabled()
    expect(screen.queryByRole("combobox", { name: "Unit" })).toBeNull()

    const scan = screen.getByRole("button", {
      name: "Scan accessory barcode",
    })
    await user.click(scan)
    expect(
      await screen.findByRole("dialog", { name: "Scan accessory barcode" })
    ).toHaveAttribute("data-slot", "drawer-popup")
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Scan accessory barcode" })
      ).toBeNull()
    )
    expect(scan).toHaveFocus()
  })

  it("routes a non-empty Tab-terminated keyboard-wedge barcode, then releases focus", async () => {
    const fetch = vi.fn(async (input: string) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/auth/me"))
        return json({ id: "owner", username: "owner", role: "owner" })
      if (input.endsWith("/api/variants"))
        return json([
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
      if (input.endsWith("/api/settings"))
        return json({ tax_status: "not_configured" })
      return json([])
    })
    vi.stubGlobal("fetch", fetch)
    window.localStorage.setItem(
      KEYBOARD_WEDGE_STORAGE_KEY,
      JSON.stringify({ suffix: "tab" })
    )
    renderSellWorkspace()
    const user = userEvent.setup()

    await screen.findByRole("tab", { name: "Device" })
    expect(screen.queryByRole("button", { name: "Find barcode" })).toBeNull()
    await user.click(screen.getByRole("tab", { name: "Accessory" }))
    await user.click(
      screen.getByRole("button", { name: "Scan accessory barcode" })
    )
    const scannerInput = screen.getByRole("textbox", { name: "Barcode" })
    await user.type(scannerInput, "001234{Tab}")

    expect(
      await screen.findByRole("combobox", { name: "Accessory" })
    ).toHaveTextContent(/^Clear case.* · CASE-001$/)
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Barcode" })).toBeNull()
    )
    expect(
      screen.getByRole("button", { name: "Scan accessory barcode" })
    ).toHaveFocus()
    expect(fetch).not.toHaveBeenCalledWith(
      "/api/sales",
      expect.objectContaining({ method: "POST" })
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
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
      await screen.findByRole("button", { name: "Open cart, 0 items" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open cart, 0 items" }))
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    const policyHelp = screen.getByRole("button", { name: "Sale policies" })
    expect(screen.queryByText("Tax information")).not.toBeInTheDocument()
    await user.click(policyHelp)
    expect(await screen.findByText("Tax information")).toBeInTheDocument()
    expect(screen.getByText(/No tax is currently applied/)).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(screen.queryByText("Tax information")).not.toBeInTheDocument()
    expect(policyHelp).toHaveFocus()
    expect(screen.getByLabelText("IMEI or serial")).toBeInTheDocument()
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await user.type(screen.getByLabelText("Fee (QAR)"), "50")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    expect(
      screen.queryByRole("tab", { name: "Service" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Amount due")).toBeInTheDocument()
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    await choosePaymentMethod(user, "Card terminal")
    await removePaymentIfApplied(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "50")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await removePaymentIfApplied(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await choosePaymentMethod(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "40")
    await user.type(screen.getByLabelText("Terminal reference"), "TERMINAL-1")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeEnabled()
    await user.keyboard("{Escape}")
    expect(screen.queryByText("Amount due")).not.toBeInTheDocument()
    await openCart(user, 1)
    expect(
      screen.getByRole("heading", { name: "Your cart" })
    ).toBeInTheDocument()
    await continueToPayment(user)
    expect(screen.getByLabelText("Terminal reference")).toHaveValue(
      "TERMINAL-1"
    )
    await user.clear(screen.getByLabelText("Manual discount"))
    await user.type(screen.getByLabelText("Manual discount"), "5.00")
    await user.type(
      screen.getByLabelText("Promotion replacement reason"),
      "staff replacement"
    )
    await removePaymentIfApplied(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "45")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Terminal reference")).toHaveValue(
      "TERMINAL-1"
    )
    await removePaymentIfApplied(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "30")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await removePaymentIfApplied(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "45")
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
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
    await user.click(
      screen.getByRole("button", { name: "Review renewed promotion" })
    )
    expect(
      screen.queryByRole("button", { name: "Complete sale" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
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
    await user.click(await screen.findByRole("link", { name: "View receipt" }))
    expect(await screen.findByText("Posted sale")).toBeInTheDocument()
    expect(posts[1].idempotency_key).toBe(posts[0].idempotency_key)
    expect(posts[1].settlements[0].amount).toBe("45.00")
    expect(posts[1].discount_amount).toBe("5.00")
    expect(posts[1].manual_discount_reason).toBe("staff replacement")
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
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
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await user.type(screen.getByLabelText("Fee (QAR)"), "50")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    expect(await screen.findByText("QAR 0.00")).toBeInTheDocument()
    expect(
      screen.getByText("Discount covers the full sale. No payment is needed.")
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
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

  it("prefills a saved service price and hides the cart again after removing its last item", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "75.00",
            source_type: "price_group",
            source_label: "Retail",
            price_group_id: "retail",
          })
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))

    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("75.00")
    )
    expect(screen.getByText("Retail: QAR 75.00")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Your cart" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Empty cart")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add service" }))
    expect(
      await screen.findByRole("heading", { name: "Your cart" })
    ).toBeInTheDocument()
    expect(screen.getByRole("list", { name: "Cart items" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Remove Setup" }))
    expect(
      screen.queryByRole("heading", { name: "Your cart" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("list", { name: "Cart items" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
  })

  it("requires explicit confirmation when a customer switch falls back to manual pricing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "manual-customer",
              display_name: "Manual customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("90.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(
      await screen.findByRole("option", { name: "Manual customer" })
    )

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

  it("keeps the prior customer and price when repricing fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "failed-customer",
              display_name: "Unavailable pricing",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
        if (input.includes("party_id=failed-customer"))
          return json({ error: { message: "Pricing refresh failed" } }, 500)
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "90.00",
            source_type: "price_group",
            source_label: "Retail",
            price_group_id: "retail",
          })
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    const customer = screen.getByRole("combobox", { name: "Customer" })
    await user.click(customer)
    await user.click(
      await screen.findByRole("option", { name: "Unavailable pricing" })
    )

    await waitFor(() => expect(customer).toHaveValue(""))
    expect((await screen.findAllByText("QAR 90.00")).length).toBeGreaterThan(0)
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
        if (input.endsWith("/api/parties"))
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    const customer = screen.getByRole("combobox", { name: "Customer" })
    await user.click(customer)
    await user.click(
      await screen.findByRole("option", { name: "Slow customer" })
    )

    await waitFor(() => expect(customer).toBeDisabled())
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByText("Refreshing customer pricing…")).toBeInTheDocument()
    finishRepricing?.(
      json({
        price: "80.00",
        source_type: "price_group",
        source_label: "Trade",
        price_group_id: "trade",
      })
    )
    await waitFor(() => expect(customer).toBeEnabled())
    await waitFor(() =>
      expect(screen.getAllByText("QAR 80.00").length).toBeGreaterThan(0)
    )
  })

  it("keeps accessory pricing bound to the current selection and protects edits", async () => {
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
        if (input.endsWith("/api/variants")) {
          return json([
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
          ])
        }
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
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    const selector = screen.getByRole("combobox", { name: "Accessory" })
    const unitPrice = screen.getByLabelText("Unit price (QAR)")

    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: /^Cable A .*· A$/ })
    )
    await waitFor(() =>
      expect(pendingByItem.get("accessory-a")).toHaveLength(1)
    )
    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: /^Cable B .*· B$/ })
    )
    await waitFor(() =>
      expect(pendingByItem.get("accessory-b")).toHaveLength(1)
    )
    await act(async () => {
      pendingByItem.get("accessory-b")![0].resolve(
        json({
          price: "20.00",
          source_type: "price_group",
          source_label: "B group",
          price_group_id: "b",
        })
      )
    })
    await waitFor(() => expect(unitPrice).toHaveValue("20.00"))
    await act(async () => {
      pendingByItem.get("accessory-a")![0].resolve(
        json({
          price: "10.00",
          source_type: "price_group",
          source_label: "A group",
          price_group_id: "a",
        })
      )
    })
    expect(unitPrice).toHaveValue("20.00")

    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: /^Cable A .*· A$/ })
    )
    await waitFor(() =>
      expect(pendingByItem.get("accessory-a")).toHaveLength(2)
    )
    await user.type(unitPrice, "77")
    await act(async () => {
      pendingByItem.get("accessory-a")![1].resolve(
        json({
          price: "10.00",
          source_type: "price_group",
          source_label: "A group",
          price_group_id: "a",
        })
      )
    })
    await waitFor(() => expect(unitPrice).toHaveValue("77"))
    expect(screen.getByText("A group: QAR 10.00")).toBeInTheDocument()

    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: /^Cable B .*· B$/ })
    )
    await waitFor(() =>
      expect(pendingByItem.get("accessory-b")).toHaveLength(2)
    )
    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: "Clear accessory" })
    )
    await act(async () => {
      pendingByItem.get("accessory-b")![1].resolve(
        json({
          price: "20.00",
          source_type: "price_group",
          source_label: "B group",
          price_group_id: "b",
        })
      )
    })
    expect(unitPrice).toHaveValue("")
    expect(unitPrice).toBeDisabled()
    expect(selector).toHaveTextContent("Select accessory")

    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: /^Cable A .*· A$/ })
    )
    await waitFor(() =>
      expect(pendingByItem.get("accessory-a")).toHaveLength(3)
    )
    await act(async () => {
      pendingByItem
        .get("accessory-a")![2]
        .resolve(
          json({ error: { message: "Accessory pricing unavailable" } }, 500)
        )
    })
    expect(
      await screen.findByText(
        "Service unavailable. Check connection and retry."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add accessory" })).toBeDisabled()
  })

  it("keeps service pricing bound to the current selection and protects edits", async () => {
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
        if (input.endsWith("/api/services")) {
          return json([
            { id: "service-a", name: "Setup A", is_active: true },
            { id: "service-b", name: "Setup B", is_active: true },
          ])
        }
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
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    const selector = screen.getByRole("combobox", { name: "Service" })
    const fee = screen.getByLabelText("Fee (QAR)")

    await user.click(selector)
    await user.click(await screen.findByRole("option", { name: "Setup A" }))
    await waitFor(() => expect(pendingByItem.get("service-a")).toHaveLength(1))
    await user.click(selector)
    await user.click(await screen.findByRole("option", { name: "Setup B" }))
    await waitFor(() => expect(pendingByItem.get("service-b")).toHaveLength(1))
    await act(async () => {
      pendingByItem.get("service-b")![0].resolve(
        json({
          price: "40.00",
          source_type: "price_group",
          source_label: "B service",
          price_group_id: "b",
        })
      )
    })
    await waitFor(() => expect(fee).toHaveValue("40.00"))
    await act(async () => {
      pendingByItem.get("service-a")![0].resolve(
        json({
          price: "30.00",
          source_type: "price_group",
          source_label: "A service",
          price_group_id: "a",
        })
      )
    })
    expect(fee).toHaveValue("40.00")

    await user.click(selector)
    await user.click(await screen.findByRole("option", { name: "Setup A" }))
    await waitFor(() => expect(pendingByItem.get("service-a")).toHaveLength(2))
    await user.type(fee, "88")
    await act(async () => {
      pendingByItem.get("service-a")![1].resolve(
        json({
          price: "30.00",
          source_type: "price_group",
          source_label: "A service",
          price_group_id: "a",
        })
      )
    })
    await waitFor(() => expect(fee).toHaveValue("88"))
    expect(screen.getByText("A service: QAR 30.00")).toBeInTheDocument()

    await user.click(selector)
    await user.click(await screen.findByRole("option", { name: "Setup B" }))
    await waitFor(() => expect(pendingByItem.get("service-b")).toHaveLength(2))
    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: "Clear service" })
    )
    await act(async () => {
      pendingByItem.get("service-b")![1].resolve(
        json({
          price: "40.00",
          source_type: "price_group",
          source_label: "B service",
          price_group_id: "b",
        })
      )
    })
    expect(fee).toHaveValue("")
    expect(fee).toBeDisabled()
    expect(selector).toHaveTextContent("Select service")

    await user.click(selector)
    await user.click(await screen.findByRole("option", { name: "Setup A" }))
    await waitFor(() => expect(pendingByItem.get("service-a")).toHaveLength(3))
    await act(async () => {
      pendingByItem
        .get("service-a")![2]
        .resolve(
          json({ error: { message: "Service pricing unavailable" } }, 500)
        )
    })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable. Check connection and retry."
    )
    expect(screen.getByRole("button", { name: "Add service" })).toBeDisabled()
  })

  it("recovers after an invalid accessory quantity without reselecting or retrying price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              is_active: true,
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Case .*CASE$/ })
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    expect(screen.queryByRole("combobox", { name: "Unit" })).toBeNull()
    const quantity = screen.getByLabelText("Quantity")
    const add = screen.getByRole("button", { name: "Add accessory" })

    await user.clear(quantity)
    await user.type(quantity, "0")
    await user.click(add)
    expect(
      screen.getByText("Enter a positive quantity with up to 4 decimals")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reload saved price" })
    ).not.toBeInTheDocument()

    await user.clear(quantity)
    await user.type(quantity, "1")
    expect(add).toBeEnabled()
    await user.click(add)
    await openCart(user, 1)
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
  })

  it("recovers after an invalid accessory price without retrying saved price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              is_active: true,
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Case .*CASE$/ })
    )
    const unitPrice = screen.getByLabelText("Unit price (QAR)")
    await waitFor(() => expect(unitPrice).toHaveValue("20.00"))
    const add = screen.getByRole("button", { name: "Add accessory" })

    await user.clear(unitPrice)
    await user.type(unitPrice, "invalid")
    await user.click(add)
    expect(
      screen.getByText("Enter a QAR price with no more than 2 decimal places")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reload saved price" })
    ).not.toBeInTheDocument()

    await user.clear(unitPrice)
    await user.type(unitPrice, "25")
    expect(add).toBeEnabled()
    await user.click(add)
    await openCart(user, 1)
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
  })

  it("recovers after an invalid service fee without retrying saved price", async () => {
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
          return json({
            price: "50.00",
            source_type: "base",
            source_label: "Base selling price",
            price_group_id: null,
          })
        }
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    const fee = screen.getByLabelText("Fee (QAR)")
    await waitFor(() => expect(fee).toHaveValue("50.00"))
    const add = screen.getByRole("button", { name: "Add service" })

    await user.clear(fee)
    await user.type(fee, "invalid")
    await user.click(add)
    expect(
      screen.getByText("Enter a QAR fee with no more than 2 decimal places")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reload saved price" })
    ).not.toBeInTheDocument()

    await user.clear(fee)
    await user.type(fee, "55")
    expect(add).toBeEnabled()
    await user.click(add)
    await openCart(user, 1)
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
  })

  it("keeps a failed accessory price lookup blocking after quantity edits", async () => {
    const finalPrice = deferred<Response>()
    let resolveCalls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              is_active: true,
            },
          ])
        }
        if (input.includes("/api/pricing/resolve")) {
          resolveCalls += 1
          return resolveCalls === 1
            ? json({
                price: "20.00",
                source_type: "base",
                source_label: "Base selling price",
                price_group_id: null,
              })
            : finalPrice.promise
        }
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Case .*CASE$/ })
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    const add = screen.getByRole("button", { name: "Add accessory" })
    await user.click(add)
    await act(async () => {
      finalPrice.resolve(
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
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
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    expect(resolveCalls).toBe(2)
  })

  it("validates exact packed accessory quantity before adding transaction-unit price", async () => {
    const conversionBodies: { pack_version_id: string; quantity: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/variants")) {
          return json([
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
        if (input.endsWith("/api/catalog/conversions/validate")) {
          conversionBodies.push(
            JSON.parse(typeof init?.body === "string" ? init.body : "{}")
          )
          if (conversionBodies.length === 1) {
            return json(
              { error: { message: "Quantity cannot convert exactly" } },
              400
            )
          }
          return json({
            pack_version_id: "box-12",
            transaction_quantity: "2.0000",
            stock_quantity: "24.0000",
            stock_precision_class: "whole",
          })
        }
        if (input.includes("/api/pricing/resolve")) {
          return json({
            price: "20.00",
            source_type: "base",
            source_label: "Base selling price",
            price_group_id: null,
          })
        }
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Cable .*CAB-1$/ })
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    await user.click(await screen.findByRole("combobox", { name: "Unit" }))
    await user.click(await screen.findByRole("option", { name: /Box \(box\)/ }))
    expect(screen.getByLabelText("Unit price (QAR) per box")).toHaveValue("")
    expect(
      screen.getByText("Enter price for selected transaction unit.")
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Unit price (QAR) per box"), "100")
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    expect(
      await screen.findByText("Quantity cannot convert exactly")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open cart, 0 items" })
    ).toBeInTheDocument()

    const quantity = screen.getByLabelText("Quantity (box)")
    await user.clear(quantity)
    await user.type(quantity, "2")
    expect(
      screen.queryByText("Quantity cannot convert exactly")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add accessory" }))

    await waitFor(() =>
      expect(conversionBodies).toEqual([
        { pack_version_id: "box-12", quantity: "1" },
        { pack_version_id: "box-12", quantity: "2" },
      ])
    )
    await openCart(user, 1)
    expect(screen.getByText("2 box")).toBeInTheDocument()
    expect(
      await screen.findByText("2.0000 box → 24.0000 ea")
    ).toBeInTheDocument()
  })

  it("blocks cashier pack price entry without a pack-specific saved price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "cashier", username: "cashier", role: "cashier" })
        if (input.endsWith("/api/variants")) {
          return json([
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
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Cable .*CAB-1$/ })
    )
    await user.click(await screen.findByRole("combobox", { name: "Unit" }))
    await user.click(await screen.findByRole("option", { name: /Box \(box\)/ }))
    expect(
      await screen.findByText("You do not have permission to set a pack price")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Unit price (QAR) per box")).toHaveValue("")
    expect(screen.getByRole("button", { name: "Add accessory" })).toBeDisabled()
  })

  it("adds a scanned device only once while lookup is pending", async () => {
    const deviceLookup = deferred<Response>()
    let deviceRequests = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/variants")) {
          return json([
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
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("IMEI or serial"), "123456")
    // The read-only device preview looks the typed code up 300 ms after typing.
    // Let it go first so only the add's lookup is counted after it.
    await waitFor(() => expect(deviceRequests).toBe(1), { timeout: 5000 })
    const add = screen.getByRole("button", { name: "Add device" })
    await user.dblClick(add)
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
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    expect(deviceRequests).toBe(2)
  })

  it("adds a scanned device only once with repeated Enter while lookup is pending", async () => {
    const deviceLookup = deferred<Response>()
    let deviceRequests = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/variants")) {
          return json([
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
          return json({ tax_status: "not_configured" })
        return json([])
      })
    )

    renderSellWorkspace()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("IMEI or serial"), "123456")
    // The read-only device preview looks the typed code up 300 ms after typing.
    // Let it go first so only the add's lookup is counted after it.
    await waitFor(() => expect(deviceRequests).toBe(1), { timeout: 5000 })
    const add = screen.getByRole("button", { name: "Add device" })
    const identifier = screen.getByLabelText("IMEI or serial")
    act(() => {
      fireEvent.keyDown(identifier, { key: "Enter" })
      fireEvent.keyDown(identifier, { key: "Enter" })
      fireEvent.click(add)
    })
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
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    expect(deviceRequests).toBe(2)
  })
})
