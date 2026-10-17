import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { previewPromotions } from "@/lib/api"
import { roleCapabilities } from "@/test/permission-fixtures"
import {
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  openCart,
  openMoreDetails,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
} from "./sell-workspace.test-support"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

describe("cart line editing", () => {
  async function addPricedAccessory(
    user: ReturnType<typeof userEvent.setup>,
    optionName: string | RegExp
  ) {
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(await screen.findByRole("option", { name: optionName }))
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
  }

  function stubRepeatCatalog(pricingGate?: () => Promise<void> | undefined) {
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
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
        if (input.includes("/api/pricing/resolve")) {
          await pricingGate?.()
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
  }

  async function chooseAccessory(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Case .*CASE$/ })
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
  }

  it("adds a repeated accessory to its cart line instead of a second line", async () => {
    stubRepeatCatalog()
    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseAccessory(user)
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    expect(
      await screen.findByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    await chooseAccessory(user)
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await waitFor(() =>
      expect(vi.mocked(previewPromotions)).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lines: [
            { item_kind: "variant", item_id: "accessory", gross: "40.00" },
          ],
        })
      )
    )
    // Still one cart line, now with quantity 2.
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    expect(screen.getByLabelText("Quantity for Case")).toHaveValue("2")
  })

  it("joins a repeated accessory to the quantity saved in the cart meanwhile", async () => {
    let gate: Promise<void> | undefined
    stubRepeatCatalog(() => gate)
    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseAccessory(user)
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await chooseAccessory(user)
    await openCart(user, 1)
    // Save a new quantity in the cart while its price check is slow.
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "5")
    const slowPrice = deferred<void>()
    gate = slowPrice.promise
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    // The add cannot start from the old quantity while the save runs.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add accessory" })
      ).toBeDisabled()
    )
    gate = undefined
    slowPrice.resolve()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add accessory" })
      ).toBeEnabled()
    )
    // While the add runs, the cart line cannot be edited or removed.
    const slowAdd = deferred<void>()
    gate = slowAdd.promise
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit Case" })).toBeDisabled()
    )
    expect(screen.getByRole("button", { name: "Remove Case" })).toBeDisabled()
    gate = undefined
    slowAdd.resolve()
    await waitFor(() =>
      expect(vi.mocked(previewPromotions)).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lines: [
            { item_kind: "variant", item_id: "accessory", gross: "120.00" },
          ],
        })
      )
    )
    await user.click(await screen.findByRole("button", { name: "Edit Case" }))
    expect(screen.getByLabelText("Quantity for Case")).toHaveValue("6")
  })

  it("refuses a repeated accessory at a different price with a plain message", async () => {
    stubRepeatCatalog()
    renderSellWorkspace()
    const user = userEvent.setup()
    await chooseAccessory(user)
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await chooseAccessory(user)
    const price = screen.getByLabelText("Unit price (QAR)")
    await user.clear(price)
    await user.type(price, "25.00")
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    expect(
      await screen.findByText(
        "Case is already in the cart. Change its quantity or price in the cart."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
  })

  it("refuses a repeated service with a plain message", async () => {
    stubRepeatCatalog()
    renderSellWorkspace()
    const user = userEvent.setup()
    const chooseService = async () => {
      await user.click(await screen.findByRole("tab", { name: "Service" }))
      await user.click(screen.getByRole("combobox", { name: "Service" }))
      await user.click(await screen.findByRole("option", { name: "Setup" }))
      await waitFor(() =>
        expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("20.00")
      )
    }
    await chooseService()
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await chooseService()
    await user.click(screen.getByRole("button", { name: "Add service" }))
    expect(
      await screen.findByText(
        "Setup is already in the cart. A service can be sold once per sale."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
  })

  it("edits accessory quantity and refreshes the promotion preview", async () => {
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
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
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
    await addPricedAccessory(user, /^Case .*CASE$/)
    await waitFor(() =>
      expect(vi.mocked(previewPromotions)).toHaveBeenCalledWith(
        expect.objectContaining({
          party_id: null,
          lines: [
            { item_kind: "variant", item_id: "accessory", gross: "20.00" },
          ],
        })
      )
    )
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "2")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() =>
      expect(screen.getAllByText("QAR 40.00").length).toBeGreaterThan(0)
    )
    await waitFor(() => {
      const calls = vi.mocked(previewPromotions).mock.calls
      expect(calls[calls.length - 1]?.[0]).toEqual(
        expect.objectContaining({
          party_id: null,
          lines: [
            { item_kind: "variant", item_id: "accessory", gross: "40.00" },
          ],
        })
      )
    })
  })

  it("blocks fractional edits on whole-unit stock", async () => {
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
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) {
          return json([
            {
              variant_id: "accessory",
              tracking_mode: "quantity",
              base_unit_symbol: "ea",
              stock_precision_class: "whole",
              configuration_version: 1,
              status: "configured",
              packs: [],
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
    await addPricedAccessory(user, /^Case .*CASE$/)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "1.5")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText("Whole-unit stock needs an integer quantity")
    ).toBeInTheDocument()
    expect(screen.getAllByText("QAR 20.00").length).toBeGreaterThan(0)
  })

  it("rechecks pack conversion on pack quantity edits and keeps pack identity", async () => {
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
          const body = JSON.parse(
            typeof init?.body === "string" ? init.body : "{}"
          )
          conversionBodies.push(body)
          const whole = Number(body.quantity)
          return json({
            pack_version_id: "box-12",
            transaction_quantity: `${whole}.0000`,
            stock_quantity: `${whole * 12}.0000`,
            stock_precision_class: "whole",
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
    await user.type(screen.getByLabelText("Unit price (QAR) per box"), "100")
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    expect(screen.getByText("1.0000 box → 12.0000 ea")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Edit Cable/ }))
    const quantity = screen.getByLabelText(/Quantity for Cable/)
    await user.clear(quantity)
    await user.type(quantity, "2")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() =>
      expect(conversionBodies).toEqual([
        { pack_version_id: "box-12", quantity: "1" },
        { pack_version_id: "box-12", quantity: "2" },
      ])
    )
    expect(
      await screen.findByText("2.0000 box → 24.0000 ea")
    ).toBeInTheDocument()
  })

  it("blocks cashier price overrides on edit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({
            id: "cashier",
            username: "cashier",
            role: "cashier",
            capabilities: roleCapabilities("cashier"),
          })
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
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
    await addPricedAccessory(user, /^Case .*CASE$/)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const price = screen.getByLabelText("Unit price for Case")
    await user.clear(price)
    await user.type(price, "25")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText(
        "You do not have permission to change a saved price"
      )
    ).toBeInTheDocument()
    expect(screen.getAllByText("QAR 20.00").length).toBeGreaterThan(0)
  })

  it("lets a cashier with the price permission change a saved price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/auth/me"))
          return json({
            id: "cashier",
            username: "cashier",
            role: "cashier",
            capabilities: roleCapabilities("cashier", { price_override: true }),
          })
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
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
    await addPricedAccessory(user, /^Case .*CASE$/)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const price = screen.getByLabelText("Unit price for Case")
    await user.clear(price)
    await user.type(price, "25")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 25.00" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("You do not have permission to change a saved price")
    ).not.toBeInTheDocument()
  })

  it("adopts a moved saved price for review on a quantity-only edit", async () => {
    let priceMoved = false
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
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
        if (input.includes("/api/pricing/resolve")) {
          return json({
            price: priceMoved ? "22.00" : "20.00",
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
    await addPricedAccessory(user, /^Case .*CASE$/)
    priceMoved = true
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "2")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 22.00" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("You do not have permission to change a saved price")
    ).toBeNull()
    expect(screen.getAllByText("QAR 44.00").length).toBeGreaterThan(0)
  })

  it("requires confirmation after editing to a manual price", async () => {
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
            price: null,
            source_type: "manual",
            source_label: "Manual price",
            price_group_id: null,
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
    await user.type(screen.getByLabelText("Fee (QAR)"), "50")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Setup" }))
    const price = screen.getByLabelText("Unit price for Setup")
    await user.clear(price)
    await user.type(price, "60")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 60.00" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Confirm QAR 60.00" }))
    await waitFor(() =>
      expect(screen.queryByText("Price needs confirmation")).toBeNull()
    )
  })

  it("keeps the original line when an edit is cancelled", async () => {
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
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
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
    await addPricedAccessory(user, /^Case .*CASE$/)
    // The preview is debounced; settle the added line's call first.
    await waitFor(() => expect(vi.mocked(previewPromotions)).toHaveBeenCalled())
    const callsBefore = vi.mocked(previewPromotions).mock.calls.length
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "5")
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByLabelText("Quantity for Case")).toBeNull()
    expect(screen.getAllByText("QAR 20.00").length).toBeGreaterThan(0)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    expect(vi.mocked(previewPromotions).mock.calls.length).toBe(callsBefore)
  })

  it("locks cart editing while a stale promotion review is pending", async () => {
    vi.mocked(previewPromotions).mockImplementationOnce(async () => ({
      discount: "10.00",
      net: "40.00",
      token: "automatic-discount-token",
    }))
    const posts: { idempotency_key: string }[] = []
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
          return json(
            {
              error: {
                code: "conflict",
                message: "The discounts changed. Review them and try again.",
              },
            },
            409
          )
        }
        return json([])
      })
    )
    // Wait for sign-in before the sale opens: a session change after mount
    // retires the posting task, so the click would otherwise send nothing.
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await user.type(screen.getByLabelText("Fee (QAR)"), "50")
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await openCart(user, 1)
    await continueToPayment(user)
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    await choosePaymentMethod(user, "Card terminal")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "40")
    await user.type(screen.getByLabelText("Terminal reference"), "TERMINAL-1")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Promotion changed. Check the total."
    )
    await user.click(screen.getByRole("button", { name: "Back" }))
    await openCart(user, 1)
    expect(screen.getByRole("button", { name: "Edit Setup" })).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Review renewed promotion" })
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit Setup" })).toBeEnabled()
    )
  })
})
