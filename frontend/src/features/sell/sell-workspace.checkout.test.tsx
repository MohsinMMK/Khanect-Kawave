import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { keys } from "@/lib/query-keys"
import {
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  openMoreDetails,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  findPageScan,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

function a3Fixture(
  openDocuments?: (partyId: string) => Promise<Response>,
  role: "cashier" | "owner" = "cashier",
  postedExtra: Record<string, unknown> = {}
) {
  const commands: Record<string, unknown>[] = []
  const customers = [
    {
      id: "customer",
      display_name: "Aisha",
      is_customer: true,
      is_supplier: true,
      is_active: true,
    },
  ]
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
    if (input.endsWith("/api/parties") && init?.method === "POST") {
      const created = {
        id: "created",
        display_name: "Zed Mobile",
        is_customer: true,
        is_supplier: false,
        is_active: true,
      }
      customers.push(created)
      return json(created, 201)
    }
    if (input.endsWith("/api/parties")) return json(customers)
    if (input.includes("/open-documents?entry_kind=receivable"))
      return openDocuments
        ? openDocuments(input.includes("/created/") ? "created" : "customer")
        : json([])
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
              value: "356000000000001",
              manufacturer_scope: null,
            },
          ],
          warranties: [],
        },
      ])
    if (input.endsWith("/api/pos/sell-variants"))
      return sellVariantList([
        {
          id: "phone",
          product_id: "product",
          sku: "PHONE",
          name: "Phone",
          tracking_mode: "serialized",
          is_active: true,
        },
      ])
    if (input.includes("/api/pricing/resolve"))
      return json({
        price: "42.35",
        source_type: "base_price",
        source_label: "Base price",
        price_group_id: null,
      })
    if (input.endsWith("/api/sales") && init?.method === "POST") {
      commands.push(
        JSON.parse(typeof init.body === "string" ? init.body : "{}")
      )
      return json(
        { id: "sale", doc_number: "SI-42", party_id: null, ...postedExtra },
        201
      )
    }
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  const queryClient = renderSellWorkspace(role)
  return { commands, fetchMock, queryClient }
}

async function scanA3Item(user: ReturnType<typeof userEvent.setup>) {
  const scanner = await findPageScan()
  await waitFor(() => expect(scanner).toHaveFocus())
  await user.type(scanner, "356000000000001{Enter}")
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeEnabled()
  )
}

async function a3Payment(user: ReturnType<typeof userEvent.setup>) {
  await scanA3Item(user)
  await continueToPayment(user)
  await waitFor(() =>
    expect(screen.getByLabelText("Amount paid")).toHaveValue("42.35")
  )
}

describe("Sell simplified checkout", () => {
  // One width each: the period test runs on desktop, the three-action cash
  // test on a phone.
  it("keeps the attempted period through replacement refetches after a rejection at 1280 px", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    })
    const { commands, fetchMock, queryClient } = a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByText("Today (shop time) · September")
    ).toBeInTheDocument()
    // Payment and the live check share one step.
    const review = screen.getByRole("region", {
      name: "Check before saving",
    })
    expect(within(review).getByText("Today (shop time)")).toBeInTheDocument()
    expect(within(review).queryByText(/server default/)).toBeNull()
    expect(within(review).getByText("Accounting period")).toBeInTheDocument()
    expect(within(review).getByText("September")).toBeInTheDocument()

    const originalFetch = fetchMock.getMockImplementation()!
    const replacement = {
      id: "replacement-period",
      name: "Replacement September",
      starts_on: "2026-09-01",
      ends_on: "2026-09-30",
    }
    let rejectNextSale = true
    fetchMock.mockImplementation(async (input, init) => {
      if (
        rejectNextSale &&
        input.endsWith("/api/sales") &&
        init?.method === "POST"
      ) {
        rejectNextSale = false
        commands.push(
          JSON.parse(typeof init.body === "string" ? init.body : "{}")
        )
        return json(
          { error: { code: "period_closed", message: "Period is closed." } },
          409
        )
      }
      return originalFetch(input, init)
    })
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await waitFor(() => expect(commands).toHaveLength(1))
    await screen.findByText("Period is closed.")

    fetchMock.mockImplementation((input, init) =>
      input.endsWith("/api/periods/open")
        ? Promise.resolve(json([replacement]))
        : originalFetch(input, init)
    )
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeDisabled()
    )
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText(/Chosen accounting period: September\./)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Accounting period" })
    ).toHaveTextContent("Open period")
    expect(commands).toHaveLength(1)

    fetchMock.mockImplementation(originalFetch)
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Accounting period" })
      ).toHaveTextContent("September")
    )
    fetchMock.mockImplementation(async (input, init) => {
      if (input.endsWith("/api/periods/open")) {
        const originalResponse = await originalFetch(input, init)
        const originalPeriods: unknown = await originalResponse.json()
        if (!Array.isArray(originalPeriods))
          throw new Error("Expected period options")
        return json([...originalPeriods, replacement])
      }
      return originalFetch(input, init)
    })
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    expect(
      screen.getByRole("combobox", { name: "Accounting period" })
    ).toHaveTextContent("September")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(2)
    expect(commands[1]).toEqual({
      idempotency_key: expect.any(String),
      period_id: "period",
      party_id: null,
      memo: null,
      discount_amount: "0.00",
      warranty_policy_id: null,
      promotion_preview_token: "reviewed-promotion-token",
      lines: [{ kind: "device", device_id: "device", unit_price: "42.35" }],
      settlements: [{ method: "cash", amount: "42.35", cash_session_id: null }],
    })
  })

  it("posts scanned cash in three actions at 390 px with the matching period preselected", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await scanA3Item(user)
    await continueToPayment(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    expect(
      screen.getByText("Today (shop time) · September")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Amount paid")).toHaveValue("42.35")
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Review sale" })).toHaveFocus()
    )
    expect(screen.queryByText("Server truth")).not.toBeInTheDocument()
    expect(screen.queryByText(/Idempotency/)).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    expect(
      await screen.findByRole("heading", { name: "Sale complete" })
    ).toBeInTheDocument()
    expect(commands[0].settlements).toEqual([
      { method: "cash", amount: "42.35", cash_session_id: null },
    ])
  })

  it("shows Sale complete on the same page with New sale as the one primary action", async () => {
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    const title = await screen.findByRole("heading", { name: "Sale complete" })
    // No sheet or dialog opens over the sale.
    expect(screen.queryByRole("dialog")).toBeNull()
    const sheets = [screen.getByRole("region", { name: "Sale complete" })]
    expect(sheets[0]).toContainElement(title)
    await waitFor(() => expect(title).toHaveFocus())
    expect(within(sheets[0]!).getByText("SI-42 is saved")).toBeInTheDocument()
    // Only a café order with server-given facts shows an order number.
    expect(within(sheets[0]!).queryByText("Order")).toBeNull()
    const newSale = within(sheets[0]!).getByRole("button", {
      name: "New sale",
    })
    const receipt = within(sheets[0]!).getByRole("link", {
      name: "View receipt",
    })
    expect(newSale).toHaveClass("bg-primary")
    expect(receipt).not.toHaveClass("bg-primary")
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Complete sale" })).toBeNull()
    expect(commands).toHaveLength(1)

    await user.click(newSale)
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Sale complete" })
      ).toBeNull()
    )
    expect(await findPageScan()).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("keeps the items in sight but out of reach through Review and Sale complete when wide", async () => {
    // The sale measures 1000 px: wide enough for its cart beside the items.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 1000, 0))
    try {
      a3Fixture()
      const user = userEvent.setup()
      await a3Payment(user)
      const items = screen.getByRole("group", {
        name: "Add sale items",
        hidden: true,
      })
      const sale = items.parentElement!
      expect(sale).toHaveAttribute("data-cart-beside")
      expect(items).toHaveAttribute("inert")
      expect(items).toBeDisabled()
      expect(sale).toContainElement(screen.getByLabelText("Amount paid"))
      expect(items).not.toContainElement(screen.getByLabelText("Amount paid"))

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Complete sale" })
        ).toBeEnabled()
      )
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      await screen.findByRole("heading", { name: "Sale complete" })
      const saved = screen.getByText("SI-42 is saved")
      expect(sale).toContainElement(saved)
      expect(items).not.toContainElement(saved)
      expect(items).toHaveAttribute("inert")
      expect(screen.queryByLabelText("Amount paid")).toBeNull()
    } finally {
      rect.mockRestore()
    }
  })

  it("shows the café order number the server gave on Sale complete", async () => {
    a3Fixture(undefined, "cashier", {
      render_document: {
        service: {
          order_number: 7,
          order_type: "dine_in",
          table_label: "4",
          guests: 2,
        },
      },
    })
    const user = userEvent.setup()
    await a3Payment(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    const sheet = screen.getByRole("region", { name: "Sale complete" })
    expect(within(sheet).getByText("Order")).toBeInTheDocument()
    expect(within(sheet).getByText("7")).toBeInTheDocument()
    expect(
      within(sheet).getByText("Dine in · Table 4 · 2 guests")
    ).toBeInTheDocument()
  })

  it("carries the typed create-row name into quick create and attaches the saved customer", async () => {
    const { fetchMock } = a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await user.type(
      screen.getByRole("combobox", { name: "Customer" }),
      "Zed Mobile"
    )
    await user.click(
      await screen.findByRole("option", { name: "Add customer “Zed Mobile”" })
    )
    const create = await screen.findByRole("dialog", { name: "Add customer" })
    expect(within(create).getByRole("textbox", { name: /name/i })).toHaveValue(
      "Zed Mobile"
    )
    await user.click(
      within(create).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Customer" })).toHaveValue(
        "Zed Mobile"
      )
    )
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/parties",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"display_name":"Zed Mobile"'),
      })
    )
  })

  it("shows loading, a reloadable failure, then the exact receivable balance without netting supplier payables", async () => {
    const first = deferred<Response>()
    let calls = 0
    const { fetchMock } = a3Fixture(() =>
      calls++ === 0
        ? first.promise
        : Promise.resolve(
            json([{ open_amount: "0.10" }, { open_amount: "0.20" }])
          )
    )
    const user = userEvent.setup()
    await a3Payment(user)
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "Aisha" }))
    expect(
      await screen.findByText("Loading customer balance…")
    ).toBeInTheDocument()
    first.resolve(
      json({ error: { code: "internal", message: "Balance unavailable" } }, 500)
    )
    expect(
      await screen.findByText("Customer balance unavailable.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Customer owes/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Reload balance" }))
    expect(await screen.findByText(/Customer owes/)).toHaveTextContent(
      "QAR 0.30"
    )
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes("entry_kind=payable"))
    ).toBe(false)
  })

  it("shows quick-cash change locally and applies only the due amount", async () => {
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    for (const note of [10, 50, 100, 200, 500]) {
      await user.click(screen.getByRole("button", { name: `QAR ${note}` }))
      expect(screen.getByLabelText("Cash handed over")).toHaveValue(
        `${note}.00`
      )
    }
    await user.click(screen.getByRole("button", { name: "QAR 10" }))
    expect(screen.getByText(/Still needed ·/)).toHaveTextContent("QAR 32.35")
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "QAR 100" }))
    expect(screen.getByText(/Change ·/)).toHaveTextContent("QAR 57.65")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands[0].settlements).toEqual([
      { method: "cash", amount: "42.35", cash_session_id: null },
    ])
  })

  it("adds/removes split payments, prefills the new balance and removes only the selected same-method payment", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "10")
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    expect(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    ).toBeEnabled()
    expect(screen.getByLabelText("Amount paid")).toHaveValue("32.35")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "5")
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    expect(
      screen.getAllByRole("button", { name: /^Remove Cash payment/ })
    ).toHaveLength(2)
    await user.click(
      screen.getAllByRole("button", { name: /^Remove Cash payment/ })[0]
    )
    expect(screen.getByLabelText("Amount paid")).toHaveValue("37.35")
    expect(
      screen.getAllByRole("button", { name: /^Remove Cash payment/ })
    ).toHaveLength(1)
    await choosePaymentMethod(user, "Card terminal")
    expect(screen.getByLabelText("Amount paid")).toHaveValue("37.35")
    await user.type(screen.getByLabelText("Terminal reference"), "CARD-1")
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    expect(screen.getByLabelText("Amount paid")).toHaveValue("0.00")
    await user.click(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    )
    expect(screen.getByLabelText("Amount paid")).toHaveValue("5.00")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("CARD-1")
  })

  it("requires an attached customer before reviewing an on-account sale", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await choosePaymentMethod(user, "On account")
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "Aisha" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
  })

  it("blocks Complete sale and opens More details when a hand-picked period stops being open", async () => {
    const { fetchMock, queryClient } = a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await openMoreDetails(user)
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: "September" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "false")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )

    const originalFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation((input, init) =>
      input.endsWith("/api/periods/open")
        ? Promise.resolve(
            json([
              {
                id: "october",
                name: "October",
                starts_on: "2026-10-01",
                ends_on: "2026-10-31",
              },
            ])
          )
        : originalFetch(input, init)
    )
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeDisabled()
    )
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText(/The chosen accounting period is no longer open/)
    ).toBeInTheDocument()
    expect(
      screen.getByText("Choose an open period under More details to continue.")
    ).toBeInTheDocument()
  })

  it("opens More details on a credit-limit rejection so the owner can give a reason", async () => {
    const { commands, fetchMock } = a3Fixture(undefined, "owner")
    const user = userEvent.setup()
    await a3Payment(user)
    await choosePaymentMethod(user, "On account")
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "Aisha" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "false")
    const originalFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (input.endsWith("/api/sales") && init?.method === "POST") {
        commands.push(
          JSON.parse(typeof init.body === "string" ? init.body : "{}")
        )
        return json(
          {
            error: {
              code: "credit_reason_required",
              message: "Give a reason for going over the credit limit.",
            },
          },
          400
        )
      }
      return originalFetch(input, init)
    })
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByText("Give a reason for going over the credit limit.")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "More details" })
      ).toHaveAttribute("aria-expanded", "true")
    )
    expect(screen.getByLabelText("Reason for extra credit")).toBeVisible()
  })

  it("keeps applied payments removable when a discount brings the sale total to zero", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    await openMoreDetails(user)
    await user.clear(screen.getByLabelText("Manual discount"))
    await user.type(screen.getByLabelText("Manual discount"), "42.35")
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
  })

  it("drives payment, customer, discount, help and completion from the keyboard", async () => {
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await scanA3Item(user)
    const scanner = await findPageScan()
    fireEvent.keyDown(scanner, { code: "KeyP", altKey: true })
    expect(screen.queryByText("Amount due")).not.toBeInTheDocument()
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    expect(commands).toHaveLength(0)
    fireEvent.keyDown(window, { code: "KeyP", altKey: true })
    await screen.findByText("Amount due")
    fireEvent.keyDown(window, { code: "KeyC", altKey: true })
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Customer" })).toHaveFocus()
    )
    fireEvent.keyDown(window, { code: "KeyD", altKey: true })
    await waitFor(() =>
      expect(screen.getByLabelText("Manual discount")).toHaveFocus()
    )
    fireEvent.keyDown(window, { key: "?", shiftKey: true, code: "Slash" })
    const help = await screen.findByRole("dialog", {
      name: "Sale keyboard shortcuts",
    })
    expect(help.querySelectorAll('[data-slot="kbd"]').length).toBeGreaterThan(5)
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    expect(commands).toHaveLength(0)
    // Escape goes to the focused control, so wait for the help to take focus.
    await waitFor(() =>
      expect(help.contains(document.activeElement)).toBe(true)
    )
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Sale keyboard shortcuts" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Manual discount")).toHaveFocus()
    )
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
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(1)
  })
})
