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

function a3Fixture(openDocuments?: (partyId: string) => Promise<Response>) {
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
      return json({ id: "cashier", username: "cashier", role: "cashier" })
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
    if (input.endsWith("/api/settings"))
      return json({ tax_status: "not_configured" })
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
    if (input.endsWith("/api/variants"))
      return json([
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
      return json({ id: "sale", doc_number: "SI-42", party_id: null }, 201)
    }
    return json([])
  })
  vi.stubGlobal("fetch", fetchMock)
  const queryClient = renderSellWorkspace("cashier")
  return { commands, fetchMock, queryClient }
}

async function scanA3Item(user: ReturnType<typeof userEvent.setup>) {
  const scanner = await screen.findByLabelText("IMEI or serial")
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
  it.each([390, 1280])(
    "keeps the reviewed period through replacement refetches and Back at %i px",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      const { commands, fetchMock, queryClient } = a3Fixture()
      const user = userEvent.setup()
      await a3Payment(user)
      expect(
        screen.getByRole("button", { name: "More details" })
      ).toHaveAttribute("aria-expanded", "false")
      expect(
        screen.getByText("Today (Qatar time) · September")
      ).toBeInTheDocument()
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
      const review = screen.getByRole("region", {
        name: "Check before saving",
      })
      expect(within(review).getByText("Today (Qatar time)")).toBeInTheDocument()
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
      fetchMock.mockImplementation((input, init) =>
        input.endsWith("/api/periods/open")
          ? Promise.resolve(json([replacement]))
          : originalFetch(input, init)
      )
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: keys.openPeriods })
      })
      expect(within(review).getByText("September")).toBeInTheDocument()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Complete sale" })
        ).toBeDisabled()
      )
      expect(within(review).getByText("September")).toBeInTheDocument()
      expect(commands).toHaveLength(0)
      await user.click(screen.getByRole("button", { name: "Back" }))
      expect(
        screen.getByText(/Chosen accounting period: September\./)
      ).toBeInTheDocument()
      expect(
        screen.getByRole("combobox", { name: "Accounting period" })
      ).toHaveTextContent("Open period")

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
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      await screen.findByRole("heading", { name: "Sale complete" })
      expect(commands).toEqual([
        {
          idempotency_key: expect.any(String),
          period_id: "period",
          party_id: null,
          memo: null,
          discount_amount: "0.00",
          warranty_policy_id: null,
          promotion_preview_token: "reviewed-promotion-token",
          lines: [{ kind: "device", device_id: "device", unit_price: "42.35" }],
          settlements: [
            { method: "cash", amount: "42.35", cash_session_id: null },
          ],
        },
      ])
    }
  )
  it.each([390, 1280])(
    "posts scanned cash in three actions at %i px with the matching period preselected",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      const { commands } = a3Fixture()
      const user = userEvent.setup()
      await scanA3Item(user)
      await continueToPayment(user)
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Continue to review" })
        ).toBeEnabled()
      )
      expect(
        screen.getByText("Today (Qatar time) · September")
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("combobox", { name: "Accounting period" })
      ).not.toBeInTheDocument()
      expect(screen.getByLabelText("Amount paid")).toHaveValue("42.35")
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
      await waitFor(() =>
        expect(
          screen.getByRole("heading", { name: "Review sale" })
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
    }
  )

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

  it("shows loading then the exact receivable balance without netting supplier payables", async () => {
    const response = deferred<Response>()
    const { fetchMock } = a3Fixture(() => response.promise)
    const user = userEvent.setup()
    await a3Payment(user)
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "Aisha" }))
    expect(
      await screen.findByText("Loading customer balance…")
    ).toBeInTheDocument()
    response.resolve(json([{ open_amount: "0.10" }, { open_amount: "0.20" }]))
    expect(await screen.findByText(/Customer owes/)).toHaveTextContent(
      "QAR 0.30"
    )
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes("entry_kind=payable"))
    ).toBe(false)
  })

  it("shows a balance failure and lets the cashier reload it", async () => {
    let failed = true
    a3Fixture(async () =>
      failed
        ? json(
            { error: { code: "internal", message: "Balance unavailable" } },
            500
          )
        : json([{ open_amount: "12.50" }])
    )
    const user = userEvent.setup()
    await a3Payment(user)
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "Aisha" }))
    expect(
      await screen.findByText("Customer balance unavailable.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Customer owes/)).not.toBeInTheDocument()
    failed = false
    await user.click(screen.getByRole("button", { name: "Reload balance" }))
    expect(await screen.findByText(/Customer owes/)).toHaveTextContent(
      "QAR 12.50"
    )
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
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "QAR 100" }))
    expect(screen.getByText(/Change ·/)).toHaveTextContent("QAR 57.65")
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Review sale" })).toHaveFocus()
    )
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

  it("adds/removes split payments and prefills the new balance", async () => {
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
    await choosePaymentMethod(user, "Card terminal")
    expect(screen.getByLabelText("Amount paid")).toHaveValue("32.35")
    await user.type(screen.getByLabelText("Terminal reference"), "CARD-1")
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    expect(screen.getByLabelText("Amount paid")).toHaveValue("0.00")
    await user.click(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    )
    expect(screen.getByLabelText("Amount paid")).toHaveValue("10.00")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("CARD-1")
  })

  it("removes only the selected payment when the same method was applied twice", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    for (const amount of ["10", "5"]) {
      await user.clear(screen.getByLabelText("Amount paid"))
      await user.type(screen.getByLabelText("Amount paid"), amount)
      await user.click(screen.getByRole("button", { name: "Add payment" }))
    }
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
  })

  it("requires an attached customer before reviewing an on-account sale", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await choosePaymentMethod(user, "On account")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "Aisha" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
  })

  it("keeps applied payments removable when a discount brings the sale total to zero", async () => {
    a3Fixture()
    const user = userEvent.setup()
    await a3Payment(user)
    await user.click(screen.getByRole("button", { name: "Add payment" }))
    await user.clear(screen.getByLabelText("Manual discount"))
    await user.type(screen.getByLabelText("Manual discount"), "42.35")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: /^Remove Cash payment/ })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    expect(screen.queryByLabelText("Amount paid")).not.toBeInTheDocument()
  })

  it("drives payment, customer, discount, help and completion from the keyboard", async () => {
    const { commands } = a3Fixture()
    const user = userEvent.setup()
    await scanA3Item(user)
    const scanner = screen.getByLabelText("IMEI or serial")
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
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Review sale" })).toHaveFocus()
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
