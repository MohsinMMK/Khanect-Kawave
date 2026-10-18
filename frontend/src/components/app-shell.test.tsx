import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  notFound,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useSyncExternalStore } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { AppDirectionProvider } from "@/lib/direction-context"
import type { AuthUser, RetailCapabilities, Role } from "@/lib/types"
import { useNewSale } from "@/features/sell/use-new-sale"

import { AppShell } from "./app-shell"
import { SidebarTrigger } from "./ui/sidebar"

const authMock = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    user: {
      id: "1",
      username: "till",
      role: "cashier",
    } as AuthUser | null,
    /** True while the session is first being read. */
    loading: false,
    logout: vi.fn().mockResolvedValue(undefined),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    notify: () => listeners.forEach((listener) => listener()),
  }
})

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: useSyncExternalStore(authMock.subscribe, () => authMock.user),
    isLoading: useSyncExternalStore(authMock.subscribe, () => authMock.loading),
    isError: false,
    login: vi.fn(),
    logout: authMock.logout,
  }),
}))

const capabilitiesMock = vi.hoisted(() => ({
  value: {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
  } as RetailCapabilities,
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchOpenPeriods: async () => [],
  fetchParties: async () => [],
  fetchVariants: async () => [],
  fetchServices: async () => [],
  fetchCashSessions: async () => [],
  fetchSellBootstrap: async () => ({
    customers: [],
    variants: [],
    services: [],
    open_periods: [],
    cash_sessions: [],
  }),
  fetchSettings: () =>
    Promise.resolve({ capabilities: capabilitiesMock.value }),
}))

const consoleIdentity: NonNullable<AuthUser["identity"]> = {
  kind: "managed",
  email: "owner@example.test",
  email_verified: true,
  display_name: "Owner",
  console: true,
}

const cashier: AuthUser = {
  id: "1",
  username: "till",
  role: "cashier",
}

function setViewport(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  })
  window.matchMedia = ((query: string) => {
    const maxWidth = query.match(/max-width:\s*(\d+)px/)
    const matches = maxWidth
      ? width <= Number(maxWidth[1])
      : query.includes("prefers-color-scheme: dark")
        ? false
        : false
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    } as MediaQueryList
  }) as typeof window.matchMedia
}

function PrivateWorkspaceControls() {
  const { openSale } = useNewSale()
  return (
    <>
      <SidebarTrigger aria-label="Money sidebar control" />
      <button type="button" onClick={() => openSale()}>
        Private sale control
      </button>
    </>
  )
}

function renderShell({
  role = "cashier",
  path = "/",
  user = true,
  username,
  productOwner = false,
  moneySidebar = false,
  loginBeforeLoad,
  moneyBeforeLoad,
}: {
  role?: Role
  path?: string
  user?: boolean
  username?: string
  /** Signs in as the product owner, who has the Console. */
  productOwner?: boolean
  moneySidebar?: boolean
  loginBeforeLoad?: () => Promise<void>
  moneyBeforeLoad?: () => Promise<void>
} = {}) {
  authMock.user = user
    ? {
        ...cashier,
        role,
        username: username ?? (role === "cashier" ? "till" : role),
        ...(productOwner ? { identity: consoleIdentity } : {}),
      }
    : null
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AppDirectionProvider>
            <AppShell>
              <Outlet />
            </AppShell>
          </AppDirectionProvider>
        </ThemeProvider>
      </QueryClientProvider>
    ),
    notFoundComponent: () => <p>Page not found body</p>,
  })
  const page = (label: string) => () => <p>{label}</p>
  // Like `routes/console.tsx`: only the product owner finds the Console.
  const consoleRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/console",
    beforeLoad: () => {
      if (authMock.user?.identity?.console !== true) throw notFound()
    },
    component: page("Console body"),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <>
        <p>Home body</p>
        <Link to="/invoices">Start sale from home</Link>
      </>
    ),
  })
  const sellRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/sell",
    component: () => (
      <>
        <p>Sell body</p>
        <Link to="/documents/$documentId" params={{ documentId: "sale-1" }}>
          Open invoice
        </Link>
      </>
    ),
  })
  const salesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices",
    component: () => (
      <>
        <p>Invoices body</p>
        <Link to="/documents/$documentId" params={{ documentId: "sale-1" }}>
          Open invoice
        </Link>
      </>
    ),
  })
  const salesPlanningRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes",
    component: page("Quotes body"),
  })
  const newQuoteRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes/new",
    component: page("New quote body"),
  })
  const newInvoiceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/new",
    component: page("New invoice body"),
  })
  const invoiceDraftRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/drafts/$draftId",
    component: page("Invoice draft body"),
  })
  const quoteRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes/$workId",
    component: page("Quote record body"),
  })
  const warrantiesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/warranties",
    component: page("Warranties body"),
  })
  const moneyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/money",
    beforeLoad: moneyBeforeLoad,
    component: () => (
      <>
        <p>Money body</p>
        {moneySidebar ? <PrivateWorkspaceControls /> : null}
      </>
    ),
  })
  const accountingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/accounting",
    component: page("Accounting body"),
  })
  const reportsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/reports",
    component: () => (
      <>
        <p>Reports body</p>
        <Link to="/documents/$documentId" params={{ documentId: "report-1" }}>
          Open document from reports
        </Link>
      </>
    ),
  })
  const devicesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/devices",
    component: page("Devices list"),
  })
  const catalogRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/catalog",
    validateSearch: (
      search: Record<string, unknown>
    ): { create?: boolean } => ({
      create: search.create === true ? true : undefined,
    }),
    component: page("Catalog body"),
  })
  const stockMovementsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stock-movements",
    component: page("Stock movements body"),
  })
  const stocktakesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stocktakes",
    validateSearch: (
      search: Record<string, unknown>
    ): { create?: boolean } => ({
      create: search.create === true ? true : undefined,
    }),
    component: page("Stocktakes body"),
  })
  const adjustmentsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/adjustments",
    validateSearch: (
      search: Record<string, unknown>
    ): { create?: boolean } => ({
      create: search.create === true ? true : undefined,
    }),
    component: page("Adjustments body"),
  })
  const transfersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/transfers",
    component: page("Transfers body"),
  })
  const lotsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/lots",
    component: page("Lots body"),
  })
  const partyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/parties/$partyId",
    component: page("Party body"),
  })
  const purchasesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/purchases",
    validateSearch: (
      search: Record<string, unknown>
    ): { create?: boolean } => ({
      create: search.create === true ? true : undefined,
    }),
    component: page("Purchases body"),
  })
  const purchaseOrdersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/purchase-orders",
    validateSearch: (
      search: Record<string, unknown>
    ): { create?: boolean } => ({
      create: search.create === true ? true : undefined,
    }),
    component: page("Purchase orders body"),
  })
  const tradeInsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/trade-ins",
    component: page("Trade-in body"),
  })
  const deviceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/devices/$deviceId",
    component: page("Device detail"),
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: page("Document body"),
  })
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    beforeLoad: loginBeforeLoad,
    component: page("Login body"),
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    component: page("Settings body"),
  })
  const settingsSectionRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    component: function SettingsSectionBody() {
      const { section } = settingsSectionRoute.useParams()
      return <p>{section} settings page</p>
    },
  })
  const history = createMemoryHistory({ initialEntries: [path] })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      indexRoute,
      partyRoute,
      sellRoute,
      salesRoute,
      salesPlanningRoute,
      newQuoteRoute,
      quoteRoute,
      newInvoiceRoute,
      invoiceDraftRoute,
      warrantiesRoute,
      moneyRoute,
      accountingRoute,
      reportsRoute,
      devicesRoute,
      catalogRoute,
      stockMovementsRoute,
      stocktakesRoute,
      adjustmentsRoute,
      transfersRoute,
      lotsRoute,
      purchasesRoute,
      purchaseOrdersRoute,
      tradeInsRoute,
      deviceRoute,
      documentRoute,
      loginRoute,
      settingsRoute,
      settingsSectionRoute,
      consoleRoute,
    ]),
    history,
  })
  return { ...render(<RouterProvider router={router} />), history, router }
}

afterEach(() => {
  vi.unstubAllGlobals()
  authMock.user = cashier
  authMock.loading = false
  authMock.logout.mockClear()
  capabilitiesMock.value = {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
  }
  setViewport(1024)
  window.localStorage.clear()
  document.documentElement.dir = "ltr"
})

describe("AppShell role nav", () => {
  it("hands the phone drawer to the palette immediately and restores page toggle focus", async () => {
    setViewport(390)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    if (typeof Element.prototype.scrollIntoView !== "function") {
      Element.prototype.scrollIntoView = () => undefined
    }
    const user = userEvent.setup()
    renderShell()
    const pageToggle = await screen.findByRole("button", {
      name: "Toggle Sidebar",
    })
    await user.click(pageToggle)
    const sidebar = await screen.findByRole("dialog", { name: "Sidebar" })
    await user.click(
      within(sidebar).getByRole("button", { name: /Search & actions/ })
    )
    // No animation-complete timer: the same click closes the sheet and opens the palette.
    expect(sidebar).not.toHaveAttribute("data-open")
    const input = screen.getByPlaceholderText("Search…")
    expect(
      screen.getByRole("dialog", { name: "Search & actions" })
    ).toHaveAttribute("data-open")
    await waitFor(() => expect(input).toHaveFocus())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(pageToggle).toHaveFocus())
  })

  it("hides disabled device-only workflows for general retail", async () => {
    capabilitiesMock.value = {
      device_identity: false,
      trade_ins: false,
      warranties: false,
      immediate_services: true,
      delivery: false,
    }
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner" })

    await user.click(await screen.findByRole("button", { name: "Inventory" }))
    await waitFor(() => {
      expect(
        screen.queryByRole("link", { name: "Devices" })
      ).not.toBeInTheDocument()
    })
    expect(screen.getByRole("link", { name: "Catalog" })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Purchasing" }))
    expect(
      screen.queryByRole("link", { name: "Trade-ins" })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Sales" }))
    expect(
      screen.queryByRole("link", { name: "Warranties" })
    ).not.toBeInTheDocument()
  })

  it("shows cashier workspaces and hides books-only options", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "cashier" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    for (const name of [
      "Home",
      "Sales",
      "Purchasing",
      "Inventory",
      "Money",
      "Settings",
    ]) {
      expect(within(rail).getByRole("button", { name })).toBeInTheDocument()
    }
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument()

    await user.click(within(rail).getByRole("button", { name: "Sales" }))
    expect(screen.getByRole("link", { name: "Invoices" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Quotes" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Customers" })).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Checks" })
    ).not.toBeInTheDocument()

    // Cashiers see Suppliers but no purchases and no purchase action.
    await user.click(within(rail).getByRole("button", { name: "Purchasing" }))
    expect(screen.getByRole("link", { name: "Suppliers" })).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Purchases" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "New purchase" })
    ).not.toBeInTheDocument()

    await user.click(within(rail).getByRole("button", { name: "Inventory" }))
    expect(screen.getByRole("link", { name: "Catalog" })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Stock" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add item" })
    ).not.toBeInTheDocument()

    await user.click(within(rail).getByRole("button", { name: "Money" }))
    expect(
      screen.getByRole("link", { name: "Cash & payments" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Reports" })).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Accounting" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Record payment" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Settings" }))
    const settingsPanel = screen.getByRole("navigation", { name: "Settings" })
    expect(
      within(settingsPanel).getByRole("link", { name: "Appearance" })
    ).toHaveAttribute("href", "/settings/appearance")
    expect(
      within(settingsPanel).queryByRole("link", { name: "Shop profile" })
    ).not.toBeInTheDocument()
  })

  it("groups every owner workspace under its rail section", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    const railButtons = within(rail).getAllByRole("button")
    expect(
      railButtons.map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Home", "Sales", "Purchasing", "Inventory", "Money", "Settings"])

    const sections = [
      {
        name: "Sales",
        action: "New sale",
        links: [
          ["Invoices", "/invoices"],
          ["Quotes", "/quotes"],
          ["Warranties", "/warranties"],
          ["Customers", "/customers"],
          ["Drafts", "/invoices?view=drafts"],
        ],
      },
      {
        name: "Purchasing",
        action: "New purchase",
        links: [
          ["Purchases", "/purchases"],
          ["Purchase orders", "/purchase-orders"],
          ["Trade-ins", "/trade-ins"],
          ["Suppliers", "/suppliers"],
        ],
      },
      {
        name: "Inventory",
        action: "Add item",
        links: [
          ["Catalog", "/catalog"],
          ["Devices", "/devices"],
          ["Stock counts", "/stocktakes"],
        ],
      },
      {
        name: "Money",
        action: "Record payment",
        links: [
          ["Cash & payments", "/money"],
          ["Accounting", "/accounting"],
          ["Reports", "/reports"],
        ],
      },
    ] as const

    for (const section of sections) {
      const button = within(rail).getByRole("button", { name: section.name })
      await user.click(button)
      expect(button).toHaveAttribute("aria-pressed", "true")
      const panel = screen.getByRole("navigation", { name: section.name })
      for (const [name, href] of section.links) {
        expect(within(panel).getByRole("link", { name })).toHaveAttribute(
          "href",
          href
        )
      }
      expect(
        screen.getByRole("button", { name: section.action })
      ).toBeInTheDocument()
      for (const other of sections.filter(
        (candidate) => candidate.name !== section.name
      )) {
        expect(
          within(rail).getByRole("button", { name: other.name })
        ).toHaveAttribute("aria-pressed", "false")
      }
    }

    // Stock folds the less used Inventory pages away.
    await user.click(within(rail).getByRole("button", { name: "Inventory" }))
    expect(
      screen.queryByRole("link", { name: "Stock history" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Stock" }))
    for (const [name, href] of [
      ["Stock history", "/stock-movements"],
      ["Stock corrections", "/adjustments"],
      ["Transfers", "/transfers"],
      ["Batches & expiry", "/lots"],
    ]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href)
    }

    // On a Stock page the fold starts open but still closes.
    await user.click(screen.getByRole("link", { name: "Stock history" }))
    expect(await screen.findByText("Stock movements body")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Stock" }))
    expect(
      screen.queryByRole("link", { name: "Stock history" })
    ).not.toBeInTheDocument()
  })

  it("shows accountant purchases and accounting", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "accountant" })
    await user.click(await screen.findByRole("button", { name: "Purchasing" }))
    expect(screen.getByRole("link", { name: "Purchases" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Money" }))
    expect(screen.getByRole("link", { name: "Accounting" })).toBeInTheDocument()
  })
})

describe("AppShell active nested routes", () => {
  it("shows Inventory and marks Devices current on nested device path", async () => {
    setViewport(1024)
    renderShell({ path: "/devices/dev-1" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    expect(
      within(rail).getByRole("button", { name: "Inventory" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(within(rail).getByRole("button", { name: "Home" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    expect(
      await screen.findByRole("link", { name: "Devices" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      screen.queryByRole("link", { name: "Invoices" })
    ).not.toBeInTheDocument()
  })
})

describe("AppShell rail and panel", () => {
  it("switches panels from the rail and follows the current page", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ path: "/invoices" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    const sales = within(rail).getByRole("button", { name: "Sales" })
    const inventory = within(rail).getByRole("button", { name: "Inventory" })
    expect(sales).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("link", { name: "Invoices" })).toHaveAttribute(
      "aria-current",
      "page"
    )

    await user.click(inventory)
    expect(inventory).toHaveAttribute("aria-pressed", "true")
    expect(sales).toHaveAttribute("aria-pressed", "false")
    expect(
      screen.queryByRole("link", { name: "Invoices" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: "Devices" }))
    expect(await screen.findByText("Devices list")).toBeInTheDocument()
    expect(inventory).toHaveAttribute("aria-pressed", "true")
  })

  it("returns to the page's panel after browser Back and Forward", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/invoices" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    await user.click(within(rail).getByRole("button", { name: "Money" }))
    await user.click(screen.getByRole("link", { name: "Reports" }))
    expect(await screen.findByText("Reports body")).toBeInTheDocument()

    await act(async () => history.back())
    expect(await screen.findByText("Invoices body")).toBeInTheDocument()
    expect(within(rail).getByRole("button", { name: "Sales" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await act(async () => history.forward())
    expect(await screen.findByText("Reports body")).toBeInTheDocument()
    expect(within(rail).getByRole("button", { name: "Money" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("keeps the opening panel on a document page", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ path: "/invoices" })
    await user.click(await screen.findByRole("link", { name: "Open invoice" }))
    expect(await screen.findByText("Document body")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Sales" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("link", { name: "Invoices" })).toBeInTheDocument()
  })

  it("opens Home from the rail", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/invoices" })
    await user.click(await screen.findByRole("button", { name: "Home" }))
    expect(await screen.findByText("Home body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/")
    expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText("Pinned")).toBeInTheDocument()
  })

  it("starts each section's main task from its panel", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })

    await user.click(within(rail).getByRole("button", { name: "Purchasing" }))
    await user.click(screen.getByRole("button", { name: "New purchase" }))
    await waitFor(() => expect(history.location.pathname).toBe("/purchases"))
    expect(history.location.search).toContain("create=true")

    await user.click(within(rail).getByRole("button", { name: "Inventory" }))
    await user.click(screen.getByRole("button", { name: "Add item" }))
    await waitFor(() => expect(history.location.pathname).toBe("/catalog"))
    expect(history.location.search).toContain("create=true")

    await user.click(within(rail).getByRole("button", { name: "Money" }))
    await user.click(screen.getByRole("button", { name: "Record payment" }))
    await waitFor(() => expect(history.location.pathname).toBe("/money"))
    expect(history.location.search).toContain("customer-payment")
  })

  it("pins a page to Home and unpins it", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    await user.click(await screen.findByRole("button", { name: "Pin Quotes" }))
    expect(
      screen.getByRole("button", { name: "Unpin Quotes" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Home" }))
    expect(await screen.findByText("Home body")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Quotes" })).toHaveAttribute(
      "href",
      "/quotes"
    )
    await user.click(screen.getByRole("button", { name: "Unpin Quotes" }))
    expect(
      screen.queryByRole("link", { name: "Quotes" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Pin a page or customer to keep it here.")
    ).toBeInTheDocument()
  })

  it("moves pinned pages to the top in pin order, apart from Stock", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/catalog" })
    const panel = await screen.findByRole("navigation", { name: "Inventory" })
    const groupLinks = (label: string) => {
      const group = within(panel)
        .getByText(label, { selector: '[data-slot="sidebar-group-label"]' })
        .closest('[data-slot="sidebar-group"]') as HTMLElement
      return within(group)
        .getAllByRole("link")
        .map((link) => link.textContent)
    }

    await user.click(within(panel).getByRole("button", { name: "Pin Devices" }))
    await user.click(within(panel).getByRole("button", { name: "Pin Catalog" }))
    await user.click(within(panel).getByRole("button", { name: "Stock" }))
    await user.click(
      within(panel).getByRole("button", { name: "Pin Transfers" })
    )

    expect(groupLinks("Pinned")).toEqual(["Devices", "Catalog"])
    expect(groupLinks("Pinned stock")).toEqual(["Transfers"])
    expect(groupLinks("Pages")).toEqual(["Stock counts"])
    expect(
      within(panel).getAllByRole("link", { name: "Devices" })
    ).toHaveLength(1)
    expect(
      within(panel).getAllByRole("link", { name: "Transfers" })
    ).toHaveLength(1)

    // Unpinning closes the gap and returns the page to its list.
    await user.click(
      within(panel).getByRole("button", { name: "Unpin Devices" })
    )
    expect(groupLinks("Pinned")).toEqual(["Catalog"])
    expect(groupLinks("Pages")).toEqual(["Devices", "Stock counts"])
  })

  it("marks Drafts, not Invoices, current on the Drafts view", async () => {
    setViewport(1024)
    renderShell({ role: "owner", path: "/invoices?view=drafts" })
    const panel = await screen.findByRole("navigation", { name: "Sales" })
    expect(within(panel).getByRole("link", { name: "Drafts" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(
      within(panel).getByRole("link", { name: "Invoices" })
    ).not.toHaveAttribute("aria-current")
  })

  it("shows a customer profile under Sales with Customers current", async () => {
    setViewport(1024)
    renderShell({ role: "owner", path: "/parties/p1?from=customer" })
    expect(await screen.findByText("Party body")).toBeInTheDocument()
    const panel = screen.getByRole("navigation", { name: "Sales" })
    expect(
      within(panel).getByRole("link", { name: "Customers" })
    ).toHaveAttribute("aria-current", "page")
  })

  it("opens Profile with the Settings panel when Settings is chosen on the rail", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "cashier", path: "/invoices" })
    await user.click(await screen.findByRole("button", { name: "Settings" }))
    expect(await screen.findByText("profile settings page")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/settings/profile")
    const panel = screen.getByRole("navigation", { name: "Settings" })
    expect(
      within(panel).getByRole("link", { name: "Profile" })
    ).toHaveAttribute("aria-current", "page")

    // Choosing Settings again while a Settings page is open keeps that page.
    await user.click(within(panel).getByRole("link", { name: "Appearance" }))
    expect(
      await screen.findByText("appearance settings page")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Settings" }))
    expect(history.location.pathname).toBe("/settings/appearance")
  })

  it("keeps the phone sheet on the Settings list instead of leaving the page", async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "cashier", path: "/invoices" })
    await user.click(
      await screen.findByRole("button", { name: "Toggle Sidebar" })
    )
    const sidebar = await screen.findByRole("dialog", { name: "Sidebar" })
    await user.click(within(sidebar).getByRole("button", { name: "Settings" }))
    expect(history.location.pathname).toBe("/invoices")
    expect(sidebar).toHaveAttribute("data-open")
    const panel = within(sidebar).getByRole("navigation", { name: "Settings" })
    await user.click(within(panel).getByRole("link", { name: "Profile" }))
    expect(await screen.findByText("profile settings page")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/settings/profile")
  })

  it("opens a Settings section from the Settings panel", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner", path: "/invoices" })
    await user.click(await screen.findByRole("button", { name: "Settings" }))
    const panel = screen.getByRole("navigation", { name: "Settings" })
    await user.click(
      within(panel).getByRole("link", { name: "Invoices & quotes" })
    )
    expect(
      await screen.findByText("documents settings page")
    ).toBeInTheDocument()
    expect(history.location.pathname).toBe("/settings/documents")
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull()
    // The panel stays on Settings and marks the open page.
    expect(
      within(screen.getByRole("navigation", { name: "Settings" })).getByRole(
        "link",
        { name: "Invoices & quotes" }
      )
    ).toHaveAttribute("aria-current", "page")
  })
})

describe("AppShell desktop collapse", () => {
  it("keeps theme and help in the account menu, not the rail", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", username: "testowner" })

    expect(
      await screen.findByRole("button", { name: "Account menu for testowner" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Help and shortcuts" })
    ).toBeNull()
    await user.click(
      screen.getByRole("button", { name: "Account menu for testowner" })
    )
    // Light and Dark show directly, with no Appearance step.
    expect(screen.queryByRole("button", { name: /^Appearance/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    await user.click(screen.getByRole("button", { name: "Dark" }))
    expect(document.documentElement).toHaveClass("dark")
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    const help = screen.getByRole("button", { name: "Help & shortcuts" })
    expect(help).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Getting started" })).toBeNull()
    await user.click(help)
    expect(help).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: /Toggle sidebar/ })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Appearance settings" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Getting started" }))
    expect(
      await screen.findByRole("dialog", { name: "Getting started" })
    ).toBeVisible()
  })

  it("signs out through the account menu, which has no Settings row", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner", username: "testowner" })
    const account = await screen.findByRole("button", {
      name: "Account menu for testowner",
    })

    await user.click(account)
    await user.click(screen.getByRole("button", { name: "Help & shortcuts" }))
    const menu = screen.getByRole("dialog")
    // Settings lives on the rail; language lives in Settings › Appearance.
    expect(within(menu).queryByRole("button", { name: "Settings" })).toBeNull()
    expect(within(menu).queryByRole("switch")).toBeNull()
    await user.click(account)
    await user.click(account)
    expect(
      screen.getByRole("button", { name: "Help & shortcuts" })
    ).toHaveAttribute("aria-expanded", "false")
    await user.click(screen.getByRole("button", { name: "Sign out" }))
    await waitFor(() => {
      expect(authMock.logout).toHaveBeenCalledOnce()
      expect(history.location.pathname).toBe("/login")
    })
  })

  it("shows the product owner a Console row with the number of shops waiting", async () => {
    setViewport(1024)
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ waiting: 2 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)
    const user = userEvent.setup()
    renderShell({ role: "owner", username: "testowner" })
    const account = await screen.findByRole("button", {
      name: "Account menu for testowner",
    })
    // Nobody else's session reaches the Console endpoints.
    await user.click(account)
    expect(screen.queryByRole("link", { name: /^Console/ })).toBeNull()
    const consoleCalls = () =>
      fetchMock.mock.calls.filter(
        ([url]) => typeof url === "string" && url.includes("/api/console")
      )
    expect(consoleCalls()).toHaveLength(0)
    await user.click(account)

    act(() => {
      authMock.user = {
        ...(authMock.user as AuthUser),
        identity: consoleIdentity,
      }
      authMock.notify()
    })
    // The shell reads the count without the menu being opened, and the
    // closed trigger carries a calm cue.
    const cued = await screen.findByRole("button", {
      name: "Account menu for testowner, 2 waiting for approval",
    })
    expect(consoleCalls()).toHaveLength(1)
    expect(cued.querySelector('[data-slot="avatar-badge"]')).toBeInTheDocument()

    await user.click(cued)
    const row = await screen.findByRole("link", {
      name: "Console, 2 waiting",
    })
    expect(row).toHaveAttribute("href", "/console")
    expect(within(row).getByText("2")).toBeInTheDocument()
    // Opening the menu reads the shell's count; it sends nothing new.
    expect(consoleCalls()).toHaveLength(1)
  })

  it("shows no cue on the account menu when nobody is waiting", async () => {
    setViewport(1024)
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ waiting: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)
    renderShell({ role: "owner", username: "testowner", productOwner: true })
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url]) => typeof url === "string" && url.includes("/api/console")
        )
      ).toBe(true)
    )
    const account = screen.getByRole("button", {
      name: "Account menu for testowner",
    })
    expect(
      account.querySelector('[data-slot="avatar-badge"]')
    ).not.toBeInTheDocument()
  })

  it("opens the Console on its own page for the product owner", async () => {
    setViewport(1024)
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ waiting: 0 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      )
    )
    renderShell({
      role: "owner",
      username: "testowner",
      productOwner: true,
      path: "/console",
    })
    expect(await screen.findByText("Console body")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Account menu for testowner/ })
    ).toBeNull()
    expect(screen.queryByRole("navigation")).toBeNull()
  })

  it("waits for the session on a plain page before opening the Console", async () => {
    setViewport(1024)
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ waiting: 0 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      )
    )
    authMock.loading = true
    const { router } = renderShell({ user: false, path: "/console" })
    const main = await screen.findByRole("main")
    expect(
      within(main).getByRole("status", { name: "Opening the Console" })
    ).toBeInTheDocument()
    // Neither the signed-out header nor the shop shell shows meanwhile.
    expect(screen.queryByText("Khanect Kawave")).toBeNull()
    expect(screen.queryByText("Checking access")).toBeNull()
    expect(screen.queryByRole("navigation")).toBeNull()

    await act(async () => {
      authMock.user = {
        ...cashier,
        role: "owner",
        username: "testowner",
        identity: consoleIdentity,
      }
      authMock.loading = false
      authMock.notify()
      await router.invalidate()
    })
    expect(await screen.findByText("Console body")).toBeInTheDocument()
    expect(
      screen.queryByRole("status", { name: "Opening the Console" })
    ).toBeNull()
    expect(screen.queryByText("Khanect Kawave")).toBeNull()
    expect(screen.queryByRole("navigation")).toBeNull()
  })

  it("keeps the normal shell and says not found on /console for anyone else", async () => {
    setViewport(1024)
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ waiting: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)
    renderShell({ role: "owner", username: "testowner", path: "/console" })
    expect(await screen.findByText("Page not found body")).toBeInTheDocument()
    expect(screen.queryByText("Console body")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Account menu for testowner" })
    ).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        ([url]) => typeof url === "string" && url.includes("/api/console")
      )
    ).toBe(false)
  })

  it("opens the Appearance section from the help menu", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner" })
    await user.click(
      await screen.findByRole("button", { name: "Account menu for owner" })
    )
    await user.click(screen.getByRole("button", { name: "Help & shortcuts" }))
    await user.click(
      screen.getByRole("button", { name: "Appearance settings" })
    )
    expect(
      await screen.findByText("appearance settings page")
    ).toBeInTheDocument()
    expect(history.location.pathname).toBe("/settings/appearance")
  })

  it("uses the device preference as the desktop starting state", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        theme: "system",
        language: "en",
        density: "comfortable",
        textSize: "default",
        motion: "system",
        sidebar: "collapsed",
      })
    )
    renderShell()
    await screen.findByRole("button", { name: "Sales" })
    expect(document.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
      "data-state",
      "collapsed"
    )
  })

  it("marks the current section in icon-only mode", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        theme: "system",
        language: "en",
        density: "comfortable",
        textSize: "default",
        motion: "system",
        sidebar: "collapsed",
      })
    )
    renderShell({ path: "/invoices" })
    const sales = await screen.findByRole("button", { name: "Sales" })

    expect(document.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
      "data-state",
      "collapsed"
    )
    expect(sales).toHaveAttribute("aria-pressed", "false")
    expect(sales).toHaveAttribute("data-active")
  })

  it("expands the icon rail when opening a section", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        theme: "system",
        language: "en",
        density: "comfortable",
        textSize: "default",
        motion: "system",
        sidebar: "collapsed",
      })
    )
    const user = userEvent.setup()
    renderShell()
    const sales = await screen.findByRole("button", { name: "Sales" })
    expect(document.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
      "data-state",
      "collapsed"
    )

    await user.click(sales)
    await waitFor(() => {
      expect(document.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
        "data-state",
        "expanded"
      )
    })
    expect(sales).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("link", { name: "Invoices" })).toBeVisible()
  })

  it("keeps the panel toggle at the top of the rail in both modes", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell()
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    const sidebar = document.querySelector('[data-slot="sidebar"]')
    const trigger = rail.parentElement?.querySelector(
      '[data-sidebar="trigger"]'
    ) as HTMLElement
    expect(trigger).toBeVisible()
    expect(
      trigger.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      within(screen.getByRole("main")).getByRole("button", {
        name: "Toggle Sidebar",
      })
    ).toHaveClass("md:hidden")
    expect(sidebar).toHaveAttribute("data-state", "expanded")
    await user.click(trigger)
    await waitFor(() => {
      expect(sidebar).toHaveAttribute("data-state", "collapsed")
    })
    expect(sidebar).toHaveAttribute("data-collapsible", "icon")
    expect(
      screen.getByRole("button", { name: "Account menu for till" })
    ).toBeVisible()
    expect(trigger).toBeVisible()
    await user.click(trigger)
    expect(sidebar).toHaveAttribute("data-state", "expanded")
  })

  it("turns right-to-left and translates the shell in Arabic", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
    )
    const user = userEvent.setup()
    renderShell()
    const rail = await screen.findByRole("navigation", { name: "الأقسام" })
    expect(
      within(rail).getByRole("button", { name: "المبيعات" })
    ).toBeInTheDocument()
    expect(document.documentElement.lang).toBe("ar")
    expect(
      screen.getByRole("button", { name: "قائمة حساب till" })
    ).toBeInTheDocument()

    const sidebar = document.querySelector('[data-slot="sidebar"]')
    const trigger = rail.parentElement?.querySelector(
      '[data-sidebar="trigger"]'
    ) as HTMLElement
    expect(document.documentElement.dir).toBe("rtl")
    expect(sidebar).toHaveAttribute("data-side", "right")
    await user.click(trigger)
    expect(sidebar).toHaveAttribute("data-state", "collapsed")
  })

  it("toggles from official keyboard shortcut", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell()
    await screen.findByRole("button", { name: "Sales" })
    await user.keyboard("{Control>}b{/Control}")
    await waitFor(() => {
      expect(document.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
        "data-state",
        "collapsed"
      )
    })
  })
})

describe("AppShell mobile drawer", () => {
  it("opens from the page toggle and closes from the sidebar toggle", async () => {
    setViewport(375)
    const user = userEvent.setup()
    renderShell()
    const pageTrigger = await screen.findByRole("button", {
      name: "Toggle Sidebar",
    })
    expect(screen.getByRole("main")).toContainElement(pageTrigger)

    await user.click(pageTrigger)
    const dialog = await screen.findByRole("dialog")
    const sidebarTrigger = dialog.querySelector(
      '[data-sidebar="trigger"]'
    ) as HTMLElement
    await user.click(sidebarTrigger)
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    })

    await user.click(pageTrigger)
    expect(await screen.findByRole("dialog")).toBeVisible()
  })

  it("closes after navigating through a nested child", async () => {
    setViewport(375)
    const user = userEvent.setup()
    renderShell()
    const trigger = await screen.findByRole("button", {
      name: "Toggle Sidebar",
    })
    await user.click(trigger)
    const dialog = await screen.findByRole("dialog")
    const sales = within(dialog).getByRole("button", { name: "Sales" })
    expect(sales).toHaveAttribute("aria-pressed", "false")
    await user.click(sales)
    expect(sales).toHaveAttribute("aria-pressed", "true")
    const newSale = within(dialog).getByRole("link", {
      name: "Invoices",
    })
    expect(newSale).toBeVisible()
    await user.click(newSale)
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    })
    expect(screen.getByText("Invoices body")).toBeInTheDocument()
  })

  it("closes on Escape", async () => {
    setViewport(375)
    const user = userEvent.setup()
    renderShell()
    await user.click(
      await screen.findByRole("button", { name: "Toggle Sidebar" })
    )
    const dialog = await screen.findByRole("dialog")
    dialog.focus()
    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    })
  })
})

describe("AppShell permission pages mobile sidebar", () => {
  it.each([
    ["cashier", "/purchases"],
    ["cashier", "/purchase-orders"],
    ["cashier", "/stock-movements"],
    ["cashier", "/stocktakes"],
    ["cashier", "/transfers"],
    ["cashier", "/adjustments"],
    ["accountant", "/adjustments"],
  ] as const)(
    "keeps phone sidebar access for %s on the restricted %s page",
    async (role, path) => {
      setViewport(390)
      const user = userEvent.setup()
      renderShell({ role, path })

      const sidebarTrigger = within(await screen.findByRole("main")).getByRole(
        "button",
        { name: "Toggle Sidebar" }
      )
      expect(sidebarTrigger).not.toHaveClass("max-md:hidden")

      await user.click(sidebarTrigger)
      expect(await screen.findByRole("dialog")).toBeVisible()
    }
  )

  it.each([
    ["owner", "/purchases"],
    ["accountant", "/stocktakes"],
    ["owner", "/adjustments"],
  ] as const)(
    "leaves the fallback hidden when %s has the page header at %s",
    async (role, path) => {
      setViewport(390)
      renderShell({ role, path })

      const sidebarTrigger = within(await screen.findByRole("main")).getByRole(
        "button",
        { name: "Toggle Sidebar" }
      )
      expect(sidebarTrigger).toHaveClass("max-md:hidden")
    }
  )
})

describe("AppShell Purchasing mobile dock", () => {
  it("shows only on an accessible Purchasing page and navigates between its pages", async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner", path: "/purchases" })
    const dock = await screen.findByRole("navigation", {
      name: "Purchasing pages",
    })
    expect(
      within(dock).getByRole("link", { name: "Purchases" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(dock).getByRole("link", { name: "Purchase orders" })
    ).toHaveAttribute("href", "/purchase-orders")
    expect(
      within(dock).getByRole("link", { name: "Trade-ins" })
    ).toHaveAttribute("href", "/trade-ins")

    await user.click(
      within(dock).getByRole("link", { name: "Purchase orders" })
    )
    expect(await screen.findByText("Purchase orders body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/purchase-orders")
    expect(
      within(dock).getByRole("link", { name: "Purchase orders" })
    ).toHaveAttribute("aria-current", "page")

    await user.click(
      screen.getByRole("button", { name: "Create in Purchasing" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "New purchase" })
    )
    expect(history.location.pathname).toBe("/purchases")
    expect(history.location.search).toBe("?create=true")
  })

  it("obeys role and capability visibility and stays off desktop", async () => {
    setViewport(390)
    const cashierView = renderShell({ role: "cashier", path: "/purchases" })
    await screen.findByRole("button", { name: "Toggle Sidebar" })
    expect(
      screen.queryByRole("navigation", { name: "Purchasing pages" })
    ).toBeNull()
    cashierView.unmount()

    capabilitiesMock.value = { ...capabilitiesMock.value, trade_ins: false }
    renderShell({ role: "owner", path: "/purchases" })
    const dock = await screen.findByRole("navigation", {
      name: "Purchasing pages",
    })
    await waitFor(() => {
      expect(within(dock).queryByRole("link", { name: "Trade-ins" })).toBeNull()
    })
  })
})

describe("AppShell Sales mobile dock", () => {
  it("keeps three Sales destinations and opens New sale over the current page", async () => {
    setViewport(320)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/invoices" })
    const dock = await screen.findByRole("navigation", { name: "Sales pages" })
    expect(within(dock).getAllByRole("link")).toHaveLength(3)
    expect(
      within(dock).getByRole("link", { name: "Invoices" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(dock).getByRole("link", { name: "Quotes" })
    ).toHaveTextContent("Quotes")

    await user.click(within(dock).getByRole("link", { name: "Warranties" }))
    expect(await screen.findByText("Warranties body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/warranties")
    expect(
      within(dock).getByRole("link", { name: "Warranties" })
    ).toHaveAttribute("aria-current", "page")

    await user.click(screen.getByRole("button", { name: "Create in Sales" }))
    await user.click(await screen.findByRole("menuitem", { name: "New sale" }))
    expect(
      await screen.findByRole("dialog", { name: "New sale" })
    ).toBeInTheDocument()
    expect(history.location.pathname).toBe("/warranties")
    await user.type(
      await screen.findByRole("textbox", { name: "IMEI or serial" }),
      "Saved draft"
    )
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(history.location.pathname).toBe("/warranties")
    await user.click(within(dock).getByRole("link", { name: "Quotes" }))
    await user.click(screen.getByRole("button", { name: "Create in Sales" }))
    await user.click(await screen.findByRole("menuitem", { name: "New sale" }))
    expect(
      await screen.findByRole("textbox", { name: "IMEI or serial" })
    ).toHaveValue("Saved draft")
    expect(history.location.pathname).toBe("/quotes")
  })

  it("opens a new quote from the Sales create menu", async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/quotes" })
    await screen.findByRole("navigation", { name: "Sales pages" })
    await user.click(screen.getByRole("button", { name: "Create in Sales" }))
    await user.click(await screen.findByRole("menuitem", { name: "New quote" }))
    expect(await screen.findByText("New quote body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/quotes/new")
  })

  it("opens a new invoice from the Sales create menu, listed between sale and quote", async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/invoices" })
    await screen.findByRole("navigation", { name: "Sales pages" })
    await user.click(screen.getByRole("button", { name: "Create in Sales" }))
    const items = await screen.findAllByRole("menuitem")
    expect(items.map((item) => item.textContent)).toEqual([
      "New sale",
      "New invoice",
      "New quote",
    ])
    await user.click(screen.getByRole("menuitem", { name: "New invoice" }))
    expect(await screen.findByText("New invoice body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/invoices/new")
    expect(screen.queryByRole("navigation", { name: "Sales pages" })).toBeNull()
  })

  it("hides the Sales dock on invoice editor pages", async () => {
    setViewport(390)
    renderShell({ path: "/invoices/drafts/draft-1" })
    expect(await screen.findByText("Invoice draft body")).toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: "Sales pages" })).toBeNull()
  })

  it("hides the Sales dock on quote editor and record subpages", async () => {
    setViewport(390)
    const editor = renderShell({ path: "/quotes/new" })
    expect(await screen.findByText("New quote body")).toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: "Sales pages" })).toBeNull()
    editor.unmount()

    renderShell({ path: "/quotes/work-1" })
    expect(await screen.findByText("Quote record body")).toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: "Sales pages" })).toBeNull()
  })

  it("respects warranty capability and stays off non-Sales pages and desktop", async () => {
    setViewport(390)
    capabilitiesMock.value = { ...capabilitiesMock.value, warranties: false }
    const mobileView = renderShell({ path: "/quotes" })
    const dock = await screen.findByRole("navigation", { name: "Sales pages" })
    await waitFor(() => {
      expect(
        within(dock).queryByRole("link", { name: "Warranties" })
      ).toBeNull()
    })
    expect(within(dock).getByRole("link", { name: "Quotes" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    mobileView.unmount()

    const purchasingView = renderShell({ path: "/purchases", role: "owner" })
    await screen.findByRole("navigation", { name: "Purchasing pages" })
    expect(screen.queryByRole("navigation", { name: "Sales pages" })).toBeNull()
    purchasingView.unmount()

    setViewport(1024)
    renderShell({ path: "/invoices" })
    await screen.findByRole("button", { name: "Sales" })
    expect(screen.queryByRole("navigation", { name: "Sales pages" })).toBeNull()
  })
})

describe("AppShell Money mobile dock", () => {
  it("navigates between Money pages and opens supported quick actions", async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner", path: "/money" })
    const dock = await screen.findByRole("navigation", {
      name: "Money pages",
    })
    expect(within(dock).getAllByRole("link")).toHaveLength(2)
    expect(
      within(dock).getByRole("link", { name: "Cash & payments" })
    ).toHaveAttribute("aria-current", "page")

    await user.click(within(dock).getByRole("link", { name: "Accounting" }))
    expect(await screen.findByText("Accounting body")).toBeInTheDocument()
    expect(
      within(dock).getByRole("link", { name: "Accounting" })
    ).toHaveAttribute("aria-current", "page")

    await user.click(screen.getByRole("button", { name: "Create in Money" }))
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Take customer payment",
      })
    )
    expect(history.location.pathname).toBe("/money")
    expect(history.location.search).toBe("?task=customer-payment")

    await user.click(screen.getByRole("button", { name: "Create in Money" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "New accounting period" })
    )
    expect(history.location.pathname).toBe("/accounting")
    expect(history.location.search).toBe("?task=new-period")
  })

  it("limits cashier options to Cash & payments and hides the dock on desktop", async () => {
    setViewport(320)
    const user = userEvent.setup()
    const mobileView = renderShell({ role: "cashier", path: "/money" })
    const dock = await screen.findByRole("navigation", {
      name: "Money pages",
    })
    expect(within(dock).getAllByRole("link")).toHaveLength(1)
    expect(within(dock).queryByRole("link", { name: "Accounting" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Create in Money" }))
    expect(
      await screen.findByRole("menuitem", { name: "Take customer deposit" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Pay supplier" })).toBeNull()
    expect(
      screen.queryByRole("menuitem", { name: "New accounting period" })
    ).toBeNull()
    mobileView.unmount()

    setViewport(1024)
    renderShell({ role: "owner", path: "/money" })
    await screen.findByRole("button", { name: "Money" })
    expect(screen.queryByRole("navigation", { name: "Money pages" })).toBeNull()
  })
})

describe("AppShell Inventory mobile dock", () => {
  it("keeps key pages visible and selects More for the current overflow page", async () => {
    setViewport(320)
    const user = userEvent.setup()
    const { history } = renderShell({
      role: "owner",
      path: "/stock-movements",
    })
    const dock = await screen.findByRole("navigation", {
      name: "Inventory pages",
    })
    expect(within(dock).getAllByRole("link")).toHaveLength(3)
    expect(within(dock).getByRole("link", { name: "Catalog" })).toHaveAttribute(
      "href",
      "/catalog"
    )
    expect(within(dock).getByRole("link", { name: "Devices" })).toHaveAttribute(
      "href",
      "/devices"
    )
    expect(
      within(dock).getByRole("link", { name: "Stock counts" })
    ).toHaveAttribute("href", "/stocktakes")
    expect(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    ).toHaveAttribute("data-active")

    await user.click(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Stock history" })
    ).toHaveAttribute("aria-current", "page")
    expect(screen.getAllByRole("menuitem")).toHaveLength(4)
    await user.click(
      screen.getByRole("menuitem", { name: "Stock corrections" })
    )
    expect(await screen.findByText("Adjustments body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/adjustments")
    expect(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    ).toHaveAttribute("data-active")

    await user.click(within(dock).getByRole("link", { name: "Stock counts" }))
    expect(await screen.findByText("Stocktakes body")).toBeInTheDocument()
    expect(
      within(dock).getByRole("link", { name: "Stock counts" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    ).not.toHaveAttribute("data-active")
  })

  it("opens supported Inventory creation flows from the separate plus menu", async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner", path: "/catalog" })
    await screen.findByRole("navigation", { name: "Inventory pages" })

    await user.click(
      screen.getByRole("button", { name: "Create in Inventory" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Start stock count" })
    )
    expect(history.location.pathname).toBe("/stocktakes")
    expect(history.location.search).toBe("?create=true")

    await user.click(
      screen.getByRole("button", { name: "Create in Inventory" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "New stock correction" })
    )
    expect(history.location.pathname).toBe("/adjustments")
    expect(history.location.search).toBe("?create=true")

    await user.click(
      screen.getByRole("button", { name: "Create in Inventory" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Add catalog item" })
    )
    expect(history.location.pathname).toBe("/catalog")
    expect(history.location.search).toBe("?create=true")

    await user.click(
      screen.getByRole("button", { name: "Create in Inventory" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "New transfer" })
    )
    expect(history.location.pathname).toBe("/transfers")
  })

  it("respects role and capability limits and hides the dock on desktop", async () => {
    setViewport(390)
    const cashierView = renderShell({ role: "cashier", path: "/catalog" })
    const cashierDock = await screen.findByRole("navigation", {
      name: "Inventory pages",
    })
    expect(within(cashierDock).getAllByRole("link")).toHaveLength(2)
    expect(
      within(cashierDock).queryByRole("button", {
        name: "More Inventory pages",
      })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Create in Inventory" })
    ).toBeNull()
    cashierView.unmount()

    capabilitiesMock.value = {
      ...capabilitiesMock.value,
      device_identity: false,
    }
    const limitedView = renderShell({ role: "accountant", path: "/catalog" })
    const limitedDock = await screen.findByRole("navigation", {
      name: "Inventory pages",
    })
    await waitFor(() => {
      expect(
        within(limitedDock).queryByRole("link", { name: "Devices" })
      ).toBeNull()
    })
    expect(
      screen.getByRole("button", { name: "Create in Inventory" })
    ).toBeInTheDocument()
    limitedView.unmount()

    setViewport(1024)
    renderShell({ role: "owner", path: "/catalog" })
    await screen.findByRole("button", { name: "Inventory" })
    expect(
      screen.queryByRole("navigation", { name: "Inventory pages" })
    ).toBeNull()
  })
})

describe("AppShell unauth layout", () => {
  it("keeps the rendered workspace providers while a public route is loading", async () => {
    let resolveLogin!: () => void
    const loginReady = new Promise<void>((resolve) => {
      resolveLogin = resolve
    })
    const { router, history } = renderShell({
      role: "owner",
      path: "/money",
      moneySidebar: true,
      loginBeforeLoad: () => loginReady,
    })
    await screen.findByRole("button", { name: "Money sidebar control" })

    let navigation!: Promise<void>
    await act(async () => {
      navigation = router.navigate({ to: "/login" })
    })
    expect(history.location.pathname).toBe("/login")
    expect(screen.getByText("Money body")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Money sidebar control" })
    ).toBeInTheDocument()

    await act(async () => {
      resolveLogin()
      await navigation
    })
    expect(await screen.findByText("Login body")).toBeInTheDocument()
    expect(screen.queryByText("Money body")).toBeNull()
    expect(document.querySelector('[data-slot="sidebar-wrapper"]')).toBeNull()
  })

  it("unmounts the private workspace after sign out before login finishes loading", async () => {
    let resolveLogin!: () => void
    const loginReady = new Promise<void>((resolve) => {
      resolveLogin = resolve
    })
    authMock.logout.mockImplementationOnce(async () => {
      authMock.user = null
      authMock.notify()
    })
    const { history } = renderShell({
      role: "owner",
      path: "/money",
      moneySidebar: true,
      loginBeforeLoad: () => loginReady,
    })
    const user = userEvent.setup()
    await screen.findByRole("button", { name: "Money sidebar control" })
    await user.click(
      screen.getByRole("button", { name: "Account menu for owner" })
    )
    await user.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => expect(history.location.pathname).toBe("/login"))
    expect(screen.queryByText("Money body")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Money sidebar control" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Private sale control" })
    ).toBeNull()
    expect(screen.getByText("You were signed out")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login"
    )

    await act(async () => resolveLogin())
    expect(await screen.findByText("Login body")).toBeInTheDocument()
    expect(screen.queryByText("You were signed out")).toBeNull()
    expect(document.querySelector('[data-slot="sidebar-wrapper"]')).toBeNull()
  })

  it("mounts sidebar providers with the private route after public entry", async () => {
    let resolveMoney!: () => void
    const moneyReady = new Promise<void>((resolve) => {
      resolveMoney = resolve
    })
    const { router, history } = renderShell({
      role: "owner",
      path: "/login",
      moneySidebar: true,
      moneyBeforeLoad: () => moneyReady,
    })
    await screen.findByText("Login body")
    let navigation!: Promise<void>
    await act(async () => {
      navigation = router.navigate({
        to: "/money",
        search: { task: undefined, party: undefined },
      })
    })
    expect(history.location.pathname).toBe("/money")
    expect(screen.getByText("Login body")).toBeInTheDocument()
    expect(document.querySelector('[data-slot="sidebar-wrapper"]')).toBeNull()

    await act(async () => {
      resolveMoney()
      await navigation
    })
    expect(
      await screen.findByRole("button", { name: "Money sidebar control" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Login body")).toBeNull()
    expect(
      document.querySelector('[data-slot="sidebar-wrapper"]')
    ).not.toBeNull()
  })

  it("does not reserve sidebar space on login", async () => {
    setViewport(1024)
    renderShell({ user: false, path: "/login" })
    expect(await screen.findByText("Login body")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Sales" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Main" })
    ).not.toBeInTheDocument()
    expect(document.querySelector('[data-slot="sidebar"]')).toBeNull()
    expect(document.querySelector('[data-slot="sidebar-gap"]')).toBeNull()
    expect(document.querySelector('[data-slot="sidebar-wrapper"]')).toBeNull()
    expect(document.querySelector("header")).toBeNull()
    expect(screen.getAllByRole("main")).toHaveLength(1)
    expect(screen.getByRole("main")).toHaveAttribute("id", "main")
    expect(
      screen.getByRole("link", { name: "Skip to main content" })
    ).toHaveAttribute("href", "#main")
  })
})

describe("AppShell landmarks", () => {
  it("exposes exactly one main landmark for authenticated shell", async () => {
    setViewport(1024)
    renderShell()
    await screen.findByRole("button", { name: "Sales" })
    expect(screen.getAllByRole("main")).toHaveLength(1)
    expect(screen.getByRole("main")).toHaveAttribute("id", "main")
  })
})

describe("AppShell print regression", () => {
  it("marks the sidebar and mobile toggle as no-print", async () => {
    setViewport(1024)
    renderShell()
    await screen.findByRole("button", { name: "Sales" })
    const sidebar = document.querySelector('[data-slot="sidebar-container"]')
    expect(sidebar).toHaveClass("no-print")
    expect(document.querySelector("header")).toBeNull()
    expect(
      within(screen.getByRole("main")).getByRole("button", {
        name: "Toggle Sidebar",
      })
    ).toHaveClass("no-print")
  })
})

const LONGEST_USERNAME = "u".repeat(32)

describe("AppShell authenticated chrome", () => {
  it("omits the redundant header and leaves a compact mobile sidebar toggle", async () => {
    setViewport(320)
    renderShell({ role: "accountant", username: LONGEST_USERNAME })
    const toggle = await screen.findByRole("button", { name: "Toggle Sidebar" })
    expect(document.querySelector("header")).toBeNull()
    expect(screen.getByRole("main")).toContainElement(toggle)
    expect(toggle).toHaveClass("md:hidden")
  })

  it("keeps the full username accessible in the narrow account menu", async () => {
    setViewport(320)
    const user = userEvent.setup()
    renderShell({ role: "accountant", username: LONGEST_USERNAME })
    await user.click(
      await screen.findByRole("button", { name: "Toggle Sidebar" })
    )
    const trigger = screen.getByRole("button", {
      name: `Account menu for ${LONGEST_USERNAME}`,
    })
    await user.click(trigger)
    expect(
      screen.getByRole("heading", { name: LONGEST_USERNAME })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible()
  })

  it.each([320, 375] as const)(
    "keeps accountant chrome discoverable at %ipx LTR and RTL",
    async (width) => {
      setViewport(width)
      const user = userEvent.setup()
      renderShell({ role: "accountant", username: LONGEST_USERNAME })
      await user.click(
        await screen.findByRole("button", { name: "Toggle Sidebar" })
      )
      await user.click(
        screen.getByRole("button", {
          name: `Account menu for ${LONGEST_USERNAME}`,
        })
      )
      expect(screen.getByRole("button", { name: "Dark" })).toBeVisible()
      expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible()
      expect(screen.getByText("Accountant")).toBeInTheDocument()
    }
  )

  it.each([320, 375] as const)(
    "keeps accountant chrome discoverable at %ipx in Arabic",
    async (width) => {
      setViewport(width)
      window.localStorage.setItem(
        APPEARANCE_STORAGE_KEY,
        JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
      )
      const user = userEvent.setup()
      renderShell({ role: "accountant", username: LONGEST_USERNAME })
      await user.click(
        await screen.findByRole("button", {
          name: "إظهار الشريط الجانبي أو إخفاؤه",
        })
      )
      await user.click(
        screen.getByRole("button", {
          name: `قائمة حساب ${LONGEST_USERNAME}`,
        })
      )
      expect(document.documentElement.dir).toBe("rtl")
      expect(screen.getByRole("button", { name: "داكن" })).toBeVisible()
      expect(screen.getByRole("button", { name: "تسجيل الخروج" })).toBeVisible()
      expect(screen.getByText("المحاسب")).toBeInTheDocument()
    }
  )

  it("lets account entry own its chrome on phones", async () => {
    setViewport(320)
    renderShell({ user: false, path: "/login" })
    expect(await screen.findByText("Login body")).toBeInTheDocument()
    expect(document.querySelector("header")).toBeNull()
    expect(screen.getAllByRole("main")).toHaveLength(1)
    expect(
      screen.queryByRole("button", { name: /Sign out/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "العربية" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Dark" })
    ).not.toBeInTheDocument()
  })
})
