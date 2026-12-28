import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { keys } from "@/lib/query-keys"
import {
  addSplitPayment,
  checkoutPage,
  chooseCheckoutCustomer,
  choosePaymentMethod,
  continueToPayment,
  moreDetailsButton,
  deferred,
  findSalePage,
  json,
  openMoreDetails,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  findPageScan,
  openPaymentQuestion,
  tapPaymentRow,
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
    if (input.endsWith("/api/pos/sell-customers")) return json(customers)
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
  await screen.findByRole("button", { name: "Cart 1 item" })
}

async function a3Payment(user: ReturnType<typeof userEvent.setup>) {
  await scanA3Item(user)
  await continueToPayment(user)
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeEnabled()
  )
  // Cash is paid in full, so no amount is asked.
  expect(screen.queryByLabelText("Amount paid")).toBeNull()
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
    // The bill's More details row carries the date and the period.
    expect(moreDetailsButton()).toHaveAttribute("aria-expanded", "false")
    expect(moreDetailsButton()).toHaveAccessibleName(
      /^More details\s*Today \(shop time\) · September$/
    )
    expect(screen.queryByText(/server default/)).toBeNull()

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
    expect(moreDetailsButton()).toHaveAttribute("aria-expanded", "true")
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
    expect(moreDetailsButton()).toHaveAccessibleName(
      /^More details\s*Today \(shop time\) · September$/
    )
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).not.toBeInTheDocument()
    // Cash is paid in full: the amount is not asked.
    expect(screen.queryByLabelText("Amount paid")).toBeNull()
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "How much cash did they give?" })
      ).toHaveFocus()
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
    expect(within(sheets[0]!).getByText("SI-42")).toBeInTheDocument()
    // Only a café order with server-given facts shows an order number.
    expect(within(sheets[0]!).queryByText("Order")).toBeNull()
    const newSale = within(sheets[0]!).getByRole("button", {
      name: "New sale",
    })
    const receipt = within(sheets[0]!).getByRole("link", {
      name: "See the invoice",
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

  it("replaces the sale page through Checkout and Sale complete", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    // The items and the cart are gone, so nothing in them can be changed.
    expect(screen.queryByRole("region", { name: "New sale" })).toBeNull()
    expect(
      screen.queryByRole("group", { name: "Add sale items", hidden: true })
    ).toBeNull()
    expect(
      within(checkoutPage()).getByLabelText("Cash given")
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(screen.queryByRole("region", { name: "New sale" })).toBeNull()
    expect(screen.queryByRole("region", { name: "Checkout" })).toBeNull()
    expect(
      within(screen.getByRole("region", { name: "Sale complete" })).getByText(
        "SI-42"
      )
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Cash given")).toBeNull()
    expect(screen.queryByLabelText("Amount paid")).toBeNull()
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
    await user.click(
      within(screen.getByRole("region", { name: "Bill" })).getByRole("button", {
        name: /^Customer/,
      })
    )
    await user.type(
      await screen.findByRole("textbox", { name: "Find a customer" }),
      "Zed Mobile"
    )
    await user.click(screen.getByRole("button", { name: "New customer" }))
    const create = await screen.findByRole("dialog", { name: "Add customer" })
    expect(within(create).getByRole("textbox", { name: /name/i })).toHaveValue(
      "Zed Mobile"
    )
    await user.click(
      within(create).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Bill" })).getByRole(
          "button",
          { name: /^Customer\s*Zed Mobile/ }
        )
      ).toBeInTheDocument()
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
    await chooseCheckoutCustomer(user, "Aisha")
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
    const quick = within(screen.getByRole("group", { name: "Quick cash" }))
    await user.click(quick.getByRole("button", { name: "Exact" }))
    expect(screen.getByLabelText("Cash given")).toHaveValue("42.35")
    for (const note of [50, 100, 500]) {
      await user.click(quick.getByRole("button", { name: `QAR ${note}` }))
      expect(screen.getByLabelText("Cash given")).toHaveValue(`${note}`)
    }
    await user.clear(screen.getByLabelText("Cash given"))
    await user.type(screen.getByLabelText("Cash given"), "10")
    const result = screen
      .getByText("Still needed")
      .closest("#sell-cash-received-result")
    expect(result).toHaveTextContent("QAR 32.35")
    await user.click(quick.getByRole("button", { name: "QAR 100" }))
    expect(result).toHaveTextContent("Change to give")
    expect(result).toHaveTextContent("QAR 57.65")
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
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await addSplitPayment(user, "Cash", "10")
    // The rest is asked next; the first part is not lost.
    await screen.findByRole("heading", {
      name: "How are they paying the rest?",
    })
    await choosePaymentMethod(user, "Cash")
    expect(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    ).toBeEnabled()
    expect(screen.getByLabelText("Amount paid")).toHaveValue("32.35")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "5")
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    await choosePaymentMethod(user, "Cash")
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
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    // One card payment for the rest, one cash payment for the part kept.
    expect(commands[0].settlements).toEqual([
      { method: "cash", amount: "5.00", cash_session_id: null },
      {
        method: "card_terminal",
        amount: "37.35",
        terminal_reference: "CARD-1",
      },
    ])
  })

  it("requires an attached customer before reviewing an on-account sale", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await choosePaymentMethod(user, "On account")
    // No customer yet: the checkout asks for one and cannot complete.
    await screen.findByRole("heading", { name: "Who is it for?" })
    expect(
      screen.getByText("An on-account sale needs a customer.")
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Complete sale" })).toBeNull()
    await user.click(
      within(screen.getByRole("list", { name: "Customers" })).getByRole(
        "button",
        { name: /Aisha/ }
      )
    )
    await screen.findByRole("heading", { name: "Put it on their account" })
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
    await user.click(moreDetailsButton())
    expect(moreDetailsButton()).toHaveAttribute("aria-expanded", "false")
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
    expect(moreDetailsButton()).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText(/The chosen accounting period is no longer open/)
    ).toBeInTheDocument()
    expect(
      screen.getByText("Choose an open period under More details on the bill.")
    ).toBeInTheDocument()
  })

  it("asks the owner for a reason on a credit-limit rejection", async () => {
    const { commands, fetchMock } = a3Fixture(undefined, "owner")
    const user = userEvent.setup()
    await a3Payment(user)
    await choosePaymentMethod(user, "On account")
    await user.click(
      within(screen.getByRole("list", { name: "Customers" })).getByRole(
        "button",
        { name: /Aisha/ }
      )
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    expect(moreDetailsButton()).toHaveAttribute("aria-expanded", "false")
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
    // The reason is asked right on the question, not behind More details.
    expect(
      await screen.findByLabelText("Reason for extra credit")
    ).toBeVisible()
    expect(moreDetailsButton()).toHaveAttribute("aria-expanded", "false")
  })

  it("keeps applied payments removable when a discount brings the sale total to zero", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await addSplitPayment(user, "Cash", "10")
    await user.click(screen.getByRole("button", { name: /^Discount\s*Add/ }))
    await user.clear(screen.getByLabelText("Manual discount"))
    await user.type(screen.getByLabelText("Manual discount"), "42.35")
    // The payment taken is more than is now owed, so it cannot complete.
    await screen.findByRole("heading", { name: "Paid too much" })
    expect(checkoutPage()).toHaveTextContent(
      /The payments are .* more than the total/
    )
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    expect(
      screen.getByRole("heading", { name: "Nothing to pay" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
  })

  it("says why a part payment waits, and keeps its amount when the method changes", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await openPaymentQuestion(user)
    await user.click(
      screen.getByRole("button", { name: "Split between payments" })
    )
    await tapPaymentRow(user, "Card")
    const field = await screen.findByLabelText("Amount paid")
    await user.clear(field)
    await user.type(field, "10")
    const add = screen.getByRole("button", { name: "Add payment" })
    expect(add).toBeDisabled()
    expect(add).toHaveAccessibleDescription(
      "Enter the terminal reference to add this payment."
    )
    await user.click(screen.getByRole("button", { name: "Pay another way" }))
    await screen.findByRole("heading", { name: /paying 10\b/ })
    await tapPaymentRow(user, "Cash")
    expect(await screen.findByLabelText("Amount paid")).toHaveValue("10")
    expect(screen.getByRole("button", { name: "Add payment" })).toBeEnabled()
  })

  it("drives payment, customer, discount, help and completion from the keyboard", async () => {
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await scanA3Item(user)
    const scanner = await findPageScan()
    fireEvent.keyDown(scanner, { code: "KeyP", altKey: true })
    expect(screen.queryByRole("region", { name: "Checkout" })).toBeNull()
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    expect(commands).toHaveLength(0)
    fireEvent.keyDown(window, { code: "KeyP", altKey: true })
    await findSalePage("Checkout")
    await screen.findByRole("heading", { name: "Who is it for?" })
    // Completing waits for the amount question.
    fireEvent.keyDown(window, { code: "Enter", altKey: true })
    expect(commands).toHaveLength(0)
    fireEvent.keyDown(window, { code: "KeyC", altKey: true })
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Find a customer" })
      ).toHaveFocus()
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
    // Answer Customer and Payment; Alt+Enter then completes the amount.
    await user.click(screen.getByRole("button", { name: "Walk-in customer" }))
    await user.click(await screen.findByRole("button", { name: /^Cash/ }))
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
