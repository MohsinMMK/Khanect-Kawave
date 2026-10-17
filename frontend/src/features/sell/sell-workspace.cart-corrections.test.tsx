import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"
import {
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

describe("cart line editing corrections", () => {
  function packStubs(
    conversionBodies: { pack_version_id: string; quantity: string }[]
  ) {
    return vi.fn(async (input: string, init?: RequestInit) => {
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
        const stock = Number(body.quantity) * 12
        if (!Number.isInteger(stock)) {
          return json(
            { error: { message: "Quantity cannot convert exactly" } },
            400
          )
        }
        return json({
          pack_version_id: "box-12",
          transaction_quantity: Number(body.quantity).toFixed(4),
          stock_quantity: stock.toFixed(4),
          stock_precision_class: "whole",
        })
      }
      if (input.endsWith("/api/settings"))
        return json({ tax_status: "not_configured" })
      return json([])
    })
  }

  async function addPackLine(user: ReturnType<typeof userEvent.setup>) {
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
  }

  it("accepts a fractional pack quantity converting to whole stock", async () => {
    const conversionBodies: { pack_version_id: string; quantity: string }[] = []
    vi.stubGlobal("fetch", packStubs(conversionBodies))
    renderSellWorkspace()
    const user = userEvent.setup()
    await addPackLine(user)
    expect(screen.getByText("1.0000 box → 12.0000 ea")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Edit Cable/ }))
    const quantity = screen.getByLabelText(/Quantity for Cable/)
    await user.clear(quantity)
    await user.type(quantity, "0.5")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() =>
      expect(conversionBodies).toContainEqual({
        pack_version_id: "box-12",
        quantity: "0.5",
      })
    )
    expect(
      await screen.findByText("0.5000 box → 6.0000 ea")
    ).toBeInTheDocument()
  })

  it("rejects a pack quantity converting to fractional stock", async () => {
    const conversionBodies: { pack_version_id: string; quantity: string }[] = []
    vi.stubGlobal("fetch", packStubs(conversionBodies))
    renderSellWorkspace()
    const user = userEvent.setup()
    await addPackLine(user)
    await user.click(screen.getByRole("button", { name: /Edit Cable/ }))
    const quantity = screen.getByLabelText(/Quantity for Cable/)
    await user.clear(quantity)
    await user.type(quantity, "0.33")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText("Quantity cannot convert exactly")
    ).toBeInTheDocument()
    expect(screen.getByText("1.0000 box → 12.0000 ea")).toBeInTheDocument()
  })

  it("requires confirmation for an owner saved-price override", async () => {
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
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Case .*CASE$/ })
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const price = screen.getByLabelText("Unit price for Case")
    await user.clear(price)
    await user.type(price, "25")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 25.00" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Confirm QAR 25.00" }))
    await waitFor(() =>
      expect(screen.queryByText("Price needs confirmation")).toBeNull()
    )
  })

  it("requires confirmation for a pack price change", async () => {
    const conversionBodies: { pack_version_id: string; quantity: string }[] = []
    vi.stubGlobal("fetch", packStubs(conversionBodies))
    renderSellWorkspace()
    const user = userEvent.setup()
    await addPackLine(user)
    await user.click(screen.getByRole("button", { name: /Edit Cable/ }))
    const price = screen.getByLabelText(/Unit price for Cable/)
    await user.clear(price)
    await user.type(price, "120")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 120.00" })
    ).toBeInTheDocument()
  })

  it("preserves unresolved confirmation on quantity-only saves", async () => {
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
            price: null,
            source_type: "manual",
            source_label: "Manual price",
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
    await user.type(screen.getByLabelText("Unit price (QAR)"), "20")
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const price = screen.getByLabelText("Unit price for Case")
    await user.clear(price)
    await user.type(price, "21")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 21.00" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "2")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit Case" })
      ).toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: "Confirm QAR 21.00" })
    ).toBeInTheDocument()
  })

  it("requires confirmation for a device price edit", async () => {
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
          return json([
            {
              id: "device-1",
              variant_id: "phone-variant",
              status: "available",
              identifiers: [{ kind: "imei", value: "123456" }],
            },
          ])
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
    await user.click(screen.getByRole("button", { name: "Add device" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Phone" }))
    const price = screen.getByLabelText("Unit price for Phone")
    await user.clear(price)
    await user.type(price, "110")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 110.00" })
    ).toBeInTheDocument()
  })

  it("locks checkout navigation and customer reach while an edit save is pending", async () => {
    const editPricing = deferred<Response>()
    let pricingCalls = 0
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
          pricingCalls += 1
          if (pricingCalls <= 2) {
            return json({
              price: "20.00",
              source_type: "base",
              source_label: "Base selling price",
              price_group_id: null,
            })
          }
          return editPricing.promise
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
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "2")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Saving…" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Complete sale" })
    ).not.toBeInTheDocument()
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(
      "/api/sales",
      expect.objectContaining({ method: "POST" })
    )
    await user.keyboard("{Escape}")
    expect(
      await screen.findByRole("button", { name: "Saving…" })
    ).toBeInTheDocument()
    await act(async () => {
      editPricing.resolve(
        json({
          price: "20.00",
          source_type: "base",
          source_label: "Base selling price",
          price_group_id: null,
        })
      )
    })
    await waitFor(() =>
      expect(screen.getAllByText("QAR 40.00").length).toBeGreaterThan(0)
    )
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeEnabled()
  })

  it("keeps an edited override unconfirmed across customer repricing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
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
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "trade",
              display_name: "Trade customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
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
    await user.click(await screen.findByRole("tab", { name: "Accessory" }))
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /^Case .*CASE$/ })
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
    )
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const price = screen.getByLabelText("Unit price for Case")
    await user.clear(price)
    await user.type(price, "25")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 25.00" })
    ).toBeInTheDocument()
    await continueToPayment(user)
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(
      await screen.findByRole("option", { name: "Trade customer" })
    )
    await waitFor(() =>
      expect(screen.queryByText("Refreshing customer pricing…")).toBeNull()
    )
    await waitFor(() =>
      expect(screen.getAllByText("QAR 25.00").length).toBeGreaterThan(0)
    )
    expect(
      screen.getByText(/prices you changed or entered/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Confirm Case at QAR 25.00",
      })
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "25")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await user.click(
      screen.getByRole("button", {
        name: "Confirm Case at QAR 25.00",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
  })

  it("restores edit focus after a concurrent Add finishes", async () => {
    const deviceLookup = deferred<Response>()
    const editPricing = deferred<Response>()
    let accessoryPricingCalls = 0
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
            {
              id: "phone-variant",
              sku: "PHONE",
              name: "Phone",
              tracking_mode: "serialized",
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/catalog/unit-profiles")) return json([])
        if (input.includes("/api/devices?")) return deviceLookup.promise
        if (input.includes("/api/pricing/resolve")) {
          if (input.includes("item_id=phone-variant")) {
            return json({
              price: "100.00",
              source_type: "base",
              source_label: "Base selling price",
              price_group_id: null,
            })
          }
          accessoryPricingCalls += 1
          if (accessoryPricingCalls <= 2) {
            return json({
              price: "20.00",
              source_type: "base",
              source_label: "Base selling price",
              price_group_id: null,
            })
          }
          return editPricing.promise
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
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    await user.clear(quantity)
    await user.type(quantity, "2")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Saving…" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Device" }))
    await user.type(screen.getByLabelText("IMEI or serial"), "123456")
    await user.click(screen.getByRole("button", { name: "Add device" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add device" })).toBeDisabled()
    )
    await act(async () => {
      editPricing.resolve(
        json({
          price: "20.00",
          source_type: "base",
          source_label: "Base selling price",
          price_group_id: null,
        })
      )
    })
    await waitFor(() =>
      expect(screen.getAllByText("QAR 40.00").length).toBeGreaterThan(0)
    )
    expect(screen.getByRole("button", { name: "Edit Case" })).toBeDisabled()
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
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit Case" })).toBeEnabled()
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit Case" })).toHaveFocus()
    )
  })

  it("keeps confirmation across matching-price customer hops", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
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
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "customer-a",
              display_name: "Customer A",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
            {
              id: "customer-b",
              display_name: "Customer B",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            },
          ])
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
          const saved =
            input.includes("party_id=customer-a") ||
            input.includes("party_id=customer-b")
              ? "25.00"
              : "20.00"
          return json({
            price: saved,
            source_type: "price_group",
            source_label: "Retail",
            price_group_id: "retail",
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
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const price = screen.getByLabelText("Unit price for Case")
    await user.clear(price)
    await user.type(price, "25")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 25.00" })
    ).toBeInTheDocument()
    await continueToPayment(user)
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    const customer = screen.getByRole("combobox", { name: "Customer" })
    await user.click(customer)
    await user.click(await screen.findByRole("option", { name: "Customer A" }))
    await waitFor(() =>
      expect(screen.queryByText("Refreshing customer pricing…")).toBeNull()
    )
    await waitFor(() =>
      expect(screen.getAllByText("QAR 25.00").length).toBeGreaterThan(0)
    )
    expect(
      screen.getByRole("button", {
        name: "Confirm Case at QAR 25.00",
      })
    ).toBeInTheDocument()
    await user.click(customer)
    await user.click(await screen.findByRole("option", { name: "Customer B" }))
    await waitFor(() =>
      expect(screen.queryByText("Refreshing customer pricing…")).toBeNull()
    )
    await waitFor(() =>
      expect(screen.getAllByText("QAR 25.00").length).toBeGreaterThan(0)
    )
    expect(
      screen.getByRole("button", {
        name: "Confirm Case at QAR 25.00",
      })
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "25")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await user.click(
      screen.getByRole("button", {
        name: "Confirm Case at QAR 25.00",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
  })

  it.each(["enter", "tab"] as const)(
    "adds a leading-zero device through configured %s suffix without posting",
    async (suffix) => {
      window.localStorage.setItem(
        KEYBOARD_WEDGE_STORAGE_KEY,
        JSON.stringify({ suffix })
      )
      const fetch = vi.fn(async (input: string) => {
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-09-15"))
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        if (input.includes("/api/devices?imei=001234"))
          return json([
            {
              id: "device",
              variant_id: "variant",
              status: "available",
              identifiers: [{ kind: "imei", value: "001234" }],
            },
          ])
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "50.00",
            source_type: "saved",
            source_label: "Saved price",
          })
        return json([])
      })
      vi.stubGlobal("fetch", fetch)
      renderSellWorkspace()
      const user = userEvent.setup()
      const identifier = await screen.findByLabelText("IMEI or serial")
      await user.type(identifier, "001234")
      fireEvent.keyDown(identifier, {
        key: suffix === "enter" ? "Enter" : "Tab",
        shiftKey: true,
      })
      fireEvent.keyDown(identifier, {
        key: suffix === "enter" ? "Enter" : "Tab",
        isComposing: true,
      })
      fireEvent.keyDown(identifier, {
        key: suffix === "enter" ? "Enter" : "Tab",
        repeat: true,
      })
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
      await user.keyboard(suffix === "enter" ? "{Enter}" : "{Tab}")
      await screen.findByRole("button", { name: "Open cart, 1 item" })
      await openCart(user, 1)
      expect(screen.getByText("IMEI / serial: 001234")).toBeInTheDocument()
      expect(fetch).toHaveBeenCalledWith(
        "/api/devices?imei=001234",
        expect.any(Object)
      )
      expect(fetch).not.toHaveBeenCalledWith(
        "/api/sales",
        expect.objectContaining({ method: "POST" })
      )
    }
  )
})
