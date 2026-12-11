import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { keys } from "@/lib/query-keys"
import {
  addSplitPayment,
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  sellVariantList,
  chooseService,
  openEntry,
  findPageScan,
} from "./sell-workspace.test-support"
import type { CashSessionView } from "@/lib/types"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

describe("cashier sale review", () => {
  const till: CashSessionView = {
    id: "till-1",
    status: "open",
    opened_by_user_id: "owner",
    opened_at: "2026-09-15T08:00:00Z",
    closed_at: null,
    opening_cash: "200.00",
    counted_cash: null,
    expected_cash: null,
    variance_amount: null,
    notes: "",
  }

  function stubSale(
    options: {
      tills?: () => CashSessionView[]
      // Returning undefined falls back to the default response.
      deviceResponse?: (identifier: string) => Promise<Response> | undefined
      postResponse?: () => Promise<Response> | undefined
      posts?: Record<string, unknown>[]
    } = {}
  ) {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/auth/me"))
        return json({ id: "owner", username: "owner", role: "owner" })
      if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
      if (input.endsWith("/api/periods/open"))
        return json([
          {
            id: "period",
            name: "September",
            starts_on: "2026-09-01",
            ends_on: "2026-09-30",
          },
        ])
      if (input.endsWith("/api/cash-sessions"))
        return json(options.tills?.() ?? [till])
      if (input.endsWith("/api/services"))
        return json([{ id: "setup", name: "Setup", is_active: true }])
      if (input.endsWith("/api/pos/sell-variants"))
        return sellVariantList([
          {
            id: "phone",
            sku: "PHONE",
            name: "Phone",
            tracking_mode: "serialized",
            is_active: true,
          },
        ])
      if (input.includes("/api/devices?")) {
        const search = new URL(input, "http://localhost").searchParams
        const identifier = search.get("imei") ?? search.get("serial") ?? ""
        return (
          options.deviceResponse?.(identifier) ??
          json([
            {
              id: identifier,
              variant_id: "phone",
              status: "available",
              identifiers: [{ kind: "serial", value: identifier }],
            },
          ])
        )
      }
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "150.00",
          source_type: "base",
          source_label: "Base selling price",
          price_group_id: null,
        })
      if (input.endsWith("/api/sales") && init?.method === "POST") {
        options.posts?.push(
          JSON.parse(
            typeof init.body === "string" ? init.body : "{}"
          ) as Record<string, unknown>
        )
        return (
          options.postResponse?.() ??
          json({ id: "sale", doc_number: "SI-1", party_id: null }, 201)
        )
      }
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
  }

  async function addServiceAndPay(
    user: ReturnType<typeof userEvent.setup>,
    reviewEnabled = true
  ) {
    await chooseService(user, "Setup")
    const fee = screen.getByLabelText("Fee (QAR)")
    await waitFor(() => expect(fee).toHaveValue("150.00"))
    await user.click(fee)
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Service" })).toHaveFocus()
    )
    await continueToPayment(user)
    await waitFor(() => {
      const review = screen.getByRole("button", { name: "Complete sale" })
      if (reviewEnabled) expect(review).toBeEnabled()
      else expect(review).toBeDisabled()
    })
  }

  it("refreshes stale tills on entering Payment, follows a closing till and posts cash against the preselected till", async () => {
    let tills: CashSessionView[] = []
    const posts: Record<string, unknown>[] = []
    const fetchMock = stubSale({ tills: () => tills, posts })
    const client = renderSellWorkspace("owner")
    await findPageScan()
    act(() => {
      client.setQueryData(keys.sellCash, [], {
        updatedAt: Date.now() - 120_000,
      })
    })
    tills = [till]
    const user = userEvent.setup()
    await addServiceAndPay(user)
    // One open till is no choice to ask about: it is used, and no unlinked
    // note shows.
    expect(screen.queryByRole("combobox", { name: "Till" })).toBeNull()
    expect(screen.queryByText(/No open till/)).toBeNull()
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          input.endsWith("/api/cash-sessions")
        ).length
      ).toBeGreaterThanOrEqual(2)
    )
    tills = [
      { ...till, status: "closed" },
      {
        ...till,
        id: "till-2",
        opening_cash: "300.00",
        opened_at: "2026-09-15T09:30:00Z",
      },
    ]
    await act(async () => {
      await client.invalidateQueries({ queryKey: keys.cash })
    })
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          input.endsWith("/api/cash-sessions")
        ).length
      ).toBeGreaterThanOrEqual(3)
    )
    await waitFor(() =>
      expect(client.isFetching({ queryKey: keys.sellCash })).toBe(0)
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "150.00", cash_session_id: "till-2" },
    ])
  })

  it("keeps cash optional when no tills are open", async () => {
    const posts: Record<string, unknown>[] = []
    stubSale({ tills: () => [], posts })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addServiceAndPay(user)
    expect(
      screen.getAllByText(
        "No open till. You can still take cash; it just isn't linked to a till."
      )
    ).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "150.00", cash_session_id: null },
    ])
  })

  it("keeps scan entry focused through keyboard scans and a mouse Add at 390px without stealing moved focus", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    let pending: ReturnType<typeof deferred<Response>> | null = null
    stubSale({ deviceResponse: () => pending?.promise })
    const device = (id: string) =>
      json([
        {
          id,
          variant_id: "phone",
          status: "available",
          identifiers: [{ kind: "serial", value: id }],
        },
      ])
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await openEntry(user, "device")
    const identifier = await screen.findByLabelText("IMEI or serial")
    await user.click(identifier)
    await user.keyboard("SERIAL-1{Enter}")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 1 item" })
      ).toBeInTheDocument()
    )
    await waitFor(() => expect(identifier).toHaveFocus())
    expect(identifier).toHaveValue("")
    await user.keyboard("SERIAL-2{Enter}")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 2 items" })
      ).toBeInTheDocument()
    )
    expect(identifier).toHaveFocus()

    // A mouse Add drops focus to the body while the lookup is pending.
    const mouseAdd = deferred<Response>()
    pending = mouseAdd
    await user.type(identifier, "SERIAL-3")
    const add = screen.getByRole("button", { name: "Add device" })
    await user.click(add)
    expect(add).toBeDisabled()
    // jsdom keeps disabled Add focused; emit the browser's body focus event.
    fireEvent.focusIn(document.body)
    await act(async () => {
      mouseAdd.resolve(device("SERIAL-3"))
    })
    await waitFor(() => expect(identifier).toHaveFocus())
    expect(identifier).toHaveValue("")
    expect(
      screen.getByRole("button", { name: "Cart 3 items" })
    ).toBeInTheDocument()

    // Focus the cashier moves on purpose during a lookup stays put.
    const movedAway = deferred<Response>()
    pending = movedAway
    await user.type(identifier, "SERIAL-4{Enter}")
    expect(identifier).toBeEnabled()
    expect(identifier).toHaveAttribute("readonly")
    expect(identifier).toHaveAttribute("aria-busy", "true")
    await openEntry(user, "service")
    const focused = document.activeElement
    await act(async () => {
      movedAway.resolve(device("SERIAL-4"))
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 4 items" })
      ).toBeInTheDocument()
    )
    expect(document.activeElement).toBe(focused)
  })

  it("explains invalid discounts as typed and beside blocked review at 390px", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    stubSale()
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addServiceAndPay(user)
    await user.click(screen.getByRole("button", { name: /^Discount\s*Add/ }))
    const discount = screen.getByLabelText("Manual discount")
    expect(discount).toHaveAttribute("inputmode", "decimal")
    for (const value of ["0.00abc", "10,5", "1.234", "-1", "151"]) {
      fireEvent.change(discount, { target: { value } })
      expect(discount).toHaveAttribute("aria-invalid", "true")
      expect(document.getElementById("sell-discount-error")).toHaveTextContent(
        /Enter a discount/
      )
      expect(
        screen.getByText("Fix the discount on the bill to complete the sale.")
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeDisabled()
      expect(screen.queryByText("Checking…")).toBeNull()
      expect(screen.queryByText("Complete the previous step")).toBeNull()
    }
    fireEvent.change(discount, { target: { value: "0" } })
    expect(discount).not.toHaveAttribute("aria-invalid", "true")
    expect(
      screen.queryByText("Fix the discount on the bill to complete the sale.")
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeEnabled()
  })

  it("shows split payments taken, the card reference and the change when the sale is complete at 1280px", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    })
    const firstPost = deferred<Response>()
    let postCount = 0
    const posts: Record<string, unknown>[] = []
    stubSale({
      posts,
      postResponse: () => (postCount++ === 0 ? firstPost.promise : undefined),
    })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addServiceAndPay(user)
    await addSplitPayment(user, "Cash", "50", "100")
    await addSplitPayment(user, "Cash", "25")
    await choosePaymentMethod(user, "Card terminal")
    await user.type(screen.getByLabelText("Terminal reference"), "TERM-123")
    const taken = within(screen.getByRole("list", { name: "Payments taken" }))
    expect(taken.getAllByRole("listitem")).toHaveLength(2)
    expect(taken.getAllByRole("listitem")[0]).toHaveTextContent("QAR 50.00")
    expect(taken.getAllByRole("listitem")[1]).toHaveTextContent("QAR 25.00")
    expect(screen.getByLabelText("Amount paid")).toHaveValue("75.00")
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "75.00", cash_session_id: "till-1" },
      {
        method: "card_terminal",
        amount: "75.00",
        terminal_reference: "TERM-123",
      },
    ])
    await act(async () => {
      firstPost.resolve(json({}, 502))
    })
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    const changeDue = screen
      .getAllByRole("status")
      .find((status) => /Change to give/.test(status.textContent ?? ""))!
    expect(changeDue).toHaveTextContent("Change to give QAR 50.00")
    expect(changeDue).toHaveAttribute("aria-atomic", "true")
    expect(within(changeDue).getByText("QAR 50.00")).toHaveClass(
      "text-xl",
      "tabular-nums"
    )
    expect(
      screen.getByRole("link", { name: "See the invoice" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "New sale" })).toBeInTheDocument()
    expect(posts[1]).toEqual(posts[0])
  })
})
