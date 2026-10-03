import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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
  return render(<RouterProvider router={router} />)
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
    await user.click(await screen.findByRole("button", { name: "Edit party" }))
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
      .click(await screen.findByRole("button", { name: "Edit party" }))
    expect(await screen.findByDisplayValue("keep-me")).toBeInTheDocument()
    expect(
      await screen.findByText(/Account documents are books-only/i)
    ).toBeInTheDocument()
    expect(urls.some((url) => url.includes("/statement"))).toBe(false)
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
      name: "Filter parties by role",
    })
    const statusFilters = screen.getByRole("tablist", {
      name: "Filter parties by status",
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
    await user.click(screen.getByRole("button", { name: "Add party" }))
    await user.click(screen.getByRole("checkbox", { name: "Customer" }))
    expect(
      screen.getByText("Choose Customer, Supplier, or both.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save party" })).toBeDisabled()

    await user.click(screen.getByRole("checkbox", { name: "Supplier" }))
    expect(
      screen.queryByText("Choose Customer, Supplier, or both.")
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save party" })).toBeEnabled()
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
    await user.click(screen.getByRole("button", { name: "Add party" }))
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
    await user.click(screen.getByRole("button", { name: "Edit party" }))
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
    await user.click(await screen.findByRole("button", { name: "Add party" }))
    expect(
      screen.getByRole("textbox", { name: "Person name" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "Company" }))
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
    await user.click(screen.getByRole("button", { name: "Save party" }))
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
  await user.click(await screen.findByRole("button", { name: "Edit party" }))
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
  await user.click(await screen.findByRole("button", { name: "Edit party" }))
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
  await user.click(screen.getByRole("button", { name: "Edit party" }))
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
