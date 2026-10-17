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
import type { CashSessionView } from "@/lib/types"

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
      deviceResponse?: (identifier: string) => Promise<Response>
      postResponse?: () => Promise<Response>
      posts?: Record<string, unknown>[]
    } = {}
  ) {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/auth/me"))
        return json({ id: "owner", username: "owner", role: "owner" })
      if (input.endsWith("/api/settings"))
        return json({ tax_status: "not_configured" })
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
      if (input.endsWith("/api/variants"))
        return json([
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
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    const fee = screen.getByLabelText("Fee (QAR)")
    await waitFor(() => expect(fee).toHaveValue("150.00"))
    await user.click(fee)
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Service" })).toHaveFocus()
    )
    await continueToPayment(user)
    await waitFor(() => {
      const review = screen.getByRole("button", { name: "Continue to review" })
      if (reviewEnabled) expect(review).toBeEnabled()
      else expect(review).toBeDisabled()
    })
  }

  it("refreshes a newly opened till after Sell mounts and posts cash against the preselected till", async () => {
    let tills: CashSessionView[] = []
    const posts: Record<string, unknown>[] = []
    stubSale({ tills: () => tills, posts })
    const client = renderSellWorkspace("owner")
    await screen.findByLabelText("IMEI or serial")
    tills = [till]
    await act(async () => {
      await client.invalidateQueries({ queryKey: keys.cash })
    })
    const user = userEvent.setup()
    await addServiceAndPay(user)
    expect(screen.getByRole("combobox", { name: "Till" })).toHaveTextContent(
      "Till opened 15 Sept 2026, 11:00"
    )
    const tillRule =
      "Cash goes into the selected till. If only one till is open, it is picked for you."
    expect(screen.getAllByText(tillRule)).toHaveLength(1)
    expect(
      screen
        .getByRole("combobox", { name: "Till" })
        .closest("[data-slot=field]")
    ).toHaveTextContent(tillRule)
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "150.00", cash_session_id: "till-1" },
    ])
  })

  it("refreshes stale tills on entering Payment and updates an automatic choice when a till closes", async () => {
    let tills: CashSessionView[] = []
    const fetchMock = stubSale({ tills: () => tills })
    const client = renderSellWorkspace("owner")
    await screen.findByLabelText("IMEI or serial")
    act(() => {
      client.setQueryData(keys.sellCash, [], {
        updatedAt: Date.now() - 120_000,
      })
    })
    tills = [till]
    const user = userEvent.setup()
    await addServiceAndPay(user)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Till" })).toHaveTextContent(
        "Till opened 15 Sept 2026, 11:00"
      )
    )
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        input.endsWith("/api/cash-sessions")
      ).length
    ).toBeGreaterThanOrEqual(2)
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
      expect(screen.getByRole("combobox", { name: "Till" })).toHaveTextContent(
        "Till opened 15 Sept 2026, 12:30"
      )
    )
  })

  it("does not default multiple tills and preserves the cashier's explicit choice after a refresh", async () => {
    let tills: CashSessionView[] = [
      till,
      { ...till, id: "till-2", opening_cash: "300.00" },
    ]
    const posts: Record<string, unknown>[] = []
    stubSale({ tills: () => tills, posts })
    const client = renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addServiceAndPay(user, false)
    const selector = screen.getByRole("combobox", { name: "Till" })
    expect(selector).toHaveTextContent("Open till")
    const review = screen.getByRole("button", { name: "Continue to review" })
    await waitFor(() =>
      expect(review).toHaveAccessibleDescription(
        "Choose a till above to continue."
      )
    )
    expect(
      screen.getAllByText("Choose an open till for this cash payment.")
    ).toHaveLength(1)
    expect(
      screen.queryByRole("alert", { name: "Choose an open till" })
    ).toBeNull()
    expect(
      screen.queryByText(
        "Cash goes into the selected till. If only one till is open, it is picked for you."
      )
    ).toBeNull()
    await user.click(selector)
    await user.click(
      await screen.findByRole("option", { name: /Till opened .*QAR 300.00/ })
    )
    await waitFor(() => expect(review).toBeEnabled())
    tills = [till, { ...till, id: "till-2", opening_cash: "350.00" }]
    await act(async () => {
      await client.invalidateQueries({ queryKey: keys.cash })
    })
    await waitFor(() => expect(selector).toHaveTextContent("QAR 350.00"))
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    expect(
      screen.getByText("Payment 1 · Cash").nextElementSibling
    ).toHaveTextContent("QAR 350.00")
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
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "150.00", cash_session_id: null },
    ])
  })

  it("blocks a till choice that closes while several other tills are open", async () => {
    let tills = [till, { ...till, id: "till-2", opening_cash: "300.00" }]
    stubSale({ tills: () => tills })
    const client = renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addServiceAndPay(user, false)
    await user.click(screen.getByRole("combobox", { name: "Till" }))
    await user.click(await screen.findByRole("option", { name: /QAR 300.00/ }))
    const review = screen.getByRole("button", { name: "Continue to review" })
    await waitFor(() => expect(review).toBeEnabled())
    tills = [
      { ...till, id: "till-2", status: "closed", opening_cash: "300.00" },
      till,
      { ...till, id: "till-3", opening_cash: "400.00" },
    ]
    await act(async () => {
      await client.invalidateQueries({ queryKey: keys.cash })
    })
    await waitFor(() =>
      expect(review).toHaveAccessibleDescription(
        "Choose a till above to continue."
      )
    )
    expect(review).toBeDisabled()
    await user.click(screen.getByRole("combobox", { name: "Till" }))
    await user.click(await screen.findByRole("option", { name: /QAR 400.00/ }))
    await waitFor(() => expect(review).toBeEnabled())
  })

  it.each([390, 1280])(
    "restores item entry after mouse Add drops focus to body at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      const response = deferred<Response>()
      stubSale({ deviceResponse: () => response.promise })
      renderSellWorkspace("owner")
      const user = userEvent.setup()
      const identifier = await screen.findByLabelText("IMEI or serial")
      await user.type(identifier, "SERIAL-1")
      const add = screen.getByRole("button", { name: "Add device" })
      await user.click(add)
      expect(add).toBeDisabled()
      // jsdom keeps disabled Add focused; emit the browser's body focus event.
      fireEvent.focusIn(document.body)
      await act(async () => {
        response.resolve(
          json([
            {
              id: "device",
              variant_id: "phone",
              status: "available",
              identifiers: [{ kind: "serial", value: "SERIAL-1" }],
            },
          ])
        )
      })
      await waitFor(() => expect(identifier).toHaveFocus())
      expect(identifier).toHaveValue("")
      expect(
        screen.getByRole("button", { name: "Open cart, 1 item" })
      ).toBeInTheDocument()
    }
  )

  it.each([390, 1280])(
    "shows the card reference in live and frozen review at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      const response = deferred<Response>()
      const posts: Record<string, unknown>[] = []
      stubSale({ posts, postResponse: () => response.promise })
      renderSellWorkspace("owner")
      const user = userEvent.setup()
      await addServiceAndPay(user)
      await choosePaymentMethod(user, "Card terminal")
      await user.type(screen.getByLabelText("Terminal reference"), "TERM-123")
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
      const review = screen.getByRole("region", {
        name: "Check before saving",
      })
      const cardRow = () =>
        within(review).getByText("Payment 1 · Card terminal").nextElementSibling
      expect(cardRow()).toHaveTextContent("QAR 150.00 · TERM-123")
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      expect(cardRow()).toHaveTextContent("QAR 150.00 · TERM-123")
      expect(posts[0]?.settlements).toEqual([
        {
          method: "card_terminal",
          amount: "150.00",
          terminal_reference: "TERM-123",
        },
      ])
      await act(async () => {
        response.resolve(json({}, 502))
      })
      await screen.findByRole("button", { name: "Try again" })
      expect(cardRow()).toHaveTextContent("QAR 150.00 · TERM-123")
    }
  )

  it.each([390, 1280])(
    "adds two consecutive keyboard scans and retains entry focus at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      stubSale()
      renderSellWorkspace("owner")
      const user = userEvent.setup()
      const identifier = await screen.findByLabelText("IMEI or serial")
      await waitFor(() => expect(identifier).toHaveFocus())
      await user.keyboard("SERIAL-1{Enter}")
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Open cart, 1 item" })
        ).toBeInTheDocument()
      )
      await waitFor(() => expect(identifier).toHaveFocus())
      expect(identifier).toHaveValue("")
      await user.keyboard("SERIAL-2{Enter}")
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Open cart, 2 items" })
        ).toBeInTheDocument()
      )
      expect(identifier).toHaveFocus()
    }
  )

  it("keeps the scan input enabled and does not steal deliberately moved focus during lookup", async () => {
    const response = deferred<Response>()
    stubSale({ deviceResponse: () => response.promise })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    const identifier = await screen.findByLabelText("IMEI or serial")
    await user.type(identifier, "SERIAL-1{Enter}")
    expect(identifier).toBeEnabled()
    expect(identifier).toHaveAttribute("readonly")
    expect(identifier).toHaveAttribute("aria-busy", "true")
    await user.click(screen.getByRole("tab", { name: "Service" }))
    const focused = document.activeElement
    await act(async () => {
      response.resolve(
        json([
          {
            id: "device",
            variant_id: "phone",
            status: "available",
            identifiers: [{ kind: "serial", value: "SERIAL-1" }],
          },
        ])
      )
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 1 item" })
      ).toBeInTheDocument()
    )
    expect(document.activeElement).toBe(focused)
  })

  it.each([390, 1280])(
    "explains invalid discounts as typed and beside blocked review at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      stubSale()
      renderSellWorkspace("owner")
      const user = userEvent.setup()
      await addServiceAndPay(user)
      const discount = screen.getByLabelText("Manual discount")
      expect(discount).toHaveAttribute("inputmode", "decimal")
      for (const value of ["0.00abc", "10,5", "1.234", "-1", "151"]) {
        fireEvent.change(discount, { target: { value } })
        expect(discount).toHaveAttribute("aria-invalid", "true")
        expect(
          document.getElementById("sell-discount-error")
        ).toHaveTextContent(/Enter a discount/)
        expect(
          screen.getByText("Fix the manual discount to continue to review.")
        ).toBeInTheDocument()
        expect(
          screen.getByRole("button", { name: "Continue to review" })
        ).toBeDisabled()
        expect(screen.queryByText("Checking total…")).toBeNull()
        expect(screen.queryByText("Complete the previous step")).toBeNull()
      }
      fireEvent.change(discount, { target: { value: "0" } })
      expect(discount).toHaveAttribute("aria-invalid", "false")
      expect(
        screen.queryByText("Fix the manual discount to continue to review.")
      ).toBeNull()
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    }
  )

  it.each([390, 1280])(
    "shows individual split payments, till and change in review and after posting at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      const posts: Record<string, unknown>[] = []
      stubSale({ posts })
      renderSellWorkspace("owner")
      const user = userEvent.setup()
      await addServiceAndPay(user)
      fireEvent.change(screen.getByLabelText("Amount paid"), {
        target: { value: "50" },
      })
      await user.click(screen.getByRole("button", { name: "QAR 100" }))
      await user.click(screen.getByRole("button", { name: "Add payment" }))
      fireEvent.change(screen.getByLabelText("Amount paid"), {
        target: { value: "25" },
      })
      await user.click(screen.getByRole("button", { name: "Add payment" }))
      await choosePaymentMethod(user, "Bank transfer")
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
      const review = screen.getByRole("region", {
        name: "Check before saving",
      })
      expect(
        within(review).getByText("Payment 1 · Cash").nextElementSibling
      ).toHaveTextContent("QAR 50.00 · Till opened 15 Sept 2026, 11:00")
      expect(
        within(review).getByText("Payment 2 · Cash").nextElementSibling
      ).toHaveTextContent("QAR 25.00")
      expect(
        within(review).getByText("Payment 3 · Bank transfer").nextElementSibling
      ).toHaveTextContent("QAR 75.00")
      expect(
        within(review).getByText("Change").nextElementSibling
      ).toHaveTextContent("QAR 50.00")
      expect(within(review).queryByText("Saved sale")).toBeNull()
      expect(within(review).queryByText("Recorded time")).toBeNull()
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      await screen.findByRole("heading", { name: "Sale complete" })
      const changeDue = screen.getByRole("status")
      expect(changeDue).toHaveTextContent("Change due QAR 50.00")
      expect(changeDue).toHaveAttribute("aria-atomic", "true")
      expect(screen.getAllByRole("status")).toHaveLength(1)
      expect(within(changeDue).getByText("QAR 50.00")).toHaveClass(
        "text-2xl",
        "tabular-nums"
      )
      expect(
        screen.getByRole("link", { name: "View receipt" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "New sale" })
      ).toBeInTheDocument()
      expect(posts[0]?.settlements).toEqual([
        { method: "cash", amount: "75.00", cash_session_id: "till-1" },
        { method: "bank_transfer", amount: "75.00" },
      ])
    }
  )
})
