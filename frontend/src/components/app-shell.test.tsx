import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useSyncExternalStore } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { AskAgentButton } from "@/features/agents/ask-agent-button"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { AppDirectionProvider } from "@/lib/direction-context"
import type { AuthUser, RetailCapabilities, Job, Role } from "@/lib/types"
import { SellPage } from "@/features/sell/sell-page"
import { useNewSale } from "@/features/sell/use-new-sale"
import { toast } from "@/lib/toast"
import { toastManager } from "@/components/ui/toast"

import { AppShell } from "./app-shell"
import { paletteListening } from "./command-palette/palette-bus"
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
  useOptionalAuthUser: () =>
    useSyncExternalStore(authMock.subscribe, () => authMock.user),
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
    table_service: false,
    rooms: false,
  } as RetailCapabilities,
}))

// What GET /api/operational-alerts answers, for the sidebar's attention dots.
const alertsMock = vi.hoisted(() => ({
  value: [] as {
    id: string
    severity: string
    title: string
    description: string
    count: number
    action_label: string
    action_href: string
  }[],
}))

function alertFor(id: string) {
  return {
    id,
    severity: "attention",
    title: id,
    description: id,
    count: 2,
    action_label: id,
    action_href: "/",
  }
}

// The till's items the sale warms, for Home's Sell group.
const sellMock = vi.hoisted(() => ({
  variants: [] as unknown[],
  categories: [] as unknown[],
  reorder: vi.fn<(ids: string[]) => Promise<unknown>>(async () => []),
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchOpenPeriods: async () => [],
  fetchParties: async () => [],
  fetchSellCustomers: async () => [],
  fetchVariants: async () => [],
  fetchSellVariants: async () => [],
  fetchCatalogCategories: async () => sellMock.categories,
  reorderCatalogCategories: (ids: string[]) => sellMock.reorder(ids),
  fetchServices: async () => [],
  fetchCashSessions: async () => [],
  fetchSellBootstrap: async () => ({
    customers: [],
    variants: sellMock.variants,
    services: [],
    open_periods: [],
    cash_sessions: [],
  }),
  fetchOperationalAlerts: async () => alertsMock.value,
  fetchSettings: async () => {
    const { shopSettingsFixture } =
      await import("@/test/shop-settings-fixtures")
    return shopSettingsFixture({ capabilities: capabilitiesMock.value })
  },
}))

// What GET /api/agents answers; by default agents are not on the server yet.
const agentsMock = vi.hoisted(() => ({
  answer: null as null | (() => Promise<unknown>),
}))

vi.mock("@/features/agents/agents-access", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/agents/agents-access")>()
  const { ApiRequestError } =
    await vi.importActual<typeof import("@/lib/http")>("@/lib/http")
  return {
    ...actual,
    agentsQueryOptions: () => ({
      ...actual.agentsQueryOptions(),
      queryFn: () =>
        agentsMock.answer
          ? agentsMock.answer()
          : Promise.reject(new ApiRequestError("Not found", 404, "not_found")),
    }),
  }
})

afterEach(() => {
  agentsMock.answer = null
})

const managedIdentity: NonNullable<AuthUser["identity"]> = {
  kind: "managed",
  email: "owner@example.test",
  email_verified: true,
  display_name: "Owner",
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
  job,
  path = "/",
  user = true,
  username,
  productOwner = false,
  moneySidebar = false,
  loginBeforeLoad,
  moneyBeforeLoad,
  permissions,
}: {
  role?: Role
  job?: Job
  /** The person's own permissions, in place of the role's defaults. */
  permissions?: string[]
  path?: string
  user?: boolean
  username?: string
  /** Signs in with a managed identity named Owner. */
  productOwner?: boolean
  moneySidebar?: boolean
  loginBeforeLoad?: () => Promise<void>
  moneyBeforeLoad?: () => Promise<void>
} = {}) {
  authMock.user = user
    ? {
        ...cashier,
        role,
        job,
        username: username ?? (role === "cashier" ? "till" : role),
        ...(productOwner ? { identity: managedIdentity } : {}),
        ...(permissions ? { capabilities: permissions } : {}),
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
              {/* Stands in for the header every page brings. */}
              <AskAgentButton />
              <Outlet />
            </AppShell>
          </AppDirectionProvider>
        </ThemeProvider>
      </QueryClientProvider>
    ),
    notFoundComponent: () => <p>Page not found body</p>,
  })
  const page = (label: string) => () => <p>{label}</p>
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
  const calendarRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/calendar",
    component: page("Calendar body"),
  })
  const agentsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/agents",
    component: () => <Link to="/invoices">Leave the agents</Link>,
  })
  const sellRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/sell",
    component: () => (
      <>
        <p>Sell body</p>
        <SellPage />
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
  const customersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/customers",
    validateSearch: (search: Record<string, unknown>) => ({
      customer: typeof search.customer === "string" ? search.customer : "",
      create: search.create === true ? true : undefined,
    }),
    component: page("Customers body"),
  })
  const suppliersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/suppliers",
    validateSearch: (search: Record<string, unknown>) => ({
      create: search.create === true ? true : undefined,
    }),
    component: page("Suppliers body"),
  })
  const supplierPageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/suppliers/$supplierId",
    component: page("Supplier page body"),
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
      calendarRoute,
      agentsRoute,
      customersRoute,
      suppliersRoute,
      supplierPageRoute,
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
  alertsMock.value = []
  capabilitiesMock.value = {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
    table_service: false,
    rooms: false,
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
    // The palette loads after the first page; wait for it so this tests the
    // hand-off, not the load.
    await waitFor(() => expect(paletteListening()).toBe(true))
    await user.click(
      within(sidebar).getByRole("button", { name: /Search & actions/ })
    )
    // No animation-complete timer: the same click closes the sheet and opens the palette.
    expect(sidebar).not.toBeInTheDocument()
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
      table_service: false,
      rooms: false,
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

  it("gives a kitchen person the kitchen and Settings alone", async () => {
    setViewport(1024)
    // The kitchen shows even while table service reads as off.
    renderShell({ role: "cashier", job: "kitchen", path: "/kitchen" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    expect(
      within(rail)
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent
        )
    ).toEqual(expect.arrayContaining(["Sales", "Settings"]))
    for (const name of ["Home", "Inventory", "Money"])
      expect(within(rail).queryByRole("button", { name })).toBeNull()
    expect(screen.getByRole("link", { name: "Kitchen" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Invoices" })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Search/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "New sale" })).toBeNull()
  })

  it("shows cashier workspaces and hides books-only options", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "cashier" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    for (const name of [
      "Home",
      "Calendar",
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
      screen.getByRole("button", { name: "Take payment" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Settings" }))
    const settingsPanel = screen.getByRole("navigation", { name: "Settings" })
    expect(
      within(settingsPanel).getByRole("link", { name: "Preferences" })
    ).toHaveAttribute("href", "/settings/appearance")
    expect(
      within(settingsPanel).queryByRole("link", { name: "General" })
    ).not.toBeInTheDocument()
  })

  it("groups every owner workspace under its rail section", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    const railButtons = within(rail).getAllByRole("button")
    expect(railButtons.map((button) => button.textContent)).toEqual([
      "Home",
      "Calendar",
      "Sales",
      "Purchasing",
      "Inventory",
      "Money",
      "Settings",
    ])

    const sections = [
      {
        name: "Sales",
        action: "New sale",
        links: [
          ["Invoices", "/invoices"],
          ["Quotes", "/quotes"],
          ["Warranties", "/warranties"],
          ["Customers", "/customers"],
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
        action: "Take payment",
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

describe("AppShell rail and panel", () => {
  it("switches panels from the rail and follows the current page", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/invoices" })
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

    // A nested device page keeps Inventory open and marks Devices current.
    await act(async () => history.push("/devices/dev-1"))
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Devices" })).toHaveAttribute(
        "aria-current",
        "page"
      )
    )
    expect(inventory).toHaveAttribute("aria-pressed", "true")
    expect(within(rail).getByRole("button", { name: "Home" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
  })

  it("opens the Calendar full screen with the panel folded, without changing the saved panel", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ path: "/invoices" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    const sidebar = document.querySelector('[data-slot="sidebar"]')
    expect(sidebar).toHaveAttribute("data-state", "expanded")
    const calendar = within(rail).getByRole("button", { name: "Calendar" })
    expect(calendar).not.toHaveAttribute("aria-pressed")
    expect(calendar).not.toHaveAttribute("aria-current")

    await user.click(calendar)
    expect(await screen.findByText("Calendar body")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/calendar")
    expect(calendar).toHaveAttribute("aria-current", "page")
    expect(sidebar).toHaveAttribute("data-state", "collapsed")
    expect(
      screen.queryByRole("navigation", { name: "Calendar" })
    ).not.toBeInTheDocument()

    // Ctrl+B opens the panel for a moment on the Calendar…
    await user.keyboard("{Control>}b{/Control}")
    expect(sidebar).toHaveAttribute("data-state", "expanded")
    await user.keyboard("{Control>}b{/Control}")
    expect(sidebar).toHaveAttribute("data-state", "collapsed")

    // …and leaving it brings back the saved (open) panel.
    await act(async () => history.back())
    expect(await screen.findByText("Invoices body")).toBeInTheDocument()
    expect(sidebar).toHaveAttribute("data-state", "expanded")
    expect(calendar).not.toHaveAttribute("aria-current")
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
    await user.click(screen.getByRole("button", { name: "Take payment" }))
    await waitFor(() => expect(history.location.pathname).toBe("/money"))
    expect(history.location.search).toContain("customer-payment")
  })

  it("lists the till's sections under Sell in Home and opens the Sell page on one", async () => {
    setViewport(1024)
    // Named, so a Sell page the test opens can title them.
    const section = (id: string, name: string, order: number) => ({
      id: `${id}-item`,
      product_id: `${id}-product`,
      name: `${name} item`,
      is_active: true,
      category_id: id,
      category_name: name,
      category_sort_order: order,
      category_icon: null,
    })
    sellMock.variants = [
      section("cat-cases", "Cases", 2),
      section("cat-phones", "Phones", 1),
      {
        ...section("cat-phones", "Phones", 1),
        id: "phone-2",
        product_id: "phone-2-product",
      },
    ]
    try {
      const user = userEvent.setup()
      const { history } = renderShell({ role: "owner" })
      const phones = await screen.findByRole(
        "link",
        { name: "Phones (2)" },
        { timeout: 3000 }
      )
      const sell = phones.closest('[data-slot="sidebar-group"]') as HTMLElement
      expect(within(sell).getByText("Sell")).toBeInTheDocument()
      // Menu order, then Services, which this shop sells.
      expect(
        within(sell)
          .getAllByRole("link")
          .map((link) => link.textContent)
      ).toEqual(["All items", "Phones (2)", "Cases (1)", "Services"])

      await user.click(phones)
      await waitFor(() => expect(history.location.pathname).toBe("/sell"))
      expect(history.location.search).toContain("section=cat-phones")
      expect(screen.getByRole("link", { name: "Phones (2)" })).toHaveAttribute(
        "aria-current",
        "page"
      )

      // Without quick keys or a chosen section the page shows all items.
      history.push("/sell")
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "All items" })).toHaveAttribute(
          "aria-current",
          "page"
        )
      )
    } finally {
      sellMock.variants = []
    }
  })

  it("lets a catalog editor reorder the shop's sections and anyone hide their own", async () => {
    setViewport(1024)
    // Named, so a Sell page the test opens can title them.
    const section = (id: string, name: string, order: number) => ({
      id: `${id}-item`,
      product_id: `${id}-product`,
      name: `${name} item`,
      is_active: true,
      category_id: id,
      category_name: name,
      category_sort_order: order,
      category_icon: null,
    })
    sellMock.variants = [
      section("cat-phones", "Phones", 0),
      section("cat-cases", "Cases", 2),
      section("cat-cables", "Cables", 3),
    ]
    // Empty sits between Phones and Cases with nothing to sell.
    sellMock.categories = [
      { id: "cat-cables", name: "Cables", is_active: true, sort_order: 3 },
      { id: "cat-empty", name: "Empty", is_active: true, sort_order: 1 },
      { id: "cat-cases", name: "Cases", is_active: true, sort_order: 2 },
      { id: "cat-phones", name: "Phones", is_active: true, sort_order: 0 },
    ]
    sellMock.reorder.mockClear()
    try {
      const user = userEvent.setup()
      renderShell({ role: "owner" })
      const phones = await screen.findByRole(
        "link",
        { name: "Phones (1)" },
        { timeout: 3000 }
      )
      const sell = phones.closest('[data-slot="sidebar-group"]') as HTMLElement
      const order = () =>
        within(sell)
          .getAllByRole("link")
          .map((link) => link.textContent)

      await user.click(
        within(sell).getByRole("button", { name: "More for Phones" })
      )
      expect(
        await screen.findByRole("menuitem", { name: "Move up" })
      ).toHaveAttribute("aria-disabled", "true")
      await user.click(screen.getByRole("menuitem", { name: "Move down" }))
      // The group moves at once, and the shop's whole menu is saved with
      // Empty kept in its place. An editor also sees Empty, after the rest.
      expect(order()).toEqual([
        "All items",
        "Cases (1)",
        "Phones (1)",
        "Cables (1)",
        "Empty (0)",
        "Services",
      ])
      await waitFor(() =>
        expect(sellMock.reorder).toHaveBeenCalledWith([
          "cat-cases",
          "cat-empty",
          "cat-phones",
          "cat-cables",
        ])
      )

      await user.click(
        within(sell).getByRole("button", { name: "More for Cables" })
      )
      await user.click(
        await screen.findByRole("menuitem", { name: "Hide section" })
      )
      expect(order()).toEqual([
        "All items",
        "Cases (1)",
        "Phones (1)",
        "Empty (0)",
        "Services",
      ])
      // The panel's one Hidden (n) row lists hidden Sell sections too.
      await user.click(screen.getByRole("button", { name: "Hidden (1)" }))
      await user.click(
        await screen.findByRole("menuitem", { name: "Show Cables" })
      )
      expect(order()).toContain("Cables (1)")
      expect(
        screen.queryByRole("button", { name: /Hidden/ })
      ).not.toBeInTheDocument()
    } finally {
      sellMock.variants = []
      sellMock.categories = []
    }
  })

  it("puts back the group's order and says so when the save fails", async () => {
    setViewport(1024)
    sellMock.variants = [
      {
        id: "a-item",
        is_active: true,
        category_id: "cat-a",
        category_name: "Alpha",
        category_sort_order: 0,
      },
      {
        id: "b-item",
        is_active: true,
        category_id: "cat-b",
        category_name: "Beta",
        category_sort_order: 1,
      },
    ]
    sellMock.categories = [
      { id: "cat-a", name: "Alpha", is_active: true, sort_order: 0 },
      { id: "cat-b", name: "Beta", is_active: true, sort_order: 1 },
    ]
    sellMock.reorder.mockRejectedValueOnce(new Error("Try again."))
    const failed = vi.spyOn(toast, "error").mockImplementation(() => "")
    const added = vi.spyOn(toastManager, "add")
    try {
      const user = userEvent.setup()
      renderShell({ role: "owner" })
      const alpha = await screen.findByRole(
        "link",
        { name: "Alpha (1)" },
        { timeout: 3000 }
      )
      const sell = alpha.closest('[data-slot="sidebar-group"]') as HTMLElement
      await user.click(
        within(sell).getByRole("button", { name: "More for Beta" })
      )
      await user.click(await screen.findByRole("menuitem", { name: "Move up" }))
      await waitFor(() => expect(failed).toHaveBeenCalledWith("Try again."))
      expect(
        within(sell)
          .getAllByRole("link")
          .map((link) => link.textContent)
      ).toEqual(["All items", "Alpha (1)", "Beta (1)", "Services"])
      // A move that was not saved offers no Undo.
      expect(
        added.mock.calls.some(
          ([options]) =>
            (options as { title?: string }).title === "Section order changed."
        )
      ).toBe(false)
    } finally {
      added.mockRestore()
      failed.mockRestore()
      sellMock.variants = []
      sellMock.categories = []
    }
  })

  it("offers Undo for a section move only once it is saved, and Undo restores the order", async () => {
    setViewport(1024)
    sellMock.variants = [
      {
        id: "a-item",
        is_active: true,
        category_id: "cat-a",
        category_name: "Alpha",
        category_sort_order: 0,
      },
      {
        id: "b-item",
        is_active: true,
        category_id: "cat-b",
        category_name: "Beta",
        category_sort_order: 1,
      },
    ]
    sellMock.categories = [
      { id: "cat-a", name: "Alpha", is_active: true, sort_order: 0 },
      { id: "cat-b", name: "Beta", is_active: true, sort_order: 1 },
    ]
    sellMock.reorder.mockClear()
    let finishSave: () => void = () => undefined
    sellMock.reorder.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve([])
        })
    )
    const added = vi.spyOn(toastManager, "add")
    const moveToasts = () =>
      added.mock.calls.filter(
        ([options]) =>
          (options as { title?: string }).title === "Section order changed."
      )
    try {
      const user = userEvent.setup()
      renderShell({ role: "owner" })
      const alpha = await screen.findByRole(
        "link",
        { name: "Alpha (1)" },
        { timeout: 3000 }
      )
      const sell = alpha.closest('[data-slot="sidebar-group"]') as HTMLElement
      await user.click(
        within(sell).getByRole("button", { name: "More for Beta" })
      )
      await user.click(await screen.findByRole("menuitem", { name: "Move up" }))
      await waitFor(() => expect(sellMock.reorder).toHaveBeenCalledTimes(1))
      expect(sellMock.reorder).toHaveBeenLastCalledWith(["cat-b", "cat-a"])
      // The group shows the new order at once, but the save is still out.
      expect(moveToasts()).toHaveLength(0)

      act(() => finishSave())
      await waitFor(() => expect(moveToasts()).toHaveLength(1))
      const options = moveToasts()[0]![0] as {
        actionProps: { onClick: (event: unknown) => void }
      }
      act(() => options.actionProps.onClick({ defaultPrevented: false }))
      await waitFor(() =>
        expect(sellMock.reorder).toHaveBeenLastCalledWith(["cat-a", "cat-b"])
      )
    } finally {
      added.mockRestore()
      sellMock.variants = []
      sellMock.categories = []
    }
  })

  it("starts a sale from New sale and anything else from its menu", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner" })
    await user.click(
      await screen.findByRole("button", { name: "Create in Home" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Add customer" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("menuitem", { name: "New quote" }))
    await waitFor(() => expect(history.location.pathname).toBe("/quotes/new"))

    await user.click(screen.getByRole("button", { name: "New sale" }))
    await waitFor(() => expect(history.location.pathname).toBe("/sell"))
  })

  it("pins a page to Home and unpins it", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    await user.click(await screen.findByRole("button", { name: "Pin Quotes" }))
    // A pinned page swaps its pin button for its options menu.
    expect(
      screen.getByRole("button", { name: "Quotes options" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Home" }))
    expect(await screen.findByText("Home body")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Quotes" })).toHaveAttribute(
      "href",
      "/quotes"
    )
    await user.click(screen.getByRole("button", { name: "Quotes options" }))
    await user.click(await screen.findByRole("menuitem", { name: "Unpin" }))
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
      within(panel).getByRole("button", { name: "Devices options" })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Unpin" }))
    expect(groupLinks("Pinned")).toEqual(["Catalog"])
    expect(groupLinks("Pages")).toEqual(["Devices", "Stock counts"])
  })

  it("marks only the open record's pinned entry current", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      "kawave.nav-memory:1:default",
      JSON.stringify({
        pinned: [
          { href: "/documents/sale-1", label: "SI-1", kind: "invoice" },
          { href: "/documents/sale-2", label: "SI-2", kind: "invoice" },
        ],
        recent: [],
      })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    // A record outside every panel keeps the Home panel that opened it.
    await user.click(await screen.findByRole("link", { name: "SI-1" }))
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "SI-1" })).toHaveAttribute(
        "aria-current",
        "page"
      )
    )
    expect(screen.getByRole("link", { name: "SI-2" })).not.toHaveAttribute(
      "aria-current"
    )
  })

  it("hides the shell's phone toggle on a supplier's full page, which brings its own Back band", async () => {
    setViewport(390)
    renderShell({ role: "owner", path: "/suppliers/s1" })
    expect(await screen.findByText("Supplier page body")).toBeInTheDocument()
    expect(
      within(screen.getByRole("main")).getByRole("button", {
        name: "Toggle Sidebar",
      })
    ).toHaveClass("max-md:hidden")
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
    await user.click(within(panel).getByRole("link", { name: "Preferences" }))
    expect(
      await screen.findByText("appearance settings page")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Settings" }))
    expect(history.location.pathname).toBe("/settings/appearance")
  })
})

describe("AppShell desktop collapse", () => {
  it("signs out through the account menu at the foot of the panel", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    const { history } = renderShell({ role: "owner", username: "testowner" })
    const account = await screen.findByRole("button", {
      name: /^Account menu for testowner,/,
    })
    // The account row sits in the panel, not on the rail.
    expect(document.getElementById("sidebar-panel")).toContainElement(account)

    await user.click(account)
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Profile settings" })
    ).toHaveAttribute("href", "/settings/profile")
    expect(
      within(menu).getByRole("group", { name: "Color theme" })
    ).toBeInTheDocument()
    const themes = within(
      within(menu).getByRole("group", { name: "Color theme" })
    ).getAllByRole("menuitemradio")
    expect(themes.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Light",
      "Dark",
      "System",
    ])
    // Help moved to the command palette; language lives in Settings › Profile.
    expect(
      within(menu).queryByRole("menuitem", { name: "Help & shortcuts" })
    ).toBeNull()
    expect(
      within(menu).queryByRole("menuitem", { name: "Settings" })
    ).toBeNull()
    expect(within(menu).queryByRole("switch")).toBeNull()
    await user.click(within(menu).getByRole("menuitem", { name: "Sign out" }))
    await waitFor(() => {
      expect(authMock.logout).toHaveBeenCalledOnce()
      expect(history.location.pathname).toBe("/login")
    })
  })

  it("opens Shop profile and Add team member from the shop menu", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", username: "testowner" })
    const shop = await screen.findByRole("button", { name: /^Shop menu for / })
    await user.click(shop)
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Shop profile" })
    ).toHaveAttribute("href", "/settings/shop")
    expect(
      within(menu).getByRole("menuitem", { name: "Add team member" })
    ).toHaveAttribute("href", "/settings/team?create=true")
    // A single shop lists no shops to switch between.
    expect(within(menu).queryByText("Shops")).toBeNull()
  })

  it("keeps the Console out of the shop app, even for the product owner", async () => {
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
    renderShell({ role: "owner", username: "testowner", productOwner: true })
    // The Console is a separate app with its own accounts, so the shop's
    // account menu has no Console row and the shell reads no Console count.
    // A managed person is named by their saved name, not their sign-in.
    await user.click(
      await screen.findByRole("button", { name: /^Account menu for Owner,/ })
    )
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).queryByRole("menuitem", { name: /^Console/ })
    ).toBeNull()
    expect(
      fetchMock.mock.calls.filter(
        ([url]) => typeof url === "string" && url.includes("/api/console")
      )
    ).toHaveLength(0)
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
      screen.getByRole("button", { name: /^قائمة حساب till,/ })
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
})

describe("AppShell mobile drawer", () => {
  it("opens from the page toggle, closes from the sidebar toggle, after nested navigation and on Escape", async () => {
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
    const reopened = await screen.findByRole("dialog")
    expect(reopened).toBeVisible()

    // Escape closes the drawer.
    reopened.focus()
    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    })

    // Navigating through a nested child closes it too.
    await user.click(pageTrigger)
    const navDialog = await screen.findByRole("dialog")
    const sales = within(navDialog).getByRole("button", { name: "Sales" })
    expect(sales).toHaveAttribute("aria-pressed", "false")
    await user.click(sales)
    expect(sales).toHaveAttribute("aria-pressed", "true")
    const invoices = within(navDialog).getByRole("link", {
      name: "Invoices",
    })
    expect(invoices).toBeVisible()
    await user.click(invoices)
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    })
    expect(screen.getByText("Invoices body")).toBeInTheDocument()
  })
})

describe("AppShell permission pages mobile sidebar", () => {
  it("keeps phone sidebar access for staff on restricted pages and defers to page headers", async () => {
    setViewport(390)
    for (const [role, path] of [
      ["cashier", "/purchases"],
      ["cashier", "/purchase-orders"],
      ["cashier", "/stock-movements"],
      ["cashier", "/stocktakes"],
      ["cashier", "/transfers"],
      ["cashier", "/adjustments"],
      ["accountant", "/adjustments"],
    ] as const) {
      const user = userEvent.setup()
      const view = renderShell({ role, path })

      const sidebarTrigger = within(await screen.findByRole("main")).getByRole(
        "button",
        { name: "Toggle Sidebar" }
      )
      expect(sidebarTrigger, `${role} ${path}`).not.toHaveClass("max-md:hidden")

      await user.click(sidebarTrigger)
      expect(await screen.findByRole("dialog")).toBeVisible()
      view.unmount()
    }

    // Where the page header owns the toggle, the fallback stays hidden.
    for (const [role, path] of [
      ["owner", "/purchases"],
      ["accountant", "/stocktakes"],
      ["owner", "/adjustments"],
    ] as const) {
      const view = renderShell({ role, path })

      const sidebarTrigger = within(await screen.findByRole("main")).getByRole(
        "button",
        { name: "Toggle Sidebar" }
      )
      expect(sidebarTrigger, `${role} ${path}`).toHaveClass("max-md:hidden")
      view.unmount()
    }
  })
})

describe("AppShell Purchasing mobile dock", () => {
  it("navigates Purchasing pages and obeys role, capability and desktop visibility", async () => {
    {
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
      expect(
        within(dock).getByRole("link", { name: "Suppliers" })
      ).toHaveAttribute("href", "/suppliers")

      await user.click(
        within(dock).getByRole("link", { name: "Purchase orders" })
      )
      expect(
        await screen.findByText("Purchase orders body")
      ).toBeInTheDocument()
      expect(history.location.pathname).toBe("/purchase-orders")
      expect(
        within(dock).getByRole("link", { name: "Purchase orders" })
      ).toHaveAttribute("aria-current", "page")

      await user.click(
        screen.getByRole("button", { name: "Create in Purchasing" })
      )
      // Suppliers adds a supplier rather than recording a purchase.
      const items = await screen.findAllByRole("menuitem")
      expect(items.map((item) => item.textContent)).toEqual([
        "New purchase",
        "New purchase order",
        "Start trade-in",
        "Add supplier",
        "Arrange tabs",
      ])
      await user.click(
        await screen.findByRole("menuitem", { name: "New purchase" })
      )
      expect(history.location.pathname).toBe("/purchases")
      expect(history.location.search).toBe("?create=true")

      await user.click(
        screen.getByRole("button", { name: "Create in Purchasing" })
      )
      await user.click(
        await screen.findByRole("menuitem", { name: "Add supplier" })
      )
      expect(await screen.findByText("Suppliers body")).toBeInTheDocument()
      expect(history.location.pathname).toBe("/suppliers")
      expect(history.location.search).toBe("?create=true")
    }
    cleanup()
    window.localStorage.clear()
    {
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
        expect(
          within(dock).queryByRole("link", { name: "Trade-ins" })
        ).toBeNull()
      })
    }
  })
})

describe("AppShell Sales mobile dock", () => {
  it("keeps Sales destinations and create menu, and hides the dock on editors, other pages and desktop", async () => {
    {
      setViewport(320)
      const user = userEvent.setup()
      const { history } = renderShell({ path: "/invoices" })
      const dock = await screen.findByRole("navigation", {
        name: "Sales pages",
      })
      expect(within(dock).getAllByRole("link")).toHaveLength(4)
      expect(
        within(dock).getByRole("link", { name: "Customers" })
      ).toHaveAttribute("href", "/customers")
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
      await user.click(
        await screen.findByRole("menuitem", { name: "New sale" })
      )
      // New sale opens the Sell page; the draft stays while staff move on.
      expect(
        await screen.findByRole("region", { name: "New sale" })
      ).toBeInTheDocument()
      expect(history.location.pathname).toBe("/sell")
      await user.type(
        await screen.findByRole("textbox", { name: "IMEI or serial" }),
        "Saved draft"
      )
      act(() => history.push("/quotes"))
      expect(await screen.findByText("Quotes body")).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Create in Sales" }))
      await user.click(
        await screen.findByRole("menuitem", { name: "New sale" })
      )
      expect(
        await screen.findByRole("textbox", { name: "IMEI or serial" })
      ).toHaveValue("Saved draft")
      expect(history.location.pathname).toBe("/sell")
    }
    cleanup()
    window.localStorage.clear()
    {
      setViewport(390)
      const user = userEvent.setup()
      const { history } = renderShell({ path: "/quotes" })
      await screen.findByRole("navigation", { name: "Sales pages" })
      await user.click(screen.getByRole("button", { name: "Create in Sales" }))
      await user.click(
        await screen.findByRole("menuitem", { name: "New quote" })
      )
      expect(await screen.findByText("New quote body")).toBeInTheDocument()
      expect(history.location.pathname).toBe("/quotes/new")
    }
    cleanup()
    window.localStorage.clear()
    {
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
        "Add customer",
        "Arrange tabs",
      ])
      await user.click(screen.getByRole("menuitem", { name: "Add customer" }))
      expect(await screen.findByText("Customers body")).toBeInTheDocument()
      expect(history.location.pathname).toBe("/customers")
      expect(history.location.search).toContain("create=true")
      await user.click(screen.getByRole("button", { name: "Create in Sales" }))
      await user.click(
        await screen.findByRole("menuitem", { name: "New invoice" })
      )
      expect(await screen.findByText("New invoice body")).toBeInTheDocument()
      expect(history.location.pathname).toBe("/invoices/new")
      expect(
        screen.queryByRole("navigation", { name: "Sales pages" })
      ).toBeNull()
    }
    cleanup()
    window.localStorage.clear()
    {
      setViewport(390)
      renderShell({ path: "/invoices/drafts/draft-1" })
      expect(await screen.findByText("Invoice draft body")).toBeInTheDocument()
      expect(
        screen.queryByRole("navigation", { name: "Sales pages" })
      ).toBeNull()
    }
    cleanup()
    window.localStorage.clear()
    {
      setViewport(390)
      const editor = renderShell({ path: "/quotes/new" })
      expect(await screen.findByText("New quote body")).toBeInTheDocument()
      expect(
        screen.queryByRole("navigation", { name: "Sales pages" })
      ).toBeNull()
      editor.unmount()

      renderShell({ path: "/quotes/work-1" })
      expect(await screen.findByText("Quote record body")).toBeInTheDocument()
      expect(
        screen.queryByRole("navigation", { name: "Sales pages" })
      ).toBeNull()
    }
    cleanup()
    window.localStorage.clear()
    {
      setViewport(390)
      capabilitiesMock.value = { ...capabilitiesMock.value, warranties: false }
      const mobileView = renderShell({ path: "/quotes" })
      const dock = await screen.findByRole("navigation", {
        name: "Sales pages",
      })
      await waitFor(() => {
        expect(
          within(dock).queryByRole("link", { name: "Warranties" })
        ).toBeNull()
      })
      expect(
        within(dock).getByRole("link", { name: "Quotes" })
      ).toHaveAttribute("aria-current", "page")
      mobileView.unmount()

      const purchasingView = renderShell({ path: "/purchases", role: "owner" })
      await screen.findByRole("navigation", { name: "Purchasing pages" })
      expect(
        screen.queryByRole("navigation", { name: "Sales pages" })
      ).toBeNull()
      purchasingView.unmount()

      setViewport(1024)
      renderShell({ path: "/invoices" })
      await screen.findByRole("button", { name: "Sales" })
      expect(
        screen.queryByRole("navigation", { name: "Sales pages" })
      ).toBeNull()
    }
  })
})

describe("AppShell Money mobile dock", () => {
  it("navigates Money pages, opens quick actions, limits cashiers and hides on desktop", async () => {
    {
      setViewport(390)
      const user = userEvent.setup()
      const { history } = renderShell({ role: "owner", path: "/money" })
      const dock = await screen.findByRole("navigation", {
        name: "Money pages",
      })
      expect(within(dock).getAllByRole("link")).toHaveLength(4)
      expect(
        within(dock).getByRole("link", { name: "Reports" })
      ).toHaveAttribute("href", "/reports")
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
    }
    cleanup()
    window.localStorage.clear()
    {
      setViewport(320)
      const user = userEvent.setup()
      const mobileView = renderShell({ role: "cashier", path: "/money" })
      const dock = await screen.findByRole("navigation", {
        name: "Money pages",
      })
      expect(within(dock).getAllByRole("link")).toHaveLength(3)
      expect(
        within(dock).queryByRole("link", { name: "Accounting" })
      ).toBeNull()

      await user.click(screen.getByRole("button", { name: "Create in Money" }))
      expect(
        await screen.findByRole("menuitem", { name: "Take customer deposit" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("menuitem", { name: "Pay supplier" })
      ).toBeNull()
      expect(
        screen.queryByRole("menuitem", { name: "New accounting period" })
      ).toBeNull()
      mobileView.unmount()

      setViewport(1024)
      renderShell({ role: "owner", path: "/money" })
      await screen.findByRole("button", { name: "Money" })
      expect(
        screen.queryByRole("navigation", { name: "Money pages" })
      ).toBeNull()
    }
  })
})

describe("AppShell attention dots", () => {
  const dots = (element: HTMLElement) =>
    element.parentElement?.querySelectorAll('[data-slot="badge"]') ?? []

  it("dots the Money rail icon and Cash & payments row for an owner with overdue payments", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    alertsMock.value = [alertFor("overdue-receivables")]
    renderShell({ role: "owner", path: "/" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    const money = await within(rail).findByRole("button", {
      name: "Money, needs attention",
    })
    expect(dots(money)).toHaveLength(1)
    expect(dots(money)[0]).toHaveAttribute("aria-hidden", "true")
    // Nothing else in the rail has one.
    expect(rail.querySelectorAll('[data-slot="badge"]')).toHaveLength(1)

    await user.click(money)
    const row = screen.getByRole("link", {
      name: "Cash & payments, needs attention",
    })
    expect(dots(row)).toHaveLength(1)
    expect(screen.getByRole("link", { name: "Reports" })).toBeInTheDocument()
  })

  it("keeps the dot off for a cashier, who cannot see overdue payments", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    alertsMock.value = [alertFor("overdue-receivables")]
    renderShell({ role: "cashier", path: "/" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    await user.click(within(rail).getByRole("button", { name: "Money" }))
    expect(
      screen.getByRole("link", { name: "Cash & payments" })
    ).toBeInTheDocument()
    expect(document.querySelector('[data-slot="badge"]')).toBeNull()
  })

  it("dots no section for a page the person cannot open", async () => {
    setViewport(1024)
    alertsMock.value = [alertFor("reorder"), alertFor("approved-quotes")]
    renderShell({ role: "cashier", path: "/" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    // Quotes is open to everyone and still dots Sales; Purchase orders is
    // books-only and dots nothing for a cashier.
    await within(rail).findByRole("button", {
      name: "Sales, needs attention",
    })
    expect(
      within(rail).getByRole("button", { name: "Purchasing" })
    ).toBeInTheDocument()
    expect(rail.querySelectorAll('[data-slot="badge"]')).toHaveLength(1)
  })

  it("dots Kitchen for a cashier while table service is on", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    capabilitiesMock.value = { ...capabilitiesMock.value, table_service: true }
    alertsMock.value = [alertFor("kitchen"), alertFor("open-till")]
    renderShell({ role: "cashier", path: "/invoices" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    await within(rail).findByRole("button", { name: "Sales, needs attention" })
    expect(
      await screen.findByRole("link", { name: "Kitchen, needs attention" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Invoices" })).toBeInTheDocument()
    await user.click(within(rail).getByRole("button", { name: "Money" }))
    expect(
      screen.getByRole("link", { name: "Cash & payments" })
    ).toBeInTheDocument()
  })

  it("leaves warranty claims undotted when the shop turned warranties off", async () => {
    setViewport(1024)
    capabilitiesMock.value = { ...capabilitiesMock.value, warranties: false }
    alertsMock.value = [alertFor("warranty")]
    renderShell({ role: "owner", path: "/invoices" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    await screen.findByRole("link", { name: "Invoices" })
    await waitFor(() =>
      expect(
        within(rail).getByRole("button", { name: "Sales" })
      ).toBeInTheDocument()
    )
    expect(document.querySelector('[data-slot="badge"]')).toBeNull()
  })

  it("still dots the rail icon when the person hid the row", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    alertsMock.value = [alertFor("overdue-receivables")]
    renderShell({ role: "owner", path: "/" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    await user.click(
      await within(rail).findByRole("button", {
        name: "Money, needs attention",
      })
    )
    await user.click(
      screen.getByRole("button", { name: "Hide Cash & payments" })
    )
    expect(
      screen.queryByRole("link", { name: /Cash & payments/ })
    ).not.toBeInTheDocument()
    expect(
      within(rail).getByRole("button", { name: "Money, needs attention" })
    ).toBeInTheDocument()
  })

  it("dots the phone dock tab for the page", async () => {
    setViewport(390)
    alertsMock.value = [alertFor("overdue-receivables")]
    renderShell({ role: "owner", path: "/reports" })
    const dock = await screen.findByRole("navigation", { name: "Money pages" })
    const tab = await within(dock).findByRole("link", {
      name: "Cash & payments, needs attention",
    })
    expect(tab.querySelectorAll('[data-slot="badge"]')).toHaveLength(1)
    expect(
      within(dock).getByRole("link", { name: "Reports" })
    ).toBeInTheDocument()
  })
})

describe("AppShell Inventory mobile dock", () => {
  it("keeps key Inventory pages, opens creation flows and respects role, capability and desktop limits", async () => {
    {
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
      expect(
        within(dock).getByRole("link", { name: "Catalog" })
      ).toHaveAttribute("href", "/catalog")
      expect(
        within(dock).getByRole("link", { name: "Devices" })
      ).toHaveAttribute("href", "/devices")
      expect(
        within(dock).getByRole("link", { name: "Stock counts" })
      ).toHaveAttribute("href", "/stocktakes")
      expect(
        within(dock).getByRole("button", { name: "More Inventory pages" })
      ).toHaveAttribute("aria-current", "page")

      await user.click(
        within(dock).getByRole("button", { name: "More Inventory pages" })
      )
      expect(
        await screen.findByRole("menuitem", { name: "Stock history" })
      ).toHaveAttribute("aria-current", "page")
      // Four pages, then Arrange tabs.
      expect(screen.getAllByRole("menuitem")).toHaveLength(5)
      await user.click(
        screen.getByRole("menuitem", { name: "Stock corrections" })
      )
      expect(await screen.findByText("Adjustments body")).toBeInTheDocument()
      expect(history.location.pathname).toBe("/adjustments")
      expect(
        within(dock).getByRole("button", { name: "More Inventory pages" })
      ).toHaveAttribute("aria-current", "page")

      await user.click(within(dock).getByRole("link", { name: "Stock counts" }))
      expect(await screen.findByText("Stocktakes body")).toBeInTheDocument()
      expect(
        within(dock).getByRole("link", { name: "Stock counts" })
      ).toHaveAttribute("aria-current", "page")
      expect(
        within(dock).getByRole("button", { name: "More Inventory pages" })
      ).not.toHaveAttribute("aria-current")
    }
    cleanup()
    window.localStorage.clear()
    {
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
    }
    cleanup()
    window.localStorage.clear()
    {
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
    }
  })
})

describe("AppShell sidebar customization", () => {
  const memoryKey = "kawave.nav-memory:1:default"
  const customer = (id: number) => ({
    href: `/customers?customer=c${id}`,
    label: `Customer ${id}`,
    kind: "customer",
  })
  const savedMemory = () =>
    JSON.parse(window.localStorage.getItem(memoryKey) ?? "{}") as {
      pinned?: { href: string; customLabel?: string }[]
      recent?: unknown[]
      closedGroups?: string[]
      hiddenRows?: string[]
      dock?: Record<string, { order: string[]; hidden: string[] }>
    }

  it("shows six pins on Home, then all of them on request", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({
        pinned: [1, 2, 3, 4, 5, 6, 7, 8].map(customer),
        recent: [],
      })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    expect(
      await screen.findByRole("link", { name: "Customer 6" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Customer 7" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Show all (8)" }))
    expect(screen.getByRole("link", { name: "Customer 8" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Show fewer" }))
    expect(screen.queryByRole("link", { name: "Customer 8" })).toBeNull()
  })

  it("lists a pinned view on Home under its own name, opening its register with the view, and never marks it current", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({
        pinned: [
          {
            href: "/invoices?savedView=overdue",
            label: "Overdue invoices",
            kind: "view",
          },
        ],
        recent: [],
      })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    // Pins list under Home, so open Home's panel from the rail.
    await user.click(await screen.findByRole("button", { name: "Home" }))
    const link = await screen.findByRole("link", { name: "Overdue invoices" })
    expect(link).toHaveAttribute("href", "/invoices?savedView=overdue")
    // On its register the pin is not the current page: the key leaves the
    // address once the register has opened the view.
    expect(link).not.toHaveAttribute("aria-current")
  })

  it("hides a view pin for a page the role cannot open, and keeps it saved", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({
        pinned: [
          {
            href: "/accounting?view=accounts&savedView=mine",
            label: "My accounts",
            kind: "view",
          },
          {
            href: "/invoices?savedView=overdue",
            label: "Overdue invoices",
            kind: "view",
          },
        ],
        recent: [],
      })
    )
    renderShell({ role: "cashier", path: "/" })
    expect(
      await screen.findByRole("link", { name: "Overdue invoices" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "My accounts" })).toBeNull()
    expect(savedMemory().pinned?.map((entry) => entry.href)).toEqual([
      "/accounting?view=accounts&savedView=mine",
      "/invoices?savedView=overdue",
    ])
  })

  it("renames a pinned record from its menu", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ pinned: [customer(1)], recent: [] })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    await user.click(
      await screen.findByRole("button", { name: "Customer 1 options" })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }))
    const field = await screen.findByRole("textbox", {
      name: "Name for Customer 1",
    })
    await user.clear(field)
    await user.type(field, "Best customer{Enter}")
    expect(
      await screen.findByRole("link", { name: /Best customer/ })
    ).toBeInTheDocument()
    expect(savedMemory().pinned?.[0]?.customLabel).toBe("Best customer")
  })

  it("returns focus to a pin's link after Rename ends by key, not by clicking away", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ pinned: [customer(1), customer(2)], recent: [] })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    const rename = async (name: string) => {
      await user.click(
        await screen.findByRole("button", { name: `${name} options` })
      )
      await user.click(await screen.findByRole("menuitem", { name: "Rename" }))
      return screen.findByRole("textbox", { name: `Name for ${name}` })
    }

    const first = await rename("Customer 1")
    await user.type(first, " renamed{Enter}")
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Customer 1 renamed" })
      ).toHaveFocus()
    )

    const second = await rename("Customer 2")
    await user.type(second, " changed{Escape}")
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Customer 2" })).toHaveFocus()
    )
    expect(screen.queryByRole("link", { name: /changed/ })).toBeNull()

    // Clicking away keeps focus where the person put it.
    const third = await rename("Customer 2")
    await user.type(third, " kept")
    await user.click(screen.getByRole("button", { name: "Home" }))
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Customer 2 kept" })
      ).toBeVisible()
    )
    expect(
      screen.getByRole("link", { name: "Customer 2 kept" })
    ).not.toHaveFocus()
  })

  it("keeps focus in the list after Unpin: next pin, else the previous, else the heading menu", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({
        pinned: [customer(1), customer(2), customer(3)],
        recent: [],
      })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    const unpin = async (name: string) => {
      await user.click(
        await screen.findByRole("button", { name: `${name} options` })
      )
      await user.click(await screen.findByRole("menuitem", { name: "Unpin" }))
    }

    await unpin("Customer 2")
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Customer 3" })).toHaveFocus()
    )
    // The last row hands focus to the one before it.
    await unpin("Customer 3")
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Customer 1" })).toHaveFocus()
    )
    // The only pin left: the Pinned heading's menu keeps focus in the panel.
    await unpin("Customer 1")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "More for Pinned" })
      ).toHaveFocus()
    )
  })

  it("remembers a closed Recent and clears it", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ pinned: [], recent: [customer(3)] })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    expect(
      await screen.findByRole("link", { name: "Customer 3" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "More for Recent" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Clear recent" })
    )
    expect(screen.queryByRole("link", { name: "Customer 3" })).toBeNull()
    expect(savedMemory().recent).toEqual([])
  })

  it("hides Recent from its menu and shows it again from Hidden", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ pinned: [], recent: [customer(3)] })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/" })
    expect(
      await screen.findByRole("link", { name: "Customer 3" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "More for Recent" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Hide from sidebar" })
    )
    expect(screen.queryByRole("link", { name: "Customer 3" })).toBeNull()
    expect(savedMemory().hiddenRows).toEqual(["group:recent"])
    // Hiding keeps the records themselves.
    expect(savedMemory().recent).toHaveLength(1)

    await user.click(screen.getByRole("button", { name: "Hidden (1)" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Show Recent" })
    )
    expect(
      await screen.findByRole("link", { name: "Customer 3" })
    ).toBeInTheDocument()
    expect(savedMemory().hiddenRows).toEqual([])
  })

  it("hides a page row, lists it under Hidden and shows it again", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    const panel = await screen.findByRole("navigation", { name: "Sales" })
    expect(
      within(panel).queryByRole("button", { name: /Hidden/ })
    ).not.toBeInTheDocument()

    await user.click(within(panel).getByRole("button", { name: "Hide Quotes" }))
    expect(
      within(panel).queryByRole("link", { name: "Quotes" })
    ).not.toBeInTheDocument()
    expect(savedMemory().hiddenRows).toEqual(["page:/quotes"])

    await user.click(within(panel).getByRole("button", { name: "Hidden (1)" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Show Quotes" })
    )
    expect(within(panel).getByRole("link", { name: "Quotes" })).toHaveAttribute(
      "href",
      "/quotes"
    )
    expect(
      within(panel).queryByRole("button", { name: /Hidden/ })
    ).not.toBeInTheDocument()
    expect(savedMemory().hiddenRows).toEqual([])
  })

  it("keeps the open page showing when it is hidden, and never hides the last page", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ hiddenRows: ["page:/invoices", "page:/quotes"] })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    const panel = await screen.findByRole("navigation", { name: "Sales" })
    // The open page shows, offering Show instead of Hide; the other hidden
    // page is the only one counted.
    expect(
      within(panel).getByRole("link", { name: "Invoices" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(panel).queryByRole("button", { name: "Hide Invoices" })
    ).toBeNull()
    expect(
      within(panel).queryByRole("link", { name: "Quotes" })
    ).not.toBeInTheDocument()
    expect(
      within(panel).getByRole("button", { name: "Hidden (1)" })
    ).toBeInTheDocument()
    await user.click(
      within(panel).getByRole("button", { name: "Show Invoices" })
    )
    expect(savedMemory().hiddenRows).toEqual(["page:/quotes"])

    // A single page has nothing to hide it behind.
    cleanup()
    window.localStorage.clear()
    renderShell({ role: "cashier", path: "/suppliers" })
    const purchasing = await screen.findByRole("navigation", {
      name: "Purchasing",
    })
    expect(
      within(purchasing).getByRole("link", { name: "Suppliers" })
    ).toBeInTheDocument()
    expect(
      within(purchasing).queryByRole("button", { name: /^Hide / })
    ).toBeNull()
  })

  it("hides the Stock fold and Home's Dashboard row, never the open page", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/catalog" })
    const panel = await screen.findByRole("navigation", { name: "Inventory" })
    await user.click(
      within(panel).getByRole("button", { name: "More for Stock" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Hide from sidebar" })
    )
    expect(
      within(panel).queryByRole("button", { name: "Stock" })
    ).not.toBeInTheDocument()
    expect(savedMemory().hiddenRows).toEqual(["group:stock"])
    await user.click(within(panel).getByRole("button", { name: "Hidden (1)" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Show Stock" })
    )
    expect(
      within(panel).getByRole("button", { name: "Stock" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Home" }))
    const home = await screen.findByRole("navigation", { name: "Home" })
    // Home opens on Today, the open page, which stays; Dashboard hides.
    expect(
      within(home).queryByRole("button", { name: "Hide Today" })
    ).toBeNull()
    await user.click(
      within(home).getByRole("button", { name: "Hide Dashboard" })
    )
    expect(
      within(home).queryByRole("link", { name: "Dashboard" })
    ).not.toBeInTheDocument()
    expect(savedMemory().hiddenRows).toEqual(["page:/dashboard"])
  })

  it("lists Agents after Dashboard with a New badge, hidden while Agents is open", async () => {
    setViewport(1024)
    renderShell({ role: "owner", path: "/" })
    const home = await screen.findByRole("navigation", { name: "Home" })
    const links = within(home)
      .getAllByRole("link")
      .map((link) => link.textContent)
    expect(links.indexOf("Agents New")).toBe(links.indexOf("Dashboard") + 1)
    expect(
      within(home).getByRole("link", { name: "Agents New" })
    ).toHaveAttribute("href", "/agents")

    cleanup()
    renderShell({ role: "owner", path: "/agents" })
    const open = await screen.findByRole("navigation", { name: "Home" })
    expect(within(open).getByRole("link", { name: "Agents" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(within(open).queryByText("New")).toBeNull()
  })

  it("leaves Agents out for a job the shop has not let use them", async () => {
    setViewport(1024)
    agentsMock.answer = async () => ({
      agents: [],
      settings: { keep_days: 90, allowed_roles: ["owner"], version: 1 },
      can_manage: false,
    })
    renderShell({ role: "cashier", path: "/" })
    const home = await screen.findByRole("navigation", { name: "Home" })
    await waitFor(() =>
      expect(within(home).queryByRole("link", { name: /Agents/ })).toBeNull()
    )

    cleanup()
    agentsMock.answer = async () => ({
      agents: [],
      settings: {
        keep_days: 90,
        allowed_roles: ["owner", "cashier"],
        version: 1,
      },
      can_manage: false,
    })
    renderShell({ role: "cashier", path: "/" })
    expect(
      await within(
        await screen.findByRole("navigation", { name: "Home" })
      ).findByRole("link", { name: "Agents New" })
    ).toBeInTheDocument()
  })

  describe("the Ask button", () => {
    const helper = {
      id: "helper",
      name: "Shop helper",
      job: "",
      colour: "#005f7a",
      model: "balanced",
      tone: "friendly",
      can_read: [],
      instructions: "",
      always_know: "",
      enabled: true,
      is_default: true,
      position: 0,
      version: 1,
      archived_at: null,
    }
    const answer =
      (agents: Array<typeof helper>, allowed = ["owner", "cashier"]) =>
      async () => ({
        agents,
        settings: { keep_days: 90, allowed_roles: allowed, version: 1 },
        can_manage: false,
      })
    const askButton = () => screen.queryByRole("button", { name: "Ask" })

    it("shows on pages once an agent can be asked, and not while one is open", async () => {
      setViewport(1440)
      // The message box measures itself; jsdom has no ResizeObserver.
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        }
      )
      agentsMock.answer = answer([helper])
      const user = userEvent.setup()
      renderShell({ role: "owner", path: "/invoices" })
      await user.click(await screen.findByRole("button", { name: "Ask" }))
      expect(askButton()).toBeNull()
      const card = await screen.findByRole(
        "complementary",
        { name: "Shop helper" },
        { timeout: 5000 }
      )
      // Moving on keeps the agent open beside the next page.
      await user.click(screen.getByRole("link", { name: "Quotes" }))
      expect(await screen.findByText("Quotes body")).toBeInTheDocument()
      expect(card).toBeInTheDocument()
      expect(askButton()).toBeNull()

      await user.click(within(card).getByRole("button", { name: "Close chat" }))
      expect(askButton()).toBeInTheDocument()
    })

    it.each([
      ["no agents are set up", []],
      ["every agent is switched off", [{ ...helper, enabled: false }]],
      ["the agents are in Trash", [{ ...helper, archived_at: "2026-12-01" }]],
    ])("stays away while %s", async (_case, agents) => {
      setViewport(1440)
      const read = vi.fn(answer(agents as Array<typeof helper>))
      agentsMock.answer = read
      renderShell({ role: "owner", path: "/invoices" })
      await screen.findByText("Invoices body")
      await waitFor(() => expect(read).toHaveBeenCalled())
      await act(async () => {
        await read.mock.results[0].value
      })
      expect(askButton()).toBeNull()
    })

    it("stays away before the agents list has loaded", async () => {
      setViewport(1440)
      let finish = () => {}
      agentsMock.answer = () =>
        new Promise((resolve) => {
          finish = () => void answer([helper])().then(resolve)
        })
      renderShell({ role: "owner", path: "/invoices" })
      await screen.findByText("Invoices body")
      expect(askButton()).toBeNull()
      act(() => finish())
      expect(
        await screen.findByRole("button", { name: "Ask" })
      ).toBeInTheDocument()
    })

    it("stays away on the Agents pages, which ask already", async () => {
      setViewport(1440)
      agentsMock.answer = answer([helper])
      renderShell({ role: "owner", path: "/agents" })
      const leave = await screen.findByRole("link", {
        name: "Leave the agents",
      })
      await act(() => new Promise((done) => setTimeout(done, 50)))
      expect(askButton()).toBeNull()
      // The list has loaded: the next page shows the button at once.
      await userEvent.click(leave)
      expect(
        await screen.findByRole("button", { name: "Ask" })
      ).toBeInTheDocument()
    })

    it("stays away from a job the shop has not let use agents", async () => {
      setViewport(1440)
      agentsMock.answer = answer([helper], ["owner"])
      renderShell({ role: "cashier", path: "/invoices" })
      const home = await screen.findByRole("navigation", { name: "Sections" })
      expect(home).toBeInTheDocument()
      await act(() => new Promise((done) => setTimeout(done, 50)))
      expect(askButton()).toBeNull()
    })

    it("stays away from a job with one page, whose agents are never read", async () => {
      setViewport(1440)
      const read = vi.fn(answer([helper]))
      agentsMock.answer = read
      renderShell({ role: "cashier", job: "kitchen", path: "/kitchen" })
      await act(() => new Promise((done) => setTimeout(done, 50)))
      expect(askButton()).toBeNull()
      expect(read).not.toHaveBeenCalled()
    })
  })

  it("offers Hide on no rail icon, Home or Settings row", async () => {
    setViewport(1024)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    const rail = await screen.findByRole("navigation", { name: "Sections" })
    expect(within(rail).queryByRole("button", { name: /Hide/ })).toBeNull()

    await user.click(within(rail).getByRole("button", { name: "Settings" }))
    const settings = await screen.findByRole("navigation", { name: "Settings" })
    expect(within(settings).queryByRole("button", { name: /Hide/ })).toBeNull()
    expect(
      within(settings).queryByRole("button", { name: /Hidden/ })
    ).toBeNull()
  })

  it("resets the sidebar from the Hidden menu and puts it back on Undo", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({
        pinned: [],
        recent: [customer(3)],
        hiddenRows: ["page:/quotes", "group:recent"],
        hiddenSell: ["cat-old"],
        closedGroups: ["recent"],
      })
    )
    const add = vi.spyOn(toastManager, "add")
    try {
      const user = userEvent.setup()
      renderShell({ role: "owner", path: "/invoices" })
      const panel = await screen.findByRole("navigation", { name: "Sales" })
      expect(
        within(panel).queryByRole("link", { name: "Quotes" })
      ).not.toBeInTheDocument()

      await user.click(
        within(panel).getByRole("button", { name: "Hidden (1)" })
      )
      await user.click(
        await screen.findByRole("menuitem", { name: "Reset sidebar" })
      )
      expect(within(panel).getByRole("link", { name: "Quotes" })).toBeVisible()
      expect(savedMemory().hiddenRows).toEqual([])
      expect(savedMemory().closedGroups).toEqual([])
      expect((savedMemory() as { hiddenSell?: string[] }).hiddenSell).toEqual(
        []
      )
      // Pins and Recent stay.
      expect(savedMemory().recent).toHaveLength(1)

      const toastOptions = add.mock.calls.at(-1)?.[0] as {
        title: string
        actionProps: { onClick: (event: unknown) => void }
      }
      expect(toastOptions.title).toBe("Sidebar reset.")
      act(() => toastOptions.actionProps.onClick({ defaultPrevented: false }))
      expect(savedMemory().hiddenRows).toEqual(["page:/quotes", "group:recent"])
      expect(savedMemory().closedGroups).toEqual(["recent"])
      await waitFor(() =>
        expect(
          within(panel).queryByRole("link", { name: "Quotes" })
        ).not.toBeInTheDocument()
      )
    } finally {
      add.mockRestore()
    }
  })

  it("opens Reset sidebar on a right-click of the panel's background but not of a link", async () => {
    setViewport(1024)
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ hiddenRows: ["page:/quotes"] })
    )
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/invoices" })
    const panel = await screen.findByRole("navigation", { name: "Sales" })

    // A link row keeps the browser's own menu.
    const linkEvent = fireEvent.contextMenu(
      within(panel).getByRole("link", { name: "Invoices" })
    )
    expect(linkEvent).toBe(true)
    expect(screen.queryByRole("menuitem", { name: "Reset sidebar" })).toBeNull()

    const content = document.querySelector('[data-slot="sidebar-content"]')!
    expect(fireEvent.contextMenu(content, { clientX: 40, clientY: 200 })).toBe(
      false
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Reset sidebar" })
    )
    expect(savedMemory().hiddenRows).toEqual([])
    await waitFor(() =>
      expect(
        screen.queryByRole("menuitem", { name: "Reset sidebar" })
      ).toBeNull()
    )
  })

  it("arranges the phone dock and keeps it for the person", async () => {
    setViewport(390)
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/catalog" })
    const dock = await screen.findByRole("navigation", {
      name: "Inventory pages",
    })
    await user.click(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Arrange tabs" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "Inventory tabs",
    })
    // The name flips between Move to More and Show in dock, so the button
    // is not also a toggle.
    expect(
      within(drawer)
        .getByRole("button", { name: "Show in dock: Stock history" })
        .hasAttribute("aria-pressed")
    ).toBe(false)
    // Stock history moves into the dock; Devices goes to More.
    await user.click(
      within(drawer).getByRole("button", {
        name: "Show in dock: Stock history",
      })
    )
    await user.click(
      within(drawer).getByRole("button", { name: "Move to More: Devices" })
    )
    await user.click(
      within(drawer).getByRole("button", { name: "Move up: Stock history" })
    )
    await user.click(within(drawer).getByRole("button", { name: "Done" }))

    expect(
      within(dock)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual(["/catalog", "/stock-movements", "/stocktakes"])
    expect(savedMemory().dock?.inventory?.hidden).toContain("/devices")

    await user.click(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Arrange tabs" })
    )
    const again = await screen.findByRole("dialog", { name: "Inventory tabs" })
    await user.click(within(again).getByRole("button", { name: "Reset" }))
    await user.click(within(again).getByRole("button", { name: "Done" }))
    expect(
      within(dock)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual(["/catalog", "/devices", "/stocktakes"])
    expect(savedMemory().dock?.inventory).toBeUndefined()
  })

  it("closes the arrange drawer when the dock leaves, so it stays closed on returning to a phone", async () => {
    // The width changes under the shell, so the viewport hook is told.
    const changes = new Set<() => void>()
    const resize = (width: number) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      act(() => changes.forEach((notify) => notify()))
    }
    setViewport(390)
    const base = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: base(query).matches,
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) =>
        changes.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        changes.delete(listener),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
    const user = userEvent.setup()
    renderShell({ role: "owner", path: "/catalog" })
    const dock = await screen.findByRole("navigation", {
      name: "Inventory pages",
    })
    await user.click(
      within(dock).getByRole("button", { name: "More Inventory pages" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Arrange tabs" })
    )
    await screen.findByRole("dialog", { name: "Inventory tabs" })

    resize(1024)
    await waitFor(() =>
      expect(
        screen.queryByRole("navigation", { name: "Inventory pages" })
      ).toBeNull()
    )
    resize(390)
    await screen.findByRole("navigation", { name: "Inventory pages" })
    expect(screen.queryByRole("dialog", { name: "Inventory tabs" })).toBeNull()
  })

  it("keeps More for Arrange tabs on a dock with no + menu", async () => {
    setViewport(390)
    const user = userEvent.setup()
    // No purchase or contacts permission: Purchasing has nothing to create.
    renderShell({ role: "accountant", path: "/purchases", permissions: [] })
    const dock = await screen.findByRole("navigation", {
      name: "Purchasing pages",
    })
    expect(
      screen.queryByRole("button", { name: "Create in Purchasing" })
    ).toBeNull()
    await user.click(
      within(dock).getByRole("button", { name: "More Purchasing pages" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Arrange tabs" })
    ).toBeInTheDocument()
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
      screen.getByRole("button", { name: /^Account menu for owner,/ })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }))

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
})

const LONGEST_USERNAME = "u".repeat(32)

describe("AppShell authenticated chrome", () => {
  it("has one main landmark, no header, a compact no-print toggle and the full username in the account menu", async () => {
    setViewport(1024)
    renderShell()
    await screen.findByRole("button", { name: "Sales" })
    expect(screen.getAllByRole("main")).toHaveLength(1)
    expect(screen.getByRole("main")).toHaveAttribute("id", "main")
    // Print regression: the sidebar and the toggle never print.
    expect(
      document.querySelector('[data-slot="sidebar-container"]')
    ).toHaveClass("no-print")
    expect(
      within(screen.getByRole("main")).getByRole("button", {
        name: "Toggle Sidebar",
      })
    ).toHaveClass("no-print")
    cleanup()

    setViewport(320)
    const user = userEvent.setup()
    renderShell({ role: "accountant", username: LONGEST_USERNAME })
    const toggle = await screen.findByRole("button", { name: "Toggle Sidebar" })
    expect(document.querySelector("header")).toBeNull()
    expect(screen.getByRole("main")).toContainElement(toggle)
    expect(toggle).toHaveClass("md:hidden")

    await user.click(toggle)
    const trigger = screen.getByRole("button", {
      name: new RegExp(`^Account menu for ${LONGEST_USERNAME},`),
    })
    await user.click(trigger)
    const menu = await screen.findByRole("menu")
    expect(within(menu).getByText(LONGEST_USERNAME)).toBeVisible()
    expect(
      within(menu).getByRole("menuitem", { name: "Sign out" })
    ).toBeVisible()
  })
})
