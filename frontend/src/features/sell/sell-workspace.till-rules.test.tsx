import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { previewPromotions } from "@/lib/api"
import { ARCHIVED_PRODUCT_ITEM_MESSAGE } from "./sale-item-lookup"
import { MANUAL_DISCOUNT_REPLACEMENT_DENIED_MESSAGE } from "./sale-payments"
import {
  continueToPayment,
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  findArrivalScanner,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

const defaultPreview = vi.mocked(previewPromotions).getMockImplementation()
afterEach(() => {
  if (defaultPreview)
    vi.mocked(previewPromotions).mockImplementation(defaultPreview)
})

const IMEI = "356000000000001"

/** One phone in stock; its product and saved price vary per test. */
function phoneFixture({
  role = "cashier",
  savedPrice = "42.35",
  productActive = true,
}: {
  role?: "cashier" | "owner"
  savedPrice?: string | null
  productActive?: boolean
} = {}) {
  const commands: Record<string, unknown>[] = []
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input.endsWith("/api/auth/me"))
      return json({ id: role, username: role, role })
    if (input.endsWith("/api/transaction-date"))
      return json(foundationDateReadiness("2026-09-15"))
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
    if (input.includes("/api/devices?"))
      return json([
        {
          id: "device",
          variant_id: "phone",
          status: "available",
          condition_at_acquisition: "new",
          notes: "",
          identifiers: [
            {
              id: "imei",
              identifier_type: "imei",
              value: IMEI,
              manufacturer_scope: null,
            },
          ],
          warranties: [],
        },
      ])
    if (input.endsWith("/api/pos/sell-variants"))
      // An archived product's items leave the till's sell list.
      return sellVariantList(
        productActive
          ? [
              {
                id: "phone",
                product_id: "product",
                product_name: "Phone",
                sku: "PHONE",
                name: "Phone",
                tracking_mode: "serialized",
                is_active: true,
              },
            ]
          : []
      )
    if (input.includes("/api/pricing/resolve"))
      return json({
        price: savedPrice,
        source_type: savedPrice ? "base_price" : "manual",
        source_label: savedPrice ? "Base price" : "Manual price",
        price_group_id: null,
      })
    if (input.endsWith("/api/sales") && init?.method === "POST") {
      commands.push(
        JSON.parse(typeof init.body === "string" ? init.body : "{}")
      )
      return json({ id: "sale", doc_number: "SI-42", party_id: null }, 201)
    }
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  renderSellWorkspace(role)
  return { commands, fetchMock }
}

async function typeImei(user: ReturnType<typeof userEvent.setup>) {
  const scanner = await findArrivalScanner()
  await user.type(scanner, `${IMEI}{Enter}`)
}

/** Every preview gives the sale a 2.35 promotion. */
function runPromotion() {
  vi.mocked(previewPromotions).mockImplementation(async () => ({
    discount: "2.35",
    net: "40.00",
    token: "promotion-token",
  }))
}

describe("Sell till rules", () => {
  it("says a phone has no saved price instead of Lookup failed", async () => {
    phoneFixture({ savedPrice: null })
    const user = userEvent.setup()
    await typeImei(user)
    expect(await screen.findByText(/^No saved price\./)).toBeInTheDocument()
    expect(screen.queryByText("Lookup failed")).toBeNull()
  })

  it("refuses a phone whose product is archived", async () => {
    const { fetchMock } = phoneFixture({ productActive: false })
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/pos/sell-variants",
        expect.anything()
      )
    )
    const user = userEvent.setup()
    await typeImei(user)
    expect(
      await screen.findByText(ARCHIVED_PRODUCT_ITEM_MESSAGE)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Cart 0 items" })
    ).toBeInTheDocument()
  })

  it("stops a cashier replacing a running promotion with a manual discount", async () => {
    runPromotion()
    phoneFixture({ role: "cashier" })
    const user = userEvent.setup()
    await typeImei(user)
    await continueToPayment(user)
    await user.click(screen.getByRole("button", { name: /^Discount\s*Add/ }))
    // The promotion preview may still be loading when payment opens.
    expect(
      await screen.findByText(
        "A promotion applies, so you can't add a manual discount."
      )
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Manual discount"))
    await user.type(screen.getByLabelText("Manual discount"), "5")
    expect(document.getElementById("sell-discount-error")).toHaveTextContent(
      MANUAL_DISCOUNT_REPLACEMENT_DENIED_MESSAGE
    )
    expect(screen.queryByLabelText("Promotion replacement reason")).toBeNull()
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
  })

  it("does not send a promotion reason once its discount is back to zero", async () => {
    runPromotion()
    const { commands } = phoneFixture({ role: "owner" })
    const user = userEvent.setup()
    await typeImei(user)
    await continueToPayment(user)
    await user.click(screen.getByRole("button", { name: /^Discount\s*Add/ }))
    const discount = screen.getByLabelText("Manual discount")
    await user.clear(discount)
    await user.type(discount, "5")
    await user.type(
      await screen.findByLabelText("Promotion replacement reason"),
      "price match"
    )
    await user.clear(discount)
    await user.type(discount, "0")
    expect(screen.queryByLabelText("Promotion replacement reason")).toBeNull()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await waitFor(() => expect(commands).toHaveLength(1))
    expect(commands[0]).not.toHaveProperty("manual_discount_reason")
    expect(commands[0]).toEqual(
      expect.objectContaining({ promotion_preview_token: "promotion-token" })
    )
  })
})
