import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { previewPromotions } from "@/lib/api"
import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"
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

type User = ReturnType<typeof userEvent.setup>
type Route = (
  input: string,
  init?: RequestInit
) => Response | Promise<Response | undefined> | undefined

const owner = { id: "owner", username: "owner", role: "owner" }

const caseVariant = {
  id: "accessory",
  sku: "CASE",
  name: "Case",
  tracking_mode: "quantity",
  base_unit_symbol: "ea",
  is_active: true,
}

const cableVariant = {
  id: "cable",
  sku: "CAB-1",
  name: "Cable",
  tracking_mode: "quantity",
  base_unit_symbol: "ea",
  is_active: true,
}

const cableProfile = {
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
}

const basePrice = (price = "20.00") =>
  json({
    price,
    source_type: "base",
    source_label: "Base selling price",
    price_group_id: null,
  })

const september = {
  id: "period",
  name: "September",
  starts_on: "2026-09-01",
  ends_on: "2026-09-30",
}

// Answers the sign-in, business date and settings reads every sale makes;
// `route` answers the rest, and anything left over is an empty list.
function stubFetch(route: Route, me: Record<string, unknown> = owner) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const routed = await route(input, init)
    if (routed) return routed
    if (input.endsWith("/api/transaction-date"))
      return json(foundationDateReadiness("2026-09-15"))
    if (input.endsWith("/api/auth/me")) return json(me)
    if (input.endsWith("/api/settings"))
      return json({ tax_status: "not_configured" })
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

// Box-of-12 conversions; a quantity that would leave fractional stock is
// refused the way the server refuses it.
function validateCableConversion(
  init: RequestInit | undefined,
  bodies: { pack_version_id: string; quantity: string }[]
) {
  const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}")
  bodies.push(body)
  const stock = Number(body.quantity) * 12
  if (!Number.isInteger(stock))
    return json({ error: { message: "Quantity cannot convert exactly" } }, 400)
  return json({
    pack_version_id: "box-12",
    transaction_quantity: Number(body.quantity).toFixed(4),
    stock_quantity: stock.toFixed(4),
    stock_precision_class: "whole",
  })
}

async function chooseCase(user: User) {
  await user.click(await screen.findByRole("tab", { name: "Accessory" }))
  await user.click(screen.getByRole("combobox", { name: "Accessory" }))
  await user.click(await screen.findByRole("option", { name: /^Case .*CASE$/ }))
  await waitFor(() =>
    expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("20.00")
  )
}

async function addCase(user: User) {
  await chooseCase(user)
  await user.click(screen.getByRole("button", { name: "Add accessory" }))
}

async function addCableBox(user: User) {
  await user.click(await screen.findByRole("tab", { name: "Accessory" }))
  await user.click(screen.getByRole("combobox", { name: "Accessory" }))
  await user.click(
    await screen.findByRole("option", { name: /^Cable .*CAB-1$/ })
  )
  await user.click(await screen.findByRole("combobox", { name: "Unit" }))
  await user.click(await screen.findByRole("option", { name: /Box \(box\)/ }))
  await user.type(screen.getByLabelText("Unit price (QAR) per box"), "100")
  await user.click(screen.getByRole("button", { name: "Add accessory" }))
}

// Pack lines add their unit to the button and field names, so match the
// start of each name.
async function editLine(
  user: User,
  line: string,
  field: "Quantity" | "Unit price",
  value: string
) {
  await user.click(
    screen.getByRole("button", { name: new RegExp(`^Edit ${line}`) })
  )
  const input = screen.getByLabelText(new RegExp(`^${field} for ${line}`))
  await user.clear(input)
  await user.type(input, value)
  await user.click(screen.getByRole("button", { name: "Save changes" }))
}

function expectLastPreviewGross(gross: string) {
  const calls = vi.mocked(previewPromotions).mock.calls
  expect(calls[calls.length - 1]?.[0]).toEqual(
    expect.objectContaining({
      party_id: null,
      lines: [{ item_kind: "variant", item_id: "accessory", gross }],
    })
  )
}

describe("sale cart", () => {
  it("adds a repeated accessory to its line, refreshes the preview on edits and joins the quantity saved meanwhile", async () => {
    let gate: Promise<void> | undefined
    stubFetch(async (input) => {
      if (input.endsWith("/api/variants")) return json([caseVariant])
      if (input.includes("/api/pricing/resolve")) {
        await gate
        return basePrice()
      }
      return undefined
    })
    renderSellWorkspace()
    const user = userEvent.setup()
    await addCase(user)
    expect(
      await screen.findByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    await waitFor(() => expectLastPreviewGross("20.00"))
    await addCase(user)
    await waitFor(() => expectLastPreviewGross("40.00"))
    // Still one cart line, now with quantity 2.
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()

    await chooseCase(user)
    await openCart(user, 1)
    await user.click(screen.getByRole("button", { name: "Edit Case" }))
    const quantity = screen.getByLabelText("Quantity for Case")
    expect(quantity).toHaveValue("2")
    // Save a new quantity in the cart while its price check is slow.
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
    await waitFor(() =>
      expect(screen.getAllByText("QAR 100.00").length).toBeGreaterThan(0)
    )
    await waitFor(() => expectLastPreviewGross("100.00"))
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
    await waitFor(() => expectLastPreviewGross("120.00"))
    await user.click(await screen.findByRole("button", { name: "Edit Case" }))
    expect(screen.getByLabelText("Quantity for Case")).toHaveValue("6")
  })

  it("blocks cashier price overrides on edit", async () => {
    stubFetch(
      (input) => {
        if (input.endsWith("/api/variants")) return json([caseVariant])
        if (input.includes("/api/pricing/resolve")) return basePrice()
        return undefined
      },
      {
        id: "cashier",
        username: "cashier",
        role: "cashier",
        capabilities: roleCapabilities("cashier"),
      }
    )
    renderSellWorkspace()
    const user = userEvent.setup()
    await addCase(user)
    await openCart(user, 1)
    await editLine(user, "Case", "Unit price", "25")
    expect(
      await screen.findByText(
        "You do not have permission to change a saved price"
      )
    ).toBeInTheDocument()
    expect(screen.getAllByText("QAR 20.00").length).toBeGreaterThan(0)
  })

  it("lets a cashier with the price permission change a saved price", async () => {
    stubFetch(
      (input) => {
        if (input.endsWith("/api/variants")) return json([caseVariant])
        if (input.includes("/api/pricing/resolve")) return basePrice()
        return undefined
      },
      {
        id: "cashier",
        username: "cashier",
        role: "cashier",
        capabilities: roleCapabilities("cashier", { price_override: true }),
      }
    )
    renderSellWorkspace()
    const user = userEvent.setup()
    await addCase(user)
    await openCart(user, 1)
    await editLine(user, "Case", "Unit price", "25")
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 25.00" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("You do not have permission to change a saved price")
    ).not.toBeInTheDocument()
  })

  it("accepts a fractional pack quantity converting to whole stock and rejects one converting to fractional stock", async () => {
    const conversionBodies: { pack_version_id: string; quantity: string }[] = []
    stubFetch((input, init) => {
      if (input.endsWith("/api/variants")) return json([cableVariant])
      if (input.endsWith("/api/catalog/unit-profiles"))
        return json([cableProfile])
      if (input.endsWith("/api/catalog/conversions/validate"))
        return validateCableConversion(init, conversionBodies)
      return undefined
    })
    renderSellWorkspace()
    const user = userEvent.setup()
    await addCableBox(user)
    await openCart(user, 1)
    expect(screen.getByText("1.0000 box → 12.0000 ea")).toBeInTheDocument()
    await editLine(user, "Cable", "Quantity", "0.5")
    await waitFor(() =>
      expect(conversionBodies).toContainEqual({
        pack_version_id: "box-12",
        quantity: "0.5",
      })
    )
    expect(
      await screen.findByText("0.5000 box → 6.0000 ea")
    ).toBeInTheDocument()
    await editLine(user, "Cable", "Quantity", "0.33")
    expect(
      await screen.findByText("Quantity cannot convert exactly")
    ).toBeInTheDocument()
    expect(screen.getByText("0.5000 box → 6.0000 ea")).toBeInTheDocument()
  })

  it("requires confirmation for an owner's device, saved accessory and pack price edits", async () => {
    stubFetch((input, init) => {
      if (input.endsWith("/api/variants"))
        return json([
          caseVariant,
          cableVariant,
          {
            id: "phone-variant",
            sku: "PHONE",
            name: "Phone",
            tracking_mode: "serialized",
            is_active: true,
          },
        ])
      if (input.endsWith("/api/catalog/unit-profiles"))
        return json([cableProfile])
      if (input.endsWith("/api/catalog/conversions/validate"))
        return validateCableConversion(init, [])
      if (input.includes("/api/devices?"))
        return json([
          {
            id: "device-1",
            variant_id: "phone-variant",
            status: "available",
            identifiers: [{ kind: "imei", value: "123456" }],
          },
        ])
      if (input.includes("/api/pricing/resolve")) {
        if (input.includes("item_id=phone-variant")) return basePrice("100.00")
        if (input.includes("item_id=accessory")) return basePrice()
        // The cable has no saved price; its box price is typed.
        return json([])
      }
      return undefined
    })
    renderSellWorkspace()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("IMEI or serial"), "123456")
    await user.click(screen.getByRole("button", { name: "Add device" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await addCase(user)
    await screen.findByRole("button", { name: "Open cart, 2 items" })
    await addCableBox(user)
    await openCart(user, 3)
    for (const [line, price, confirm] of [
      ["Phone", "110", "Confirm QAR 110.00"],
      ["Case", "25", "Confirm QAR 25.00"],
      ["Cable", "120", "Confirm QAR 120.00"],
    ] as const) {
      await editLine(user, line, "Unit price", price)
      expect(
        await screen.findByRole("button", { name: confirm })
      ).toBeInTheDocument()
    }
    await user.click(screen.getByRole("button", { name: "Confirm QAR 25.00" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Confirm QAR 25.00" })
      ).toBeNull()
    )
    expect(
      screen.getByRole("button", { name: "Confirm QAR 110.00" })
    ).toBeInTheDocument()
  })

  it("locks checkout navigation and customer reach while an edit save is pending", async () => {
    const editPricing = deferred<Response>()
    let pricingCalls = 0
    const fetchMock = stubFetch((input) => {
      if (input.endsWith("/api/variants")) return json([caseVariant])
      if (input.includes("/api/pricing/resolve")) {
        pricingCalls += 1
        return pricingCalls <= 2 ? basePrice() : editPricing.promise
      }
      return undefined
    })
    renderSellWorkspace()
    const user = userEvent.setup()
    await addCase(user)
    await openCart(user, 1)
    await editLine(user, "Case", "Quantity", "2")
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
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/sales",
      expect.objectContaining({ method: "POST" })
    )
    await user.keyboard("{Escape}")
    expect(
      await screen.findByRole("button", { name: "Saving…" })
    ).toBeInTheDocument()
    await act(async () => {
      editPricing.resolve(basePrice())
    })
    await waitFor(() =>
      expect(screen.getAllByText("QAR 40.00").length).toBeGreaterThan(0)
    )
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeEnabled()
  })

  it("keeps an edited override unconfirmed across customer repricing and matching-price hops", async () => {
    stubFetch((input) => {
      if (input.endsWith("/api/periods/open")) return json([september])
      if (input.endsWith("/api/parties"))
        return json(
          ["Trade customer", "Customer A", "Customer B"].map((name) => ({
            id: name.toLowerCase().replace(" ", "-"),
            display_name: name,
            is_customer: true,
            is_supplier: false,
            is_active: true,
          }))
        )
      if (input.endsWith("/api/variants")) return json([caseVariant])
      if (input.includes("/api/pricing/resolve"))
        // A and B have a group price matching the override; Trade does not.
        return /party_id=customer-[ab]/.test(input)
          ? json({
              price: "25.00",
              source_type: "price_group",
              source_label: "Retail",
              price_group_id: "retail",
            })
          : basePrice()
      return undefined
    })
    renderSellWorkspace()
    const user = userEvent.setup()
    await addCase(user)
    await openCart(user, 1)
    await editLine(user, "Case", "Unit price", "25")
    expect(
      await screen.findByRole("button", { name: "Confirm QAR 25.00" })
    ).toBeInTheDocument()
    await continueToPayment(user)
    await openMoreDetails(user)
    await user.click(screen.getByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: "September" }))
    const customer = screen.getByRole("combobox", { name: "Customer" })
    for (const name of ["Trade customer", "Customer A", "Customer B"]) {
      await user.click(customer)
      await user.click(await screen.findByRole("option", { name }))
      await waitFor(() =>
        expect(screen.queryByText("Refreshing customer pricing…")).toBeNull()
      )
      await waitFor(() =>
        expect(screen.getAllByText("QAR 25.00").length).toBeGreaterThan(0)
      )
      expect(
        screen.getByRole("button", { name: "Confirm Case at QAR 25.00" })
      ).toBeInTheDocument()
    }
    expect(
      screen.getByText(/prices you changed or entered/)
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "25")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Confirm Case at QAR 25.00" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
  })

  it("adds a leading-zero device through a configured Tab suffix without posting", async () => {
    window.localStorage.setItem(
      KEYBOARD_WEDGE_STORAGE_KEY,
      JSON.stringify({ suffix: "tab" })
    )
    const fetchMock = stubFetch((input) => {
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
      return undefined
    })
    renderSellWorkspace()
    const user = userEvent.setup()
    const identifier = await screen.findByLabelText("IMEI or serial")
    await user.type(identifier, "001234")
    // Shifted, composing and repeated suffix keys are not a scan.
    fireEvent.keyDown(identifier, { key: "Tab", shiftKey: true })
    fireEvent.keyDown(identifier, { key: "Tab", isComposing: true })
    fireEvent.keyDown(identifier, { key: "Tab", repeat: true })
    expect(
      screen.getByRole("button", { name: "Open cart, 0 items" })
    ).toBeInTheDocument()
    await user.keyboard("{Tab}")
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await openCart(user, 1)
    expect(screen.getByText("IMEI / serial: 001234")).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/devices?imei=001234",
      expect.any(Object)
    )
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/sales",
      expect.objectContaining({ method: "POST" })
    )
  })

  it("locks cart editing while a stale promotion review is pending", async () => {
    vi.mocked(previewPromotions).mockImplementationOnce(async () => ({
      discount: "10.00",
      net: "40.00",
      token: "automatic-discount-token",
    }))
    const posts: { idempotency_key: string }[] = []
    stubFetch((input, init) => {
      if (input.endsWith("/api/periods/open")) return json([september])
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
        posts.push(JSON.parse(typeof init.body === "string" ? init.body : "{}"))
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
      return undefined
    })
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
