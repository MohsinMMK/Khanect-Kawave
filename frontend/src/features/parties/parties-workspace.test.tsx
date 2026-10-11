import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { act } from "react"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { Role } from "@/lib/types"

import { SidebarProvider } from "@/components/ui/sidebar"

import { PartiesListPage, PartyDetailView } from "./parties-workspace"
import { keys } from "@/lib/query-keys"

const authState = { role: "accountant" as Role }

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const supplier = {
  id: "p1",
  display_name: "Acme",
  is_customer: false,
  is_supplier: true,
  notes: "keep-me",
  is_active: false,
}

function renderParty() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <Outlet />
        </SidebarProvider>
      </QueryClientProvider>
    ),
  })
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <p>Home page</p>,
  })
  const partiesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/parties",
    component: () => <PartyDetailView partyId="p1" />,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([homeRoute, partiesRoute]),
    history: createMemoryHistory({ initialEntries: ["/parties"] }),
  })
  return render(<RouterProvider router={router} />)
}

function renderPartiesList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <Outlet />
        </SidebarProvider>
      </QueryClientProvider>
    ),
  })
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <p>Home page</p>,
  })
  const partiesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/parties",
    component: PartiesListPage,
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Document</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([homeRoute, partiesRoute, documentRoute]),
    history: createMemoryHistory({ initialEntries: ["/parties"] }),
  })
  const view = render(<RouterProvider router={router} />)
  return Object.assign(view, { queryClient })
}

describe("PartyDetailView", () => {
  beforeEach(() => {
    authState.role = "accountant"
  })

  it("preserves supplier-only, inactive, and notes on save", async () => {
    const patches: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (url.includes("/statement")) {
          return json([])
        }
        if (url.endsWith("/api/parties/p1") && init?.method === "PATCH") {
          patches.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          return json({ ...supplier, ...(patches.at(-1) as object) })
        }
        if (url.endsWith("/api/parties/p1")) {
          return json(supplier)
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderParty()
    expect(await screen.findByText("keep-me")).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Acme", level: 1 })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole("heading", { name: "Transaction history", level: 2 })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Supplier account", level: 2 })
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole("link", { name: "Back to customers and suppliers" })
        .every((link) => link.getAttribute("href") === "/parties")
    ).toBe(true)
    await user.click(
      await screen.findByRole("button", { name: "Edit details" })
    )
    expect(await screen.findByDisplayValue("keep-me")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(patches[0]).toEqual({
      display_name: "Acme",
      is_customer: false,
      is_supplier: true,
      notes: "keep-me",
      phone: "",
      email: "",
      customer_group_id: null,
      customer_payment_terms_days: null,
      supplier_payment_terms_days: null,
    })
  })

  it("skips statement fetch for cashier and shows role empty state", async () => {
    authState.role = "cashier"
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/activity"))
          return json({ rows: [], has_more: false })
        urls.push(url)
        if (url.endsWith("/api/parties/p1")) {
          return json(supplier)
        }
        return json({ error: { code: "forbidden", message: "no" } }, 403)
      })
    )
    renderParty()
    expect(await screen.findByText("keep-me")).toBeInTheDocument()
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Edit details" }))
    expect(await screen.findByDisplayValue("keep-me")).toBeInTheDocument()
    expect(
      await screen.findByText(
        /Account documents are for the owner and accountant/i
      )
    ).toBeInTheDocument()
    expect(urls.some((url) => url.includes("/statement"))).toBe(false)
    // An archived supplier offers no sales entry points to a cashier.
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull()
  })

  it("starts a new invoice or quote for an active customer from the profile", async () => {
    authState.role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties/p1"))
          return json({
            ...supplier,
            display_name: "Maya Stores",
            is_customer: true,
            is_supplier: false,
            is_active: true,
          })
        return json({ error: { code: "forbidden", message: "no" } }, 403)
      })
    )
    renderParty()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "More actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "New invoice" })
    ).toHaveAttribute("href", "/invoices/new?customer=p1")
    expect(screen.getByRole("menuitem", { name: "New quote" })).toHaveAttribute(
      "href",
      "/quotes/new?customer=p1"
    )
    // Archiving stays owner-only.
    expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull()
  })
})

describe("PartiesListPage", () => {
  const parties = [
    {
      id: "gulf",
      display_name: "Gulf Devices W.L.L.",
      is_customer: true,
      is_supplier: true,
      notes: "Preferred wholesale partner.",
      is_active: true,
    },
    {
      id: "al-noor",
      display_name: "Al Noor Mobile Trading",
      is_customer: false,
      is_supplier: true,
      notes: "",
      is_active: true,
    },
    {
      id: "fatima",
      display_name: "Fatima Al-Sabah",
      is_customer: true,
      is_supplier: false,
      notes: "",
      is_active: true,
    },
    {
      id: "omar",
      display_name: "Omar Electronics",
      is_customer: true,
      is_supplier: false,
      notes: "Archived account.",
      is_active: false,
    },
  ]
  const statementByParty = {
    gulf: [
      {
        document_id: "sale-1",
        doc_type: "sale",
        doc_number: "INV-1042",
        posted_at: "2026-09-10T10:00:00Z",
        entry_kind: "receivable",
        amount: "2300.00",
        open_amount: "800.00",
      },
      {
        document_id: "purchase-1",
        doc_type: "supplier_purchase",
        doc_number: "BILL-087",
        posted_at: "2026-09-08T10:00:00Z",
        entry_kind: "payable",
        amount: "4100.00",
        open_amount: "1200.00",
      },
      {
        document_id: "deposit-1",
        doc_type: "customer_receipt",
        doc_number: "DEP-021",
        posted_at: "2026-09-11T10:00:00Z",
        entry_kind: "customer_deposit",
        amount: "500.00",
        open_amount: "0.00",
      },
      {
        document_id: "advance-1",
        doc_type: "supplier_payment",
        doc_number: "ADV-009",
        posted_at: "2026-09-07T10:00:00Z",
        entry_kind: "supplier_advance",
        amount: "350.00",
        open_amount: "350.00",
      },
    ],
    "al-noor": [
      {
        document_id: "legacy-sale",
        doc_type: "sale",
        doc_number: "INV-LEGACY",
        posted_at: "2026-08-10T10:00:00Z",
        entry_kind: "receivable",
        amount: "200.00",
        open_amount: "100.00",
      },
    ],
    fatima: [
      {
        document_id: "legacy-purchase",
        doc_type: "supplier_purchase",
        doc_number: "BILL-LEGACY",
        posted_at: "2026-08-08T10:00:00Z",
        entry_kind: "payable",
        amount: "300.00",
        open_amount: "50.00",
      },
    ],
    omar: [],
  }

  beforeEach(() => {
    authState.role = "accountant"
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    })
  })

  it("filters the directory and keeps the desktop account panel in sync", async () => {
    const consoleError = vi.spyOn(console, "error")
    const requestedUrls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        requestedUrls.push(input)
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties")) return json(parties)
        const statementMatch = input.match(
          /\/api\/parties\/([^/]+)\/statement$/
        )
        if (statementMatch) {
          const partyId = statementMatch[1] as keyof typeof statementByParty
          return json(statementByParty[partyId] ?? [])
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()

    renderPartiesList()

    expect(await screen.findAllByText("Gulf Devices W.L.L.")).toHaveLength(2)
    const roleFilters = screen.getByRole("tablist", {
      name: "Filter by role",
    })
    const statusFilters = screen.getByRole("tablist", {
      name: "Filter by status",
    })
    expect(within(roleFilters).getAllByRole("tab")).toHaveLength(3)
    expect(within(roleFilters).queryByRole("tab", { name: "Both" })).toBeNull()
    expect(within(statusFilters).getAllByRole("tab")).toHaveLength(2)
    expect(await screen.findAllByText("INV-1042")).toHaveLength(2)
    expect(screen.getAllByText("BILL-087")).toHaveLength(2)
    const customerAccount = screen
      .getByRole("heading", { name: "Customer account" })
      .closest("section")
    const supplierAccount = screen
      .getByRole("heading", { name: "Supplier account" })
      .closest("section")
    expect(customerAccount).not.toBeNull()
    expect(supplierAccount).not.toBeNull()
    expect(within(customerAccount!).getAllByText("DEP-021")).toHaveLength(2)
    expect(within(customerAccount!).queryByText("ADV-009")).toBeNull()
    expect(within(supplierAccount!).getAllByText("ADV-009")).toHaveLength(2)
    expect(within(supplierAccount!).queryByText("DEP-021")).toBeNull()

    await user.click(
      screen.getByRole("button", {
        name: "View Al Noor Mobile Trading — Supplier, Active",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Al Noor Mobile Trading" })
    ).toBeInTheDocument()
    expect(
      requestedUrls.some((url) => url.endsWith("/al-noor/statement"))
    ).toBe(true)
    expect(
      await screen.findByRole("heading", { name: "Customer account" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("INV-LEGACY")).toHaveLength(2)

    await user.click(screen.getByRole("tab", { name: "Customer" }))
    expect(
      screen.getByRole("button", {
        name: "View Gulf Devices W.L.L. — Both, Active",
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Al Noor Mobile Trading — Supplier, Active",
      })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Supplier" }))
    expect(
      screen.getByRole("button", {
        name: "View Gulf Devices W.L.L. — Both, Active",
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Fatima Al-Sabah — Customer, Active",
      })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Customer" }))
    await user.click(
      screen.getByRole("button", {
        name: "View Fatima Al-Sabah — Customer, Active",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Supplier account" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("BILL-LEGACY")).toHaveLength(2)

    await user.click(screen.getByRole("tab", { name: "Inactive" }))
    expect(
      screen.getByRole("button", {
        name: "View Omar Electronics — Customer, Inactive",
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Fatima Al-Sabah — Customer, Active",
      })
    ).not.toBeInTheDocument()
    expect(
      consoleError.mock.calls.filter(
        ([message]) =>
          typeof message === "string" &&
          message.includes("Encountered two children with the same key")
      )
    ).toHaveLength(0)
  })

  it("announces mobile row context and validates at least one create role", async () => {
    const requests: { url: string; method: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        requests.push({ url: input, method: init?.method ?? "GET" })
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties")) return json(parties)
        return json([])
      })
    )
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const user = userEvent.setup()

    renderPartiesList()

    expect(
      await screen.findByRole("link", {
        name: "Open Gulf Devices W.L.L. — Both, Active",
      })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Add customer or supplier" })
    )
    await user.click(screen.getByRole("checkbox", { name: "Customer" }))
    expect(
      screen.getByText("Choose Customer, Supplier, or both.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()

    await user.click(screen.getByRole("checkbox", { name: "Supplier" }))
    expect(
      screen.queryByText("Choose Customer, Supplier, or both.")
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
    expect(requests.every((request) => request.method === "GET")).toBe(true)
  })

  it("opens a profile route at tablet width instead of stacking the account reader", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 900,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/parties")) return json(parties)
        return json([])
      })
    )

    renderPartiesList()

    expect(
      await screen.findByRole("link", {
        name: "Open Gulf Devices W.L.L. — Both, Active",
      })
    ).toHaveAttribute("href", "/parties/gulf")
    expect(
      screen.queryByRole("heading", { name: "Customer account" })
    ).not.toBeInTheDocument()
  })

  it("can clear a customer-group choice before creating a party", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties")) return json(parties)
        if (input.endsWith("/api/customer-groups")) {
          return json([
            {
              id: "vip",
              name: "VIP",
              price_group_id: null,
              price_group_name: null,
              payment_terms_days: 30,
              is_active: true,
            },
          ])
        }
        if (input.includes("/statement")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPartiesList()
    await screen.findAllByText("Gulf Devices W.L.L.")
    await user.click(
      screen.getByRole("button", { name: "Add customer or supplier" })
    )
    await user.click(screen.getByRole("button", { name: "More details" }))
    const customerGroup = screen.getByRole("combobox", {
      name: "Customer group",
    })
    await user.click(customerGroup)
    await user.click(await screen.findByRole("option", { name: "VIP" }))
    expect(customerGroup).toHaveTextContent("VIP")
    await user.click(customerGroup)
    await user.click(
      await screen.findByRole("option", { name: "Default or base price" })
    )
    expect(customerGroup).toHaveTextContent("Default or base price")
  })

  it("keeps the explicit selection unavailable instead of swapping to another account after a same-filter refresh", async () => {
    const liveParties: typeof parties = [...parties]
    const requestedUrls: string[] = []
    const methods: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        requestedUrls.push(input)
        methods.push(init?.method ?? "GET")
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/customer-groups")) return json([])
        if (input.endsWith("/api/parties")) return json(liveParties)
        const statementMatch = input.match(
          /\/api\/parties\/([^/]+)\/statement$/
        )
        if (statementMatch) {
          const partyId = statementMatch[1] as keyof typeof statementByParty
          return json(statementByParty[partyId] ?? [])
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPartiesList()
    const refreshParties = async (): Promise<void> => {
      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: keys.parties })
      })
    }

    expect(
      await screen.findByRole("heading", { name: "Gulf Devices W.L.L." })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", {
        name: "View Al Noor Mobile Trading — Supplier, Active",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Al Noor Mobile Trading" })
    ).toBeInTheDocument()

    liveParties.splice(
      liveParties.findIndex((party) => party.id === "al-noor"),
      1
    )
    const collectionUrlsBefore: string[] = requestedUrls.filter((url) =>
      url.endsWith("/api/parties")
    )
    expect(collectionUrlsBefore.length).toBeGreaterThan(0)
    await refreshParties()
    const collectionUrls: string[] = requestedUrls.filter((url) =>
      url.endsWith("/api/parties")
    )
    expect(collectionUrls.length).toBeGreaterThan(collectionUrlsBefore.length)
    expect(collectionUrls.at(-1)).toBe(collectionUrlsBefore[0])

    expect(
      await screen.findByText("Selected account unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/no longer in the current results/)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Gulf Devices W.L.L." })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Al Noor Mobile Trading" })
    ).not.toBeInTheDocument()
    expect(document.querySelector('button[aria-pressed="true"]')).toBeNull()
    expect(methods.every((method) => method === "GET")).toBe(true)

    liveParties.splice(1, 0, parties[1])
    await refreshParties()
    expect(
      await screen.findByRole("heading", { name: "Al Noor Mobile Trading" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Selected account unavailable")
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole("button", {
        name: "View Gulf Devices W.L.L. — Both, Active",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Gulf Devices W.L.L." })
    ).toBeInTheDocument()
  })

  it("keeps the explicit account selection when its row reorders within a same-filter refresh", async () => {
    const liveParties: typeof parties = [...parties]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/customer-groups")) return json([])
        if (input.endsWith("/api/parties")) return json(liveParties)
        const statementMatch = input.match(
          /\/api\/parties\/([^/]+)\/statement$/
        )
        if (statementMatch) {
          const partyId = statementMatch[1] as keyof typeof statementByParty
          return json(statementByParty[partyId] ?? [])
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPartiesList()
    await user.click(
      await screen.findByRole("button", {
        name: "View Al Noor Mobile Trading — Supplier, Active",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Al Noor Mobile Trading" })
    ).toBeInTheDocument()

    liveParties.reverse()
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: keys.parties })
    })
    expect(
      await screen.findByRole("button", {
        name: "View Gulf Devices W.L.L. — Both, Active",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Al Noor Mobile Trading" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Selected account unavailable")
    ).not.toBeInTheDocument()
  })
})

describe("saved commercial party profile", () => {
  it("shows current identity and submits explicit clearing without overwriting untouched rich facts", async () => {
    const saved = {
      ...supplier,
      legal_name: "Acme WLL",
      address: "Building 10\nDoha",
      contact_name: "Purchasing contact",
    }
    const patches: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/parties/p1")) {
          if (init?.method === "PATCH") {
            if (typeof init.body !== "string")
              throw new Error("Expected the party PATCH body to be JSON text")
            patches.push(JSON.parse(init.body) as Record<string, unknown>)
          }
          return json(saved)
        }
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    renderParty()
    expect(await screen.findByText("Acme WLL")).toBeInTheDocument()
    expect(screen.getByText("Purchasing contact")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Current profile. Issued documents preserve their recorded details."
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Edit details" }))
    expect(screen.getByRole("radio", { name: "Person" })).not.toBeChecked()
    expect(screen.getByRole("radio", { name: "Company" })).not.toBeChecked()
    const address = await screen.findByLabelText("Address (optional)")
    await user.clear(address)
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(patches[0]).toMatchObject({ address: null })
    expect(patches[0]).not.toHaveProperty("legal_name")
    expect(patches[0]).not.toHaveProperty("contact_name")
    expect(patches[0]).not.toHaveProperty("entity_type")
  })
})

describe("explicit customer entity type", () => {
  it("creates a company with a separate contact through the directory form", async () => {
    const posted: Record<string, unknown>[] = []
    const created = {
      ...supplier,
      id: "company-1",
      display_name: "Demo Devices Company",
      entity_type: "company",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/parties") && init?.method === "POST") {
          if (typeof init.body !== "string")
            throw new Error("Expected JSON party body")
          posted.push(JSON.parse(init.body))
          return json(created, 201)
        }
        if (input.endsWith("/api/parties"))
          return json(posted.length ? [created] : [])
        if (input.endsWith("/api/parties/company-1")) return json(created)
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPartiesList()
    await user.click(
      await screen.findByRole("button", { name: "Add customer or supplier" })
    )
    expect(
      screen.getByRole("textbox", { name: "Person name" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "Company" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.type(
      screen.getByRole("textbox", { name: "Company name" }),
      "Demo Devices Company"
    )
    await user.type(
      screen.getByLabelText("Contact person (optional)"),
      "Demo purchasing contact"
    )
    await user.type(
      screen.getByLabelText("Contact email (optional)"),
      "buyer@example.invalid"
    )
    await user.type(
      screen.getByLabelText("Contact job title (optional)"),
      "Purchasing manager"
    )
    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "accounts@example.invalid"
    )
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(posted[0]).toMatchObject({
      display_name: "Demo Devices Company",
      entity_type: "company",
      contact_name: "Demo purchasing contact",
      contact_email: "buyer@example.invalid",
      contact_role: "Purchasing manager",
      email: "accounts@example.invalid",
      is_customer: true,
      is_supplier: false,
    })
  })

  it("ends creation on View details and Add another", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/parties") && init?.method === "POST") {
          return json({ id: "party-new", display_name: "New Supplier" }, 201)
        }
        if (input.endsWith("/api/parties")) return json([])
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPartiesList()
    await user.click(
      await screen.findByRole("button", { name: "Add customer or supplier" })
    )
    await user.type(
      screen.getByRole("textbox", { name: "Person name" }),
      "New Supplier"
    )
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByText("New Supplier saved")).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "New Supplier saved" })
    ).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Add another" }))
    expect(screen.getByRole("textbox", { name: "Person name" })).toHaveValue("")
  })

  it("shows a name-only create failure outside the collapsed More details", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/parties") && init?.method === "POST") {
          return json(
            { error: { code: "validation_failed", message: "Name taken" } },
            400
          )
        }
        if (input.endsWith("/api/parties")) return json([])
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPartiesList()
    await user.click(
      await screen.findByRole("button", { name: "Add customer or supplier" })
    )
    await user.type(
      screen.getByRole("textbox", { name: "Person name" }),
      "Corner Store"
    )
    await user.click(screen.getByRole("button", { name: "Save" }))
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Name taken")
    // More details was never opened, so a failure hidden inside it would
    // stay invisible: the alert must render outside the collapsed section.
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toBeInTheDocument()
    expect(alert).toBeVisible()
  })
})

it("corrects explicit type without changing buyer name, contact or commercial roles", async () => {
  const saved = {
    ...supplier,
    entity_type: "company",
    display_name: "Demo billed buyer",
    contact_name: "Demo contact",
    is_customer: true,
    is_supplier: false,
    is_active: true,
  }
  const patches: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/parties/p1")) {
        if (init?.method === "PATCH") {
          if (typeof init.body !== "string")
            throw new Error("Expected JSON patch")
          patches.push(JSON.parse(init.body))
        }
        return json(saved)
      }
      if (input.includes("/activity"))
        return json({ rows: [], has_more: false })
      return json([])
    })
  )
  const user = userEvent.setup()
  renderParty()
  await user.click(await screen.findByRole("button", { name: "Edit details" }))
  expect(screen.getByRole("radio", { name: "Company" })).toBeChecked()
  await user.click(screen.getByRole("radio", { name: "Person" }))
  expect(screen.getByRole("textbox", { name: "Person name" })).toHaveValue(
    "Demo billed buyer"
  )
  expect(screen.getByLabelText("Contact name (optional)")).toHaveValue(
    "Demo contact"
  )
  await user.click(screen.getByRole("button", { name: "Save" }))
  expect(patches[0]).toMatchObject({
    entity_type: "person",
    display_name: "Demo billed buyer",
    is_customer: true,
    is_supplier: false,
  })
  expect(patches[0]).not.toHaveProperty("contact_name")
})

it("backfills optional contact facts without extracting or rewriting existing notes or primary email", async () => {
  const notes =
    "  Contact: previous@example.invalid\nRole: prior fact\nKeep this exact note 😀  "
  let saved = {
    ...supplier,
    entity_type: "company",
    email: "accounts@example.invalid",
    notes,
    contact_email: null as string | null,
    contact_role: null as string | null,
  }
  const patches: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/parties/p1")) {
        if (init?.method === "PATCH") {
          if (typeof init.body !== "string")
            throw new Error("Expected JSON patch")
          const patch = JSON.parse(init.body) as Record<string, unknown>
          patches.push(patch)
          saved = { ...saved, ...patch }
        }
        return json(saved)
      }
      if (input.includes("/activity"))
        return json({ rows: [], has_more: false })
      return json([])
    })
  )
  const user = userEvent.setup()
  renderParty()
  await user.click(await screen.findByRole("button", { name: "Edit details" }))
  expect(screen.getByLabelText("Contact email (optional)")).toHaveValue("")
  expect(screen.getByLabelText("Contact job title (optional)")).toHaveValue("")
  await user.type(
    screen.getByLabelText("Contact email (optional)"),
    "buyer@example.invalid"
  )
  await user.type(
    screen.getByLabelText("Contact job title (optional)"),
    "Purchasing manager"
  )
  await user.click(screen.getByRole("button", { name: "Save" }))
  expect(await screen.findByText("buyer@example.invalid")).toBeInTheDocument()
  expect(screen.getByText("Purchasing manager")).toBeInTheDocument()
  expect(patches[0]).toMatchObject({
    contact_email: "buyer@example.invalid",
    contact_role: "Purchasing manager",
    email: "accounts@example.invalid",
    notes,
  })
  await user.click(screen.getByRole("button", { name: "Edit details" }))
  await user.clear(screen.getByLabelText("Contact email (optional)"))
  await user.clear(screen.getByLabelText("Contact job title (optional)"))
  await user.click(screen.getByRole("button", { name: "Save" }))
  expect(patches[1]).toMatchObject({
    contact_email: null,
    contact_role: null,
    email: "accounts@example.invalid",
    notes,
  })
})

describe("Customers and suppliers lookup", () => {
  const lookupParties = [
    {
      id: "phone-party",
      display_name: "Phone Holder",
      phone: "+974 5501 2345",
      email: "",
      legal_name: null,
      address: null,
      contact_name: null,
      contact_email: null,
      contact_role: null,
      entity_type: "unknown",
      is_customer: true,
      is_supplier: false,
      notes: "",
      is_active: true,
    },
    {
      id: "legal-party",
      display_name: "Trading Alias",
      phone: "",
      email: "",
      legal_name: "Gulf Devices W.L.L. Legal",
      address: "Building 10, Salwa Road, Doha",
      contact_name: null,
      contact_email: null,
      contact_role: null,
      entity_type: "company",
      is_customer: true,
      is_supplier: true,
      notes: "",
      is_active: true,
    },
    {
      id: "contact-party",
      display_name: "Someone Else",
      phone: "",
      email: "primary@example.invalid",
      legal_name: null,
      address: null,
      contact_name: "Mariam Buyer",
      contact_email: "mariam.buyer@example.invalid",
      contact_role: "Purchasing Manager",
      entity_type: "company",
      is_customer: false,
      is_supplier: true,
      notes: "",
      is_active: true,
    },
    {
      id: "archived-dual",
      display_name: "Archived Dual",
      phone: "",
      email: "",
      legal_name: null,
      address: null,
      contact_name: null,
      contact_email: null,
      contact_role: null,
      entity_type: "unknown",
      is_customer: true,
      is_supplier: true,
      notes: "",
      is_active: false,
    },
  ]

  function stubLookup() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties")) return json(lookupParties)
        if (input.includes("/statement")) return json([])
        return json([])
      })
    )
  }

  beforeEach(() => {
    authState.role = "accountant"
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    })
  })

  it("finds every supported field with normalized multi-token search and truthful counts", async () => {
    stubLookup()
    const user = userEvent.setup()
    renderPartiesList()

    const countHeading = await screen.findByRole("heading", {
      name: "3 records",
    })
    expect(countHeading).toBeInTheDocument()
    expect(countHeading.querySelector("bdi")?.textContent).toBe("3 records")
    const search = screen.getByLabelText("Search by name, contact, or address")
    expect(search).toHaveAttribute(
      "placeholder",
      "Search names, contacts, addresses"
    )

    await user.type(search, "  MARIAM   purchasing  ")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).toBeInTheDocument()
    expect(screen.queryByText("Phone Holder")).toBeNull()

    await user.clear(search)
    await user.type(search, "gulf legal")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "View Trading Alias — Both, Active" })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "salwa doha")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "5501")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "primary@example.invalid")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "mariam.buyer@example.invalid")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "GULF devices")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "no-such-party-zz")
    expect(
      await screen.findByText("No active customers or suppliers found")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Try another name, contact, address, role, or status.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("heading", { name: "3 records" })
    ).toBeInTheDocument()
  })

  it("keeps search, role, and status intersection with dual and inactive records", async () => {
    stubLookup()
    const user = userEvent.setup()
    renderPartiesList()
    await screen.findByRole("heading", { name: "3 records" })
    const search = screen.getByLabelText("Search by name, contact, or address")

    await user.type(search, "dual")
    expect(
      await screen.findByText("No active customers or suppliers found")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Inactive" }))
    expect(
      await screen.findByRole("heading", { name: "1 record" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "View Archived Dual — Both, Inactive",
      })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.click(screen.getByRole("tab", { name: "Active" }))
    await user.click(screen.getByRole("tab", { name: "Customer" }))
    expect(
      await screen.findByRole("heading", { name: "2 of 3 records" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "View Trading Alias — Both, Active" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "All" }))
    expect(
      await screen.findByRole("heading", { name: "3 records" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "View Trading Alias — Both, Active" })
    ).toBeInTheDocument()
  })

  it("intersects a nonempty multi-token search with role and status", async () => {
    stubLookup()
    const user = userEvent.setup()
    renderPartiesList()
    await screen.findByRole("heading", { name: "3 records" })
    const search = screen.getByLabelText("Search by name, contact, or address")

    await user.type(search, "MARIAM purchasing")
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Customer" }))
    expect(
      await screen.findByText("No active customers or suppliers found")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Supplier" }))
    expect(
      await screen.findByRole("heading", { name: "1 of 3 records" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Inactive" }))
    expect(
      await screen.findByText("No inactive customers or suppliers found")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Active" }))
    await user.clear(search)
    await user.type(search, "MARIAM nonexistent")
    expect(
      await screen.findByText("No active customers or suppliers found")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View Someone Else — Supplier, Active",
      })
    ).not.toBeInTheDocument()
  })
})

describe("Party statement document lookup", () => {
  const statementParty = {
    id: "stmt-1",
    display_name: "Statement Fixtures Co",
    entity_type: "company",
    is_customer: true,
    is_supplier: true,
    notes: "",
    is_active: true,
  }
  const customerLines = [
    {
      document_id: "sale-1",
      doc_type: "sale",
      doc_number: "INV-1042",
      posted_at: "2026-09-10T10:00:00Z",
      entry_kind: "receivable",
      amount: "2300.00",
      open_amount: "800.00",
    },
    {
      document_id: "dep-1",
      doc_type: "customer_receipt",
      doc_number: "DEP-021",
      posted_at: "2026-09-11T10:00:00Z",
      entry_kind: "customer_deposit",
      amount: "500.00",
      open_amount: "0.00",
    },
    {
      document_id: "zero-1",
      doc_type: "sale",
      doc_number: "INV-0007",
      posted_at: "2026-09-12T10:00:00Z",
      entry_kind: "receivable",
      amount: "150.00",
      open_amount: "150.00",
    },
  ]
  const supplierLines = [
    {
      document_id: "bill-1",
      doc_type: "supplier_purchase",
      doc_number: "BILL-087",
      posted_at: "2026-09-08T10:00:00Z",
      entry_kind: "payable",
      amount: "4100.00",
      open_amount: "1200.00",
    },
    {
      document_id: "adv-1",
      doc_type: "supplier_payment",
      doc_number: "ADV-009",
      posted_at: "2026-09-07T10:00:00Z",
      entry_kind: "supplier_advance",
      amount: "350.00",
      open_amount: "350.00",
    },
  ]

  function renderStatementDetail(partyId: string) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const rootRoute = createRootRoute({
      component: () => (
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <Outlet />
          </SidebarProvider>
        </QueryClientProvider>
      ),
    })
    const homeRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <p>Home page</p>,
    })
    const partiesRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/parties",
      component: () => <PartyDetailView partyId={partyId} />,
    })
    const documentRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/documents/$documentId",
      component: () => <p>Document</p>,
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([
        homeRoute,
        partiesRoute,
        documentRoute,
      ]),
      history: createMemoryHistory({ initialEntries: ["/parties"] }),
    })
    return render(<RouterProvider router={router} />)
  }

  function stubStatementDetail(
    party: unknown,
    lines: unknown[],
    seen: string[]
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        seen.push(input)
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/customer-groups")) return json([])
        if (input.includes("/statement")) return json(lines)
        if (input.endsWith("/api/parties/stmt-1")) return json(party)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
  }

  beforeEach(() => {
    authState.role = "accountant"
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    })
  })

  it("filters each account by number, human type, and entry kind with AND tokens", async () => {
    stubStatementDetail(
      statementParty,
      [...customerLines, ...supplierLines],
      []
    )
    const user = userEvent.setup()
    renderStatementDetail("stmt-1")

    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    expect(screen.getByText("2 lines")).toBeInTheDocument()
    const search = screen.getByLabelText("Search customer documents")

    await user.type(search, "1042 owes")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    expect(screen.getAllByText("INV-1042")).toHaveLength(2)
    expect(screen.queryAllByText("DEP-021")).toHaveLength(0)
    expect(screen.getByText("2 lines")).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "1042 deposit")
    expect(
      await screen.findByText("No matching documents.")
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "deposit")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    expect(screen.getAllByText("DEP-021")).toHaveLength(2)

    await user.clear(search)
    await user.type(search, "0007")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    expect(screen.getAllByText("INV-0007")).toHaveLength(2)
    expect(screen.queryAllByText("INV-1042")).toHaveLength(0)

    await user.clear(search)
    await user.type(search, "invoice")
    expect(await screen.findByText("2 of 3 lines")).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "zero-1")
    expect(
      await screen.findByText("No matching documents.")
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "2300")
    expect(
      await screen.findByText("No matching documents.")
    ).toBeInTheDocument()
  })

  it("recovers from no match through keyboard clear and keeps money exact", async () => {
    stubStatementDetail(
      statementParty,
      [...customerLines, ...supplierLines],
      []
    )
    const user = userEvent.setup()
    renderStatementDetail("stmt-1")

    await screen.findByText("3 lines")
    const search = screen.getByLabelText("Search customer documents")
    await user.type(search, "zzz-no-match")
    expect(
      await screen.findByText("No matching documents.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    expect(screen.getAllByText("INV-1042")).toHaveLength(2)

    const again = screen.getByLabelText("Search customer documents")
    await user.type(again, "zzz-no-match")
    expect(
      await screen.findByText("No matching documents.")
    ).toBeInTheDocument()
    await user.tab()
    expect(
      screen.getByRole("button", { name: "Clear customer document search" })
    ).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    expect(again).toHaveValue("")
    expect(again).toHaveFocus()
    expect(screen.getAllByText("QAR 2,300.00")).toHaveLength(2)
    expect(screen.getAllByText("QAR 800.00")).toHaveLength(2)
  })

  it("keeps the draft on statement refetch for the same party", async () => {
    const live = [...customerLines, ...supplierLines]
    stubStatementDetail(statementParty, live, [])
    const user = userEvent.setup()
    renderStatementDetail("stmt-1")

    await screen.findByText("3 lines")
    const search = screen.getByLabelText("Search customer documents")
    await user.type(search, "dep")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()

    live.push({
      document_id: "dep-2",
      doc_type: "customer_receipt",
      doc_number: "DEP-077",
      posted_at: "2026-09-13T10:00:00Z",
      entry_kind: "customer_deposit",
      amount: "75.00",
      open_amount: "75.00",
    })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    expect(await screen.findByText("2 of 4 lines")).toBeInTheDocument()
    focusManager.setFocused(true)
    expect(search).toHaveValue("dep")
    expect(screen.getAllByText("DEP-077")).toHaveLength(2)
  })

  it("resets section filters when the selected party changes", async () => {
    const parties = [
      {
        id: "stmt-a",
        display_name: "Alpha Fixtures Co",
        entity_type: "company",
        is_customer: true,
        is_supplier: true,
        notes: "",
        is_active: true,
      },
      {
        id: "stmt-b",
        display_name: "Beta Fixtures Co",
        entity_type: "company",
        is_customer: true,
        is_supplier: true,
        notes: "",
        is_active: true,
      },
    ]
    const linesByParty: Record<string, unknown[]> = {
      "stmt-a": [customerLines[1], customerLines[2], supplierLines[0]],
      "stmt-b": [customerLines[0], supplierLines[1]],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/customer-groups")) return json([])
        if (input.endsWith("/api/parties")) return json(parties)
        const match = input.match(/\/api\/parties\/([^/]+)\/statement$/)
        if (match) return json(linesByParty[match[1]] ?? [])
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPartiesList()

    expect(await screen.findAllByText("Alpha Fixtures Co")).toHaveLength(2)
    expect(await screen.findByText("2 lines")).toBeInTheDocument()
    const search = await screen.findByLabelText("Search customer documents")
    await user.type(search, "dep")
    expect(await screen.findByText("1 of 2 lines")).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", {
        name: "View Beta Fixtures Co — Both, Active",
      })
    )
    const next = await screen.findByLabelText("Search customer documents")
    expect(next).toHaveValue("")
    expect(await screen.findAllByText("1 line")).toHaveLength(2)
    expect(screen.getAllByText("INV-1042")).toHaveLength(2)
    expect(screen.queryAllByText("DEP-021")).toHaveLength(0)
  })

  it("issues no statement request for cashiers", async () => {
    authState.role = "cashier"
    const seen: string[] = []
    stubStatementDetail(
      statementParty,
      [...customerLines, ...supplierLines],
      seen
    )
    renderStatementDetail("stmt-1")

    expect(
      await screen.findByText(
        /Account documents are for the owner and accountant/i
      )
    ).toBeInTheDocument()
    expect(seen.some((url) => url.includes("/statement"))).toBe(false)
    expect(screen.queryByLabelText("Search customer documents")).toBeNull()
    expect(screen.queryByLabelText("Search supplier documents")).toBeNull()
  })

  it("retains typed queries across a failed refetch and successful retry", async () => {
    let statementMode: "ok" | "fail" = "ok"
    const lines = [...customerLines, ...supplierLines]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/customer-groups")) return json([])
        if (input.includes("/statement")) {
          if (statementMode === "fail") {
            return json(
              { error: { code: "unavailable", message: "boom" } },
              500
            )
          }
          return json(lines)
        }
        if (input.endsWith("/api/parties/stmt-1")) return json(statementParty)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderStatementDetail("stmt-1")

    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    const customerSearch = screen.getByLabelText("Search customer documents")
    await user.type(customerSearch, "dep")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    const supplierSearch = screen.getByLabelText("Search supplier documents")
    await user.type(supplierSearch, "adv")
    expect(await screen.findByText("1 of 2 lines")).toBeInTheDocument()

    statementMode = "fail"
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    expect(
      await screen.findByText(
        "Account activity could not be loaded. Check the connection and try again. (service_unavailable)"
      )
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Search customer documents")).toBeNull()

    statementMode = "ok"
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    expect(screen.getByLabelText("Search customer documents")).toHaveValue(
      "dep"
    )
    expect(screen.getAllByText("DEP-021")).toHaveLength(2)
    expect(screen.getByLabelText("Search supplier documents")).toHaveValue(
      "adv"
    )
    expect(screen.getByText("1 of 2 lines")).toBeInTheDocument()
    expect(screen.getAllByText("ADV-009")).toHaveLength(2)
    focusManager.setFocused(true)
  })

  it("isolates the complete statement date in both layouts", async () => {
    stubStatementDetail(
      statementParty,
      [...customerLines, ...supplierLines],
      []
    )
    renderStatementDetail("stmt-1")
    const dates = await screen.findAllByText("10 September 2026")
    expect(dates).toHaveLength(2)
    for (const date of dates) {
      const isolate = date.closest("bdi")
      expect(isolate?.getAttribute("dir")).toBe("ltr")
      expect(isolate?.textContent).toBe("10 September 2026")
    }
  })
})
