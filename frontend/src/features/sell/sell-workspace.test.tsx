import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, afterEach, describe, expect, it, vi } from "vite-plus/test"
import { AuthProvider, useAuth } from "@/lib/auth"
import { previewPromotions, fetchPosHeldCartPage } from "@/lib/api"
import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"
import { businessQueryKey } from "@/lib/session-runtime"
import { keys } from "@/lib/query-keys"
import type { CashSessionView } from "@/lib/types"
import { roleCapabilities } from "@/test/permission-fixtures"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    fetchPosHeldCartPage: vi.fn(async () => ({ items: [], next_cursor: null })),
    previewPromotions: vi.fn(async (body: { lines: { gross: string }[] }) => {
      const gross = body.lines.reduce(
        (total, line) => total + Number(line.gross),
        0
      )
      return {
        discount: "0.00",
        net: gross.toFixed(2),
        token: "reviewed-promotion-token",
      }
    }),
  }
})
vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))
import { SellWorkspace } from "./sell-workspace"

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
const originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth")

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}
afterEach(() => {
  vi.mocked(fetchPosHeldCartPage).mockReset()
  vi.mocked(fetchPosHeldCartPage).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.unstubAllGlobals()
  vi.mocked(previewPromotions).mockReset()
  window.localStorage.clear()
  if (originalInnerWidth) {
    Object.defineProperty(window, "innerWidth", originalInnerWidth)
  } else {
    Reflect.deleteProperty(window, "innerWidth")
  }
})

function SaleTestHarness() {
  const [open, setOpen] = useState(true)
  const [generation, setGeneration] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Resume sale
      </button>
      <SellWorkspace
        key={generation}
        open={open}
        onOpenChange={setOpen}
        onCompleted={() => undefined}
        onStartAnother={() => setGeneration((current) => current + 1)}
      />
    </>
  )
}

function AuthenticatedSaleOutlet({ role }: { role: "cashier" | "owner" }) {
  const { user, isLoading } = useAuth()
  return !isLoading && user?.role === role ? <Outlet /> : null
}

function renderSellWorkspace(requiredRole?: "cashier" | "owner") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          {requiredRole ? (
            <AuthenticatedSaleOutlet role={requiredRole} />
          ) : (
            <Outlet />
          )}
        </AuthProvider>
      </QueryClientProvider>
    ),
  })
  const sell = createRoute({
    getParentRoute: () => root,
    path: "/sell",
    component: SaleTestHarness,
  })
  const doc = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Posted sale</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([sell, doc]),
    history: createMemoryHistory({ initialEntries: ["/sell"] }),
  })
  render(<RouterProvider router={router} />)
  return queryClient
}

async function openCart(
  user: ReturnType<typeof userEvent.setup>,
  itemCount: number
) {
  if (!screen.queryByRole("button", { name: /^Open cart,/ })) {
    await user.click(screen.getByRole("button", { name: "Resume sale" }))
  }
  const itemLabel = itemCount === 1 ? "item" : "items"
  await user.click(
    await screen.findByRole("button", {
      name: `Open cart, ${itemCount} ${itemLabel}`,
    })
  )
}

async function openMoreDetails(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole("button", { name: "More details" })
  if (trigger.getAttribute("aria-expanded") !== "true")
    await user.click(trigger)
}

async function choosePaymentMethod(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  await user.click(screen.getByRole("combobox", { name: "Payment method" }))
  await user.click(await screen.findByRole("option", { name }))
}

async function removePaymentIfApplied(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  const remove = screen.queryByRole("button", {
    name: new RegExp(`^Remove ${name} payment`),
  })
  if (remove) await user.click(remove)
}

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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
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
  describe("sale outcome recovery", () => {
    const rejection = (code: string, status = 400) =>
      json({ error: { code, message: "Sale rejected" } }, status)

    function recoveryFixture(responses: (() => Promise<Response>)[]) {
      const commands: Record<string, unknown>[] = []
      let date = "2026-09-15"
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (input.endsWith("/api/auth/me"))
            return json({ id: "owner", username: "owner", role: "owner" })
          if (input.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness(date))
          if (input.endsWith("/api/periods/open"))
            return json([
              {
                id: "period",
                name: "September",
                starts_on: "2026-09-01",
                ends_on: "2026-09-30",
              },
            ])
          if (input.endsWith("/api/variants"))
            return json([
              {
                id: "accessory",
                sku: "CASE",
                name: "Case",
                tracking_mode: "quantity",
                is_active: true,
              },
            ])
          if (input.endsWith("/api/services"))
            return json([{ id: "service", name: "Setup", is_active: true }])
          if (input.endsWith("/api/settings"))
            return json({ tax_status: "not_configured" })
          if (input.includes("/api/pricing/resolve"))
            return json({
              price: "50.00",
              source_type: "saved",
              source_label: "Saved price",
            })
          if (input.endsWith("/api/sales") && init?.method === "POST") {
            commands.push(
              JSON.parse(
                typeof init.body === "string" ? init.body : "{}"
              ) as Record<string, unknown>
            )
            const response = responses[commands.length - 1]
            return response
              ? response()
              : json({ id: "sale", doc_number: "SI-REPLAY", party_id: null })
          }
          return json([])
        })
      )
      const queryClient = renderSellWorkspace()
      return {
        queryClient,
        commands,
        changeDate: () => {
          date = "2026-09-16"
        },
      }
    }

    async function prepareReview(
      user: ReturnType<typeof userEvent.setup>,
      itemKind: "service" | "accessory" = "service"
    ) {
      const accessory = itemKind === "accessory"
      await user.click(
        await screen.findByRole("tab", {
          name: accessory ? "Accessory" : "Service",
        })
      )
      await user.click(
        screen.getByRole("combobox", {
          name: accessory ? "Accessory" : "Service",
        })
      )
      await user.click(
        await screen.findByRole("option", {
          name: accessory ? /^Case .*CASE$/ : "Setup",
        })
      )
      await waitFor(() =>
        expect(
          screen.getByLabelText(accessory ? "Unit price (QAR)" : "Fee (QAR)")
        ).toHaveValue("50.00")
      )
      await user.click(
        screen.getByRole("button", {
          name: accessory ? "Add accessory" : "Add service",
        })
      )
      await user.click(
        screen.getByRole("button", { name: "Continue to payment" })
      )
      await openMoreDetails(user)
      await user.click(
        screen.getByRole("combobox", { name: "Accounting period" })
      )
      await user.click(await screen.findByRole("option", { name: "September" }))
      await choosePaymentMethod(user, "Bank transfer")
      await user.clear(screen.getByLabelText("Amount paid"))
      await user.type(screen.getByLabelText("Amount paid"), "50")
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Continue to review" })
        ).toBeEnabled()
      )
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
    }

    it.each([
      [
        "transport",
        async () => {
          throw new TypeError("Lost response")
        },
      ],
      ["server error", async () => rejection("internal", 500)],
      ["unrecognized 400", async () => rejection("unknown_rejection")],
      ["empty 400", async () => new Response(null, { status: 400 })],
      [
        "non-JSON 400",
        async () => new Response("proxy error", { status: 400 }),
      ],
      [
        "idempotency mismatch",
        async () => rejection("idempotency_mismatch", 409),
      ],
      ["unknown conflict", async () => rejection("unexpected_conflict", 409)],
      ["empty success", async () => new Response(null, { status: 204 })],
      ["malformed success", async () => json({ id: "sale" }, 201)],
    ])(
      "freezes %s outcomes and retries the exact original command",
      async (_label, response) => {
        const { commands, changeDate, queryClient } = recoveryFixture([
          response,
        ])
        const user = userEvent.setup()
        await prepareReview(user)
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Complete sale" })
          ).toBeEnabled()
        )
        await user.click(screen.getByRole("button", { name: "Complete sale" }))
        expect(
          await screen.findByText("We couldn’t confirm the sale was saved")
        ).toBeInTheDocument()
        expect(hasRetainedPosting()).toBe(true)
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        await user.click(screen.getByRole("button", { name: "Back" }))
        await user.keyboard("{Escape}")
        expect(
          screen.getByRole("dialog", { name: "Review sale" })
        ).toBeInTheDocument()
        expect(
          screen.queryByRole("button", { name: "Discard" })
        ).not.toBeInTheDocument()
        expect(
          screen.queryByRole("heading", { name: "Sale complete" })
        ).not.toBeInTheDocument()
        const review = screen.getByRole("region", {
          name: "Check before saving",
        })
        expect(within(review).getByText("September")).toBeInTheDocument()
        expect(within(review).getByText("1 × QAR 50.00")).toBeInTheDocument()
        expect(
          within(review).getByText("Payment 1 · Bank transfer")
            .nextElementSibling
        ).toHaveTextContent("QAR 50.00")
        changeDate()
        vi.mocked(previewPromotions).mockResolvedValue({
          discount: "10.00",
          net: "40.00",
          token: "changed-token",
        })
        await act(async () => {
          await queryClient.refetchQueries({ type: "active" })
        })
        await waitFor(() =>
          expect(
            queryClient
              .getQueriesData<{ token: string }>({
                queryKey: businessQueryKey(["promotion-preview"]),
              })
              .some(([, data]) => data?.token === "changed-token")
          ).toBe(true)
        )
        expect(within(review).getByText("1 × QAR 50.00")).toBeInTheDocument()
        expect(within(review).queryByText("QAR 40.00")).not.toBeInTheDocument()
        await user.click(screen.getByRole("button", { name: "Try again" }))
        expect(
          await screen.findByRole("heading", { name: "Sale complete" })
        ).toBeInTheDocument()
        expect(commands).toHaveLength(2)
        expect(commands[1]).toEqual(commands[0])
        expect(screen.getByText("SI-REPLAY is saved")).toBeInTheDocument()
      }
    )

    it.each([
      ["validation", () => rejection("validation_failed")],
      ["stock conflict", () => rejection("conflict", 409)],
      ["closed period", () => rejection("period_closed", 409)],
      ["version conflict", () => rejection("version_conflict", 409)],
      [
        "promotion",
        () =>
          json(
            {
              error: {
                code: "conflict",
                message: "The discounts changed. Review them and try again.",
              },
            },
            409
          ),
      ],
    ])(
      "does not release prior uncertainty after a later %s rejection",
      async (_label, response) => {
        const { commands } = recoveryFixture([
          async () => {
            throw new TypeError("Lost response")
          },
          async () => response(),
        ])
        const user = userEvent.setup()
        await prepareReview(user)
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Complete sale" })
          ).toBeEnabled()
        )
        await user.click(screen.getByRole("button", { name: "Complete sale" }))
        await screen.findByText("We couldn’t confirm the sale was saved")
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Try again" })
          ).toBeEnabled()
        )
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        expect(
          screen.getByText("We couldn’t confirm the sale was saved")
        ).toBeInTheDocument()
        expect(screen.queryByText("Request failed")).not.toBeInTheDocument()
        expect(screen.queryByText(/Sale rejected/)).not.toBeInTheDocument()
        expect(
          screen.queryByText("Promotion changed. Check the total.")
        ).not.toBeInTheDocument()
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await screen.findByRole("heading", { name: "Sale complete" })
        expect(commands).toHaveLength(3)
        expect(commands[1]).toEqual(commands[0])
        expect(commands[2]).toEqual(commands[0])
      }
    )

    it.each(["conflict", "period_closed", "version_conflict"])(
      "releases an initial 409 %s rollback for retained cart correction",
      async (code) => {
        const { commands } = recoveryFixture([
          async () =>
            json(
              { error: { code, message: "insufficient accessory quantity" } },
              409
            ),
        ])
        const user = userEvent.setup()
        await prepareReview(user, "accessory")
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Complete sale" })
          ).toBeEnabled()
        )
        await user.click(screen.getByRole("button", { name: "Complete sale" }))
        await screen.findByText("insufficient accessory quantity")
        expect(
          screen.queryByText("We couldn’t confirm the sale was saved")
        ).not.toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
        await user.click(screen.getByRole("button", { name: "Back" }))
        expect(
          screen.getByRole("button", { name: /^Remove Bank transfer payment/ })
        ).toBeEnabled()
        await user.click(screen.getByRole("button", { name: "Back" }))
        const edit = screen.getByRole("button", { name: "Edit Case" })
        expect(edit).toBeEnabled()
        await user.click(edit)
        const price = screen.getByLabelText("Unit price for Case")
        expect(price).toBeEnabled()
        await user.clear(price)
        await user.type(price, "49")
        expect(price).toHaveValue("49")
        expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled()
        expect(commands).toHaveLength(1)
      }
    )

    it("returns an initially recognized validation rejection to retained editable payment", async () => {
      const { commands } = recoveryFixture([
        async () => rejection("validation_failed"),
      ])
      const user = userEvent.setup()
      await prepareReview(user)
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Complete sale" })
        ).toBeEnabled()
      )
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      await screen.findByText("Sale rejected")
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
      )
      expect(
        screen.queryByText("We couldn’t confirm the sale was saved")
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Back" }))
      expect(
        screen.getByRole("button", { name: /^Remove Bank transfer payment/ })
      ).toBeEnabled()
      await removePaymentIfApplied(user, "Bank transfer")
      await user.clear(screen.getByLabelText("Amount paid"))
      await user.type(screen.getByLabelText("Amount paid"), "49")
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeDisabled()
      expect(commands).toHaveLength(1)
    })

    it("keeps one attempted review and command through pending and unknown presentation changes", async () => {
      const notifications = new Set<() => void>()
      type ViewportListener =
        | EventListenerOrEventListenerObject
        | ((this: MediaQueryList, event: MediaQueryListEvent) => void)
      vi.stubGlobal("matchMedia", (query: string): MediaQueryList => {
        const listeners = new Map<ViewportListener, () => void>()
        const addListener = (listener: ViewportListener | null) => {
          if (!listener || listeners.has(listener)) return
          const notify = () => {
            const event = Object.assign(new Event("change"), {
              matches: mediaQuery.matches,
              media: query,
            })
            if (typeof listener === "function") listener.call(mediaQuery, event)
            else listener.handleEvent(event)
          }
          listeners.set(listener, notify)
          notifications.add(notify)
        }
        const removeListener = (listener: ViewportListener | null) => {
          if (!listener) return
          const notify = listeners.get(listener)
          if (notify) notifications.delete(notify)
          listeners.delete(listener)
        }
        const mediaQuery: MediaQueryList = {
          get matches() {
            return window.innerWidth < 768
          },
          media: query,
          onchange: null,
          addListener,
          removeListener,
          addEventListener: (
            _type: string,
            listener: ViewportListener | null
          ) => addListener(listener),
          removeEventListener: (
            _type: string,
            listener: ViewportListener | null
          ) => removeListener(listener),
          dispatchEvent: () => false,
        }
        return mediaQuery
      })
      const resize = (width: number) =>
        act(() => {
          Object.defineProperty(window, "innerWidth", {
            configurable: true,
            value: width,
          })
          notifications.forEach((notify) => notify())
        })
      resize(1440)
      const pending = deferred<Response>()
      const { commands } = recoveryFixture([() => pending.promise])
      const user = userEvent.setup()
      await prepareReview(user)
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Complete sale" })
        ).toBeEnabled()
      )
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      await waitFor(() => expect(commands).toHaveLength(1))
      resize(390)
      await waitFor(() =>
        expect(
          document.querySelector('[data-slot="drawer-popup"]')
        ).toBeInTheDocument()
      )
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(screen.getByRole("button", { name: /Completing/ })).toBeDisabled()
      expect(
        screen.getByText("Payment 1 · Bank transfer").nextElementSibling
      ).toHaveTextContent("QAR 50.00")
      await act(async () => {
        pending.reject(new TypeError("Lost response"))
      })
      await screen.findByText("We couldn’t confirm the sale was saved")
      resize(1440)
      await waitFor(() =>
        expect(
          document.querySelector('[data-slot="sheet-content"]')
        ).toBeInTheDocument()
      )
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(
        screen.getByText("Payment 1 · Bank transfer").nextElementSibling
      ).toHaveTextContent("QAR 50.00")
      await user.click(screen.getByRole("button", { name: "Try again" }))
      await screen.findByRole("heading", { name: "Sale complete" })
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    })

    it("synchronously ignores duplicate posting dispatches", async () => {
      const pending = deferred<Response>()
      const { commands } = recoveryFixture([() => pending.promise])
      const user = userEvent.setup()
      await prepareReview(user)
      const post = screen.getByRole("button", { name: "Complete sale" })
      act(() => {
        fireEvent.click(post)
        fireEvent.click(post)
      })
      await waitFor(() => expect(commands).toHaveLength(1))
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      pending.resolve(json({ id: "sale", doc_number: "SI-ONCE" }))
      await screen.findByRole("heading", { name: "Sale complete" })
      expect(commands).toHaveLength(1)
    })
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
  await user.click(screen.getByRole("button", { name: "Continue to payment" }))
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
      await user.click(
        screen.getByRole("button", { name: "Continue to payment" })
      )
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

describe("persisted held sales", () => {
  function heldFixture(
    options: {
      holdResponse?: () => Promise<Response>
      saleResponse?: () => Promise<Response>
      casResponse?: () => Promise<Response>
      cashSessions?: import("@/lib/types").CashSessionView[]
      tenderIntent?: import("@/lib/types").PosHeldCartContent["tender_intent"]
    } = {}
  ) {
    const holds: Record<string, unknown>[] = []
    const sales: Record<string, unknown>[] = []
    const updates: Record<string, unknown>[] = []
    let saved: import("@/lib/types").PosHeldCartView | null = null
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/auth/me"))
        return json({ id: "owner", username: "owner", role: "owner" })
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
      if (input.endsWith("/api/cash-sessions"))
        return json(options.cashSessions ?? [])
      if (input.endsWith("/api/services"))
        return json([{ id: "service", name: "Setup", is_active: true }])
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "50.00",
          source_type: "base",
          source_label: "Saved price",
          price_group_id: null,
        })
      if (input.endsWith("/api/settings"))
        return json({ tax_status: "not_configured" })
      if (input.endsWith("/api/pos-held-carts") && init?.method === "POST") {
        const body = JSON.parse(
          typeof init.body === "string" ? init.body : "{}"
        ) as {
          content: import("@/lib/types").PosHeldCartContent
          idempotency_key: string
        }
        holds.push(body)
        saved ??= {
          id: "held",
          status: "open",
          version: 1,
          content: {
            ...body.content,
            ...(options.tenderIntent
              ? { tender_intent: options.tenderIntent }
              : {}),
          },
          party_id: null,
          party_name: null,
          line_count: 1,
          estimated_gross: "50.00",
          created_by_user_id: "owner",
          created_by_name: "Owner",
          updated_by_user_id: "owner",
          created_at: "2026-09-15T10:00:00Z",
          updated_at: "2026-09-15T10:00:00Z",
          consumed_document_id: null,
          consumed_document_number: null,
          consumed_at: null,
          discarded_at: null,
        }
        if (holds.length === 1 && options.holdResponse)
          return options.holdResponse()
        return json(saved, 201)
      }
      if (input.endsWith("/api/pos-held-carts/held")) {
        if (init?.method === "PUT") {
          const body = JSON.parse(
            typeof init.body === "string" ? init.body : "{}"
          ) as {
            expected_version: number
            content: import("@/lib/types").PosHeldCartContent
          }
          updates.push(body)
          if (options.casResponse) return options.casResponse()
          saved = {
            ...saved!,
            version: saved!.version + 1,
            content: body.content,
          }
        }
        return json(saved)
      }
      if (input.endsWith("/api/sales") && init?.method === "POST") {
        sales.push(
          JSON.parse(
            typeof init.body === "string" ? init.body : "{}"
          ) as Record<string, unknown>
        )
        if (options.saleResponse) return options.saleResponse()
        saved = { ...saved!, status: "consumed" }
        return json({ id: "sale", doc_number: "SI-HELD", party_id: null })
      }
      return json([])
    })
    vi.stubGlobal("fetch", fetch)
    vi.mocked(fetchPosHeldCartPage).mockImplementation(async () => ({
      items: saved?.status === "open" ? [saved] : [],
      next_cursor: null,
    }))
    return { holds, sales, updates }
  }
  async function addSetup(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Hold sale" })).toBeEnabled()
    )
  }
  async function holdAndResume(user: ReturnType<typeof userEvent.setup>) {
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: /^Held/ }))
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
  }
  async function reviewHeld(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
    await choosePaymentMethod(user, "Bank transfer")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
  }
  it.each([
    { savedTillId: null, openCount: 1, warning: false },
    { savedTillId: null, openCount: 2, warning: false },
    { savedTillId: "closed", openCount: 1, warning: true },
  ])(
    "resumes cash without a false warning (saved=$savedTillId, open=$openCount)",
    async ({ savedTillId, openCount, warning }) => {
      heldFixture({
        cashSessions: Array.from({ length: openCount }, (_, index) => ({
          id: `till-${index}`,
          status: "open",
          opened_by_user_id: "owner",
          opened_at: "2026-09-14T22:50:00Z",
          closed_at: null,
          opening_cash: `${100 + index}.00`,
          counted_cash: null,
          expected_cash: null,
          variance_amount: null,
          notes: "",
        })),
        tenderIntent: [
          { method: "cash", amount: "50.00", cash_session_id: savedTillId },
        ],
      })
      const user = userEvent.setup()
      renderSellWorkspace("owner")
      await holdAndResume(user)
      await user.click(
        screen.getByRole("button", { name: "Continue to payment" })
      )
      expect(
        Boolean(screen.queryByText(/The saved till is closed or unavailable/))
      ).toBe(warning)
      const till = screen.getByRole("combobox", { name: "Till" })
      if (!savedTillId && openCount === 1) {
        expect(till).toHaveTextContent("Till opened 15 Sept 2026, 01:50")
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Continue to review" })
          ).toBeEnabled()
        )
      } else {
        expect(till).toHaveTextContent("Open till")
        expect(
          screen.getByRole("button", { name: "Continue to review" })
        ).toBeDisabled()
        await user.click(till)
        await user.click(
          await screen.findByRole("option", {
            name: /^Till opened 15 Sept 2026, 01:50( · starting cash QAR 100\.00)?$/,
          })
        )
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Continue to review" })
          ).toBeEnabled()
        )
      }
    }
  )

  it("holds, survives a browser-style remount, resumes and completes once with the acknowledged CAS link", async () => {
    const fixture = heldFixture()
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
    )
    // A fresh React tree/query cache models reload; persisted state lives in the API fixture.
    const { cleanup } = await import("@testing-library/react")
    cleanup()
    renderSellWorkspace("owner")
    await user.click(await screen.findByRole("button", { name: /^Held/ }))
    expect(await screen.findByText("Everyone’s held sales")).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await reviewHeld(user)
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(fixture.holds).toHaveLength(1)
    expect(fixture.updates).toHaveLength(1)
    expect(fixture.updates[0]).toMatchObject({ expected_version: 1 })
    expect(fixture.sales).toHaveLength(1)
    expect(fixture.sales[0]).toMatchObject({
      held_cart_id: "held",
      held_cart_version: 2,
    })
  })
  it("keeps the cart until acknowledgement, locks it during hold, and retries unknown hold identically", async () => {
    const response = deferred<Response>()
    const fixture = heldFixture({ holdResponse: () => response.promise })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled()
    act(() => response.reject(new TypeError("Lost response")))
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
    )
    expect(fixture.holds).toHaveLength(2)
    expect(fixture.holds[1]).toEqual(fixture.holds[0])
  })
  it("asks before replacing a populated sale with a held sale", async () => {
    heldFixture()
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await holdAndResume(user)
    await user.click(screen.getByRole("button", { name: /^Held/ }))
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    expect(
      await screen.findByRole("alertdialog", {
        name: "Replace the current sale?",
      })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep current sale" }))
    expect(
      screen.getByRole("dialog", { name: "Held sales" })
    ).toBeInTheDocument()
  })
  it("keeps the held link and sale request frozen across unknown posting retries", async () => {
    let attempts = 0
    const fixture = heldFixture({
      saleResponse: async () => {
        if (++attempts === 1) throw new TypeError("Lost sale response")
        return json({ id: "sale", doc_number: "SI-HELD", party_id: null })
      },
    })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await holdAndResume(user)
    await reviewHeld(user)
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(fixture.sales).toHaveLength(2)
    expect(fixture.sales[1]).toEqual(fixture.sales[0])
    expect(fixture.sales[0]).toMatchObject({
      held_cart_id: "held",
      held_cart_version: 2,
    })
  })
  it("requires Reload after a held-cart conflict", async () => {
    const fixture = heldFixture({
      saleResponse: async () =>
        json(
          { error: { code: "pos_held_cart_changed", message: "changed" } },
          409
        ),
    })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await holdAndResume(user)
    await reviewHeld(user)
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    expect(await screen.findByRole("button", { name: "Reload" })).toBeEnabled()
    expect(
      screen.queryByText("We couldn’t confirm the sale was saved")
    ).not.toBeInTheDocument()
    expect(fixture.sales).toHaveLength(1)
  })
})
