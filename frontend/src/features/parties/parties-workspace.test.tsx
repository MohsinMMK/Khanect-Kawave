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
  useNavigate,
} from "@tanstack/react-router"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { Party, Role } from "@/lib/types"

import { isSheetSaving } from "@/components/sheet-stack"
import { SidebarProvider } from "@/components/ui/sidebar"

import { SuppliersPage } from "./supplier-register"
import {
  validateSuppliersSearch,
  type SuppliersSearch,
} from "./supplier-search"
import { CustomersPage } from "./customers-page"
import { CustomerPage } from "./customer-page"
import { SupplierPage } from "./supplier-page"
import {
  validateCustomersSearch,
  type CustomersSearch,
} from "./customer-register-search"
import { PartyAccount } from "./party-statement"
import { keys } from "@/lib/query-keys"
import { openToolbarSearch } from "@/test/toolbar-search"

/** A customer's or supplier's side peek, named "<name>, customer page". */
function peekName(name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`^${escaped}, (customer|supplier) page$`)
}

const authState: { role: Role; capabilities?: string[] } = {
  role: "accountant",
}

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: {
      id: "u1",
      username: "staff",
      role: authState.role,
      capabilities: authState.capabilities,
    },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

beforeEach(() => {
  authState.role = "accountant"
  authState.capabilities = undefined
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
  })
})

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

function requestedUrls(): string[] {
  return vi
    .mocked(globalThis.fetch)
    .mock.calls.map(([url]) => (typeof url === "string" ? url : ""))
}

type ListedParty = {
  id: string
  display_name: string
  is_customer: boolean
  is_supplier?: boolean
  is_active: boolean
  phone?: string | null
  email?: string | null
  legal_name?: string | null
  address?: string | null
  contact_name?: string | null
  contact_email?: string | null
  contact_role?: string | null
}

/**
 * Answers a Customers or Suppliers register page (`/api/parties/customers?…`
 * or `/api/parties/suppliers?…`) from the test's own `/api/parties` list:
 * that role only, by status and id, and every search word found in a name,
 * contact or address field. Customer balances are all settled.
 */
function registerPage(
  register: "customers" | "suppliers",
  all: ListedParty[],
  url: string
) {
  const params = new URL(url, "http://test").searchParams
  const archived = params.get("status") === "archived"
  const id = params.get("id")
  const words = (params.get("search") ?? "")
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  const rows = all
    .filter((party) =>
      register === "customers" ? party.is_customer : party.is_supplier === true
    )
    .filter((party) => party.is_active !== archived)
    .filter((party) => !id || party.id === id)
    .filter((party) => {
      const fields = [
        party.display_name,
        party.phone,
        party.email,
        party.legal_name,
        party.address,
        party.contact_name,
        party.contact_email,
        party.contact_role,
      ].flatMap((value) => (value ? [value.toLocaleLowerCase()] : []))
      return words.every((word) => fields.some((field) => field.includes(word)))
    })
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
    .map((party) =>
      register === "customers"
        ? {
            ...party,
            owed: "0.00",
            overdue_amount: "0.00",
            balance: "settled",
            last_activity_on: null,
          }
        : party
    )
  return { rows, has_more: false, total: rows.length }
}

/**
 * Puts both registers in front of whatever fetch the test stubbed.
 * `failRegister` answers a matching register request with a server error.
 */
function serveRegisters(failRegister?: (url: string) => boolean) {
  const stubbed = globalThis.fetch
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const register =
        typeof input === "string"
          ? input.match(/\/api\/parties\/(customers|suppliers)\?/)?.[1]
          : undefined
      if (register === "customers" || register === "suppliers") {
        if (failRegister?.(input))
          return json(
            { error: { code: "internal", message: "Server unavailable" } },
            500
          )
        const listed = await stubbed("/api/parties")
        const all = listed.ok ? ((await listed.json()) as ListedParty[]) : []
        return json(registerPage(register, all, input))
      }
      // No shop in these tests has added a property of its own.
      if (
        typeof input === "string" &&
        input.startsWith("/api/custom-properties?")
      )
        return json({
          properties: [],
          values: {},
          records: {},
          back_links: [],
          system_links: [],
          stamps: {},
          labels: {},
        })
      return stubbed(input, init)
    })
  )
}

function renderPartiesList(
  list: "customers" | "suppliers" = "customers",
  search = "",
  failRegister?: (url: string) => boolean
) {
  serveRegisters(failRegister)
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
  const customersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/customers",
    validateSearch: validateCustomersSearch,
    component: function CustomersFixture() {
      const search: CustomersSearch = customersRoute.useSearch()
      const navigate = useNavigate()
      return (
        <CustomersPage
          search={search}
          onSearchChange={(patch) =>
            void navigate({
              to: "/customers",
              // Unscoped navigate types `previous` as the app-wide search
              // union, so narrow to this register's shape before merging.
              search: (previous: Record<string, unknown>) => ({
                ...(previous as CustomersSearch),
                ...patch,
              }),
              replace: true,
            })
          }
        />
      )
    },
  })
  const suppliersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/suppliers",
    validateSearch: validateSuppliersSearch,
    component: function SuppliersFixture() {
      const search: SuppliersSearch = suppliersRoute.useSearch()
      const navigate = useNavigate()
      return (
        <SuppliersPage
          search={search}
          onSearchChange={(patch) =>
            void navigate({
              to: "/suppliers",
              search: (previous: Record<string, unknown>) => ({
                ...(previous as SuppliersSearch),
                ...patch,
              }),
              replace: true,
            })
          }
        />
      )
    },
  })
  // A record's full page, where every detail is edited.
  const customerPageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/customers/$customerId",
    component: function CustomerPageFixture() {
      const { customerId } = customerPageRoute.useParams()
      return <CustomerPage partyId={customerId} />
    },
  })
  const supplierPageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/suppliers/$supplierId",
    component: function SupplierPageFixture() {
      const { supplierId } = supplierPageRoute.useParams()
      return <SupplierPage partyId={supplierId} />
    },
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Document</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      homeRoute,
      customersRoute,
      suppliersRoute,
      customerPageRoute,
      supplierPageRoute,
      documentRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [`/${list}${search}`] }),
  })
  const view = render(<RouterProvider router={router} />)
  return Object.assign(view, { queryClient })
}

/**
 * Opens a customer's or supplier's full page, once its name shows. `page`
 * holds both columns: the peek's page on the left and the section tabs on
 * the right. With `details`, the Details tab (the whole contact form) is
 * open.
 */
async function openRecordPage(
  list: "customers" | "suppliers",
  partyId: string,
  name: string,
  { details = false }: { details?: boolean } = {}
) {
  const view = renderPartiesList(list, `/${partyId}`)
  const left = await screen.findByRole("region", {
    name: list === "customers" ? "Customer" : "Supplier",
  })
  await within(left).findByRole("heading", { level: 1, name })
  const page = left.parentElement ?? left
  if (details)
    await userEvent
      .setup()
      .click(await within(page).findByRole("tab", { name: "Details" }))
  return Object.assign(view, { page })
}

describe("Customers and Suppliers registers", () => {
  const parties = [
    {
      id: "gulf",
      display_name: "Gulf Devices W.L.L.",
      is_customer: true,
      is_supplier: true,
      notes: "Preferred wholesale partner.",
      is_active: true,
      created_at: "2026-10-01T09:00:00Z",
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
  }

  /** Answers the party list, one party, its statement and its activity. */
  function stubParties(
    list: () => unknown[] = () => parties,
    seen: { url: string; method: string }[] = []
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        seen.push({ url: input, method: init?.method ?? "GET" })
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties")) return json(list())
        // Al Noor has an overdue follow-up.
        if (input.endsWith("/api/parties/al-noor/notes"))
          return json({
            rows: [
              {
                id: "n-al-noor",
                party_id: "al-noor",
                body: "Chase the late cable delivery.",
                follow_up_on: "2020-01-05",
                created_by_user_id: "u1",
                created_by_name: "staff",
                created_at: "2020-01-01T08:00:00Z",
                done_at: null,
                done_by_name: null,
              },
            ],
          })
        const statement = input.match(/\/api\/parties\/([^/]+)\/statement$/)
        if (statement)
          return json(
            statementByParty[statement[1] as keyof typeof statementByParty] ??
              []
          )
        const single = input.match(/\/api\/parties\/([^/?]+)$/)
        const party = parties.find((item) => item.id === single?.[1])
        if (party) return json(party)
        return json([])
      })
    )
  }

  it("lists each register's own records and shows a dual record's two accounts", async () => {
    stubParties()
    const user = userEvent.setup()
    const customers = renderPartiesList("customers")

    expect(
      await screen.findByRole("heading", { name: "Customers", level: 1 })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Open Gulf Devices W.L.L." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Fatima Al-Sabah" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Al Noor Mobile Trading" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Also a supplier")).toBeInTheDocument()
    // No Actions column; the register counts every matching customer.
    expect(
      screen.queryByRole("columnheader", { name: "Actions" })
    ).not.toBeInTheDocument()

    // A dual record shows both of its accounts in the sheet's Account tab,
    // each with only its own side's documents.
    await user.click(
      screen.getByRole("button", { name: "Open Gulf Devices W.L.L." })
    )
    const sheet = await screen.findByRole("complementary", {
      name: peekName("Gulf Devices W.L.L."),
    })
    await user.click(within(sheet).getByRole("tab", { name: "Account" }))
    const customerAccount = (
      await within(sheet).findByRole("heading", { name: "Customer account" })
    ).closest("section")
    const supplierAccount = within(sheet)
      .getByRole("heading", { name: "Supplier account" })
      .closest("section")
    expect(customerAccount).not.toBeNull()
    expect(supplierAccount).not.toBeNull()
    expect(
      (await within(customerAccount!).findAllByText("INV-1042")).length
    ).toBeGreaterThan(0)
    expect(
      within(customerAccount!).getAllByText("DEP-021").length
    ).toBeGreaterThan(0)
    expect(within(customerAccount!).queryByText("ADV-009")).toBeNull()
    expect(
      within(supplierAccount!).getAllByText("BILL-087").length
    ).toBeGreaterThan(0)
    expect(within(supplierAccount!).queryByText("DEP-021")).toBeNull()
    await user.keyboard("{Escape}")

    await user.click(screen.getByRole("button", { name: "Archived" }))
    expect(
      await screen.findByRole("button", { name: "Open Omar Electronics" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Fatima Al-Sabah" })
    ).not.toBeInTheDocument()
    customers.unmount()

    // Suppliers lists only suppliers and offers supplier-only actions.
    renderPartiesList("suppliers")
    expect(
      await screen.findByRole("heading", { name: "Suppliers", level: 1 })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Open Al Noor Mobile Trading" })
    ).toBeInTheDocument()
    expect(screen.getByText("Also a customer")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Fatima Al-Sabah" })
    ).not.toBeInTheDocument()
    expect(
      requestedUrls().some((url) => url.startsWith("/api/parties/suppliers?"))
    ).toBe(true)
    await user.click(
      screen.getByRole("button", { name: "More supplier actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Import CSV or Excel" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Customer groups" })
    ).not.toBeInTheDocument()
  })

  it("opens customer and supplier sheets from a link or row, with a retry for unloaded figures", async () => {
    let live: typeof parties = [...parties]
    const seen: { url: string; method: string }[] = []
    stubParties(() => live, seen)
    let failing = true
    const user = userEvent.setup()

    const customers = renderPartiesList(
      "customers",
      "?customer=fatima",
      (url) =>
        failing &&
        new URL(url, "http://test").searchParams.get("id") === "fatima"
    )

    const customer = await screen.findByRole("complementary", {
      name: peekName("Fatima Al-Sabah"),
    })
    expect(seen.map((request) => request.url)).toContain("/api/parties/fatima")

    // The sheet asks the register for this one customer's figures; a failed
    // answer never reads as nothing owed.
    await user.click(within(customer).getByRole("tab", { name: "Balance" }))
    expect(
      await within(customer).findByText("Balance not loaded")
    ).toBeInTheDocument()
    expect(requestedUrls().some((url) => url.includes("id=fatima"))).toBe(true)
    expect(within(customer).queryByText("Still owed")).not.toBeInTheDocument()
    expect(within(customer).queryByText("Overdue")).not.toBeInTheDocument()
    expect(
      within(customer).queryByText("Last activity")
    ).not.toBeInTheDocument()
    expect(within(customer).getByText("Payment terms")).toBeInTheDocument()
    failing = false
    await user.click(
      within(customer).getByRole("button", { name: "Try again" })
    )
    // The figure, and the statement's column of the same name.
    expect(
      (await within(customer).findAllByText("Still owed")).length
    ).toBeGreaterThan(0)
    expect(within(customer).queryByText("Balance not loaded")).toBeNull()
    customers.unmount()

    // The full page holds every detail: a walk-in person shows mobile and
    // email to fill in, and the Also row.
    const fatima = await openRecordPage(
      "customers",
      "fatima",
      "Fatima Al-Sabah",
      { details: true }
    )
    const fatimaDetails = within(fatima.page).getByRole("tabpanel", {
      name: "Details",
    })
    expect(
      within(fatimaDetails).getByRole("heading", { name: "Contact" })
    ).toBeInTheDocument()
    expect(
      within(fatimaDetails).getByRole("textbox", { name: "Mobile" })
    ).toHaveValue("")
    expect(
      within(fatimaDetails).getByRole("textbox", { name: "Email" })
    ).toHaveValue("")
    expect(within(fatimaDetails).getByText("Customer only")).toBeInTheDocument()
    fatima.unmount()

    // A supplier row opens its peek, with its Account tab.
    const { queryClient } = renderPartiesList("suppliers")
    await user.click(
      await screen.findByRole("button", { name: "Open Gulf Devices W.L.L." })
    )
    const supplier = await screen.findByRole("complementary", {
      name: peekName("Gulf Devices W.L.L."),
    })
    await user.click(within(supplier).getByRole("tab", { name: "Account" }))
    expect(
      await within(supplier).findByRole("heading", { name: "Supplier account" })
    ).toBeInTheDocument()
    // Someone who may record purchases can start one from the supplier.
    const buying = within(supplier).getByRole("navigation", {
      name: "Supplier actions",
    })
    expect(
      within(buying).getByRole("link", { name: "New purchase" })
    ).toHaveAttribute("href", "/purchases?create=true&supplier=gulf")
    expect(
      within(buying).getByRole("link", { name: "New purchase order" })
    ).toHaveAttribute("href", "/purchase-orders?create=true&supplier=gulf")

    // A refreshed, reordered list keeps the opened supplier in its sheet.
    live = [...parties].reverse()
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: keys.parties })
    })
    expect(
      screen.getByRole("complementary", {
        name: peekName("Gulf Devices W.L.L."),
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("complementary", {
        name: peekName("Al Noor Mobile Trading"),
      })
    ).not.toBeInTheDocument()
    expect(seen.every((request) => request.method === "GET")).toBe(true)
  })

  it("asks before removing a role, sends the loaded version back and reloads after someone else's change", async () => {
    const version = "2026-10-20T10:00:00.123456+00:00"
    let live = { ...parties[0], updated_at: version }
    const writes: { method: string; url: string; body: unknown }[] = []
    let conflict = true
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          const body = JSON.parse(
            typeof init.body === "string" ? init.body : "{}"
          ) as Record<string, unknown>
          writes.push({ method: init.method, url: input, body })
          if (conflict) {
            conflict = false
            live = { ...live, updated_at: "2026-10-20T10:05:00.654321+00:00" }
            return json(
              {
                error: {
                  code: "version_conflict",
                  message: "This record changed. Reload it and try again.",
                },
              },
              409
            )
          }
          live = {
            ...live,
            is_supplier: false,
            updated_at: "2026-10-20T10:06:00.000001+00:00",
          }
          return json(live)
        }
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties"))
          return json([live, ...parties.slice(1)])
        if (input.endsWith("/api/parties/gulf")) return json(live)
        return json([])
      })
    )
    const user = userEvent.setup()
    const { page: sheet } = await openRecordPage(
      "customers",
      "gulf",
      "Gulf Devices W.L.L.",
      { details: true }
    )

    // Choosing an option saves it, after the question.
    const chooseCustomerOnly = async () => {
      await user.click(within(sheet).getByRole("combobox", { name: "Also" }))
      await user.click(
        await screen.findByRole("option", { name: "Customer only" })
      )
    }

    // Keeping the role sends nothing and shows the saved choice again.
    await chooseCustomerOnly()
    const question = await screen.findByRole("alertdialog", {
      name: "Stop treating Gulf Devices W.L.L. as a supplier?",
    })
    expect(
      within(question).getByText(/drop out of the Suppliers list/)
    ).toBeInTheDocument()
    await user.click(
      within(question).getByRole("button", { name: "Keep as supplier" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    expect(writes).toEqual([])
    expect(
      within(sheet).getByRole("combobox", { name: "Also" })
    ).toHaveTextContent("Also a supplier")

    // Someone else saved first: the record reloads with a plain message.
    await chooseCustomerOnly()
    await user.click(
      await screen.findByRole("button", { name: "Make customer only" })
    )
    expect(
      await within(sheet).findByText(
        "Someone else changed this customer. Check and try again."
      )
    ).toBeInTheDocument()
    expect(writes[0]?.body).toEqual({
      display_name: "Gulf Devices W.L.L.",
      is_customer: true,
      is_supplier: false,
      expected_updated_at: version,
    })

    // Choosing again carries the reloaded version, unchanged.
    await chooseCustomerOnly()
    await user.click(
      await screen.findByRole("button", { name: "Make customer only" })
    )
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1]?.body).toMatchObject({
      is_supplier: false,
      expected_updated_at: "2026-10-20T10:05:00.654321+00:00",
    })
    expect(await within(sheet).findByText("Customer only")).toBeInTheDocument()
  })

  it("shows a supplier-only party's real role when opened as a customer", async () => {
    stubParties()
    const { page: sheet } = await openRecordPage(
      "customers",
      "al-noor",
      "Al Noor Mobile Trading",
      { details: true }
    )
    expect(within(sheet).getByText("Supplier only")).toBeInTheDocument()
    expect(within(sheet).queryByText("Customer only")).not.toBeInTheDocument()
  })

  it("keeps a cashier from removing a role the server would refuse", async () => {
    authState.role = "cashier"
    stubParties()
    const customers = await openRecordPage(
      "customers",
      "gulf",
      "Gulf Devices W.L.L.",
      { details: true }
    )
    const customer = customers.page
    // No supplier terms are set, so a cashier may change the supplier role.
    expect(
      within(customer).getByRole("combobox", { name: "Also" })
    ).toBeInTheDocument()
    customers.unmount()

    // A customer role may carry a credit limit a cashier cannot see.
    const { page: supplier } = await openRecordPage(
      "suppliers",
      "gulf",
      "Gulf Devices W.L.L.",
      { details: true }
    )
    expect(within(supplier).getByText("Also a customer")).toBeInTheDocument()
    expect(
      within(supplier).getByText("Preferred wholesale partner.")
    ).toBeInTheDocument()
    expect(
      within(supplier).queryByRole("combobox", { name: "Also" })
    ).not.toBeInTheDocument()
    // Purchases are not a cashier's, so neither are their chips.
    expect(
      within(supplier).queryByRole("link", { name: "New purchase" })
    ).toBeNull()
    expect(
      within(supplier).queryByRole("link", { name: "New purchase order" })
    ).toBeNull()
  })

  it("marks a supplier's due follow-up on its Notes tab", async () => {
    stubParties()
    renderPartiesList("suppliers", "?supplier=al-noor")
    const supplier = await screen.findByRole("complementary", {
      name: peekName("Al Noor Mobile Trading"),
    })
    expect(
      await within(supplier).findByRole("tab", { name: /Notes, 1 due/ })
    ).toBeInTheDocument()
  })

  it("shows a customer's details as plain text to a person who may not edit contacts", async () => {
    authState.role = "cashier"
    authState.capabilities = []
    stubParties()
    const { page: sheet } = await openRecordPage(
      "customers",
      "gulf",
      "Gulf Devices W.L.L.",
      { details: true }
    )
    expect(within(sheet).getByText("Name")).toBeInTheDocument()
    expect(
      within(sheet).queryByRole("button", { name: /^Edit / })
    ).not.toBeInTheDocument()
    expect(
      within(sheet).queryByRole("button", {
        name: /^Add (mobile|email|a short description)/,
      })
    ).not.toBeInTheDocument()
  })

  it("keeps account documents from cashiers without asking for the statement", async () => {
    authState.role = "cashier"
    const seen: { url: string; method: string }[] = []
    stubParties(undefined, seen)
    const user = userEvent.setup()
    const { page: sheet } = await openRecordPage(
      "customers",
      "gulf",
      "Gulf Devices W.L.L."
    )
    // The sections sit beside the details, outside their region.
    await user.click(screen.getByRole("tab", { name: "Account" }))
    expect(
      await screen.findByText(
        /Account documents are for the owner and accountant/i
      )
    ).toBeInTheDocument()
    // Archiving stays owner-only.
    await user.click(
      within(sheet).getByRole("button", {
        name: "More for Gulf Devices W.L.L.",
      })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Pin to sidebar" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Show on calendar" })
    ).toHaveAttribute("href", expect.stringContaining("date=2026-10-01"))
    expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull()
    expect(seen.some((request) => request.url.includes("/statement"))).toBe(
      false
    )
  })

  it("shows a company's contact links and adds a follow-up note", async () => {
    const company = {
      id: "trading",
      display_name: "Doha Trading",
      entity_type: "company",
      is_customer: true,
      is_supplier: false,
      notes: "",
      is_active: true,
      legal_name: "Doha Trading W.L.L.",
      phone: "5555 1234",
      email: "accounts@doha.test",
      map_url:
        "https://www.google.com/maps/place/Souq+Waqif,+Doha/@25.28,51.53",
      contact_name: "Khalid Rahman",
      contact_phone: "+974 5566 7788",
    }
    const notes = [
      {
        id: "n1",
        party_id: "trading",
        body: "Call about the revised quote.",
        follow_up_on: "2020-01-05",
        created_by_user_id: "u1",
        created_by_name: "staff",
        created_at: "2020-01-01T08:00:00Z",
        done_at: null,
        done_by_name: null,
      },
    ]
    const posted: unknown[] = []
    const edited: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties/trading/notes/n1/edit")) {
          edited.push(JSON.parse(init!.body as string))
          return json({ ...notes[0], body: "Call about the new quote." })
        }
        if (input.endsWith("/api/parties/trading/notes")) {
          if (init?.method === "POST") {
            posted.push(JSON.parse(init.body as string))
            return json({ ...notes[0], id: "n2", follow_up_on: null })
          }
          return json({ rows: notes })
        }
        if (input.endsWith("/api/parties")) return json([...parties, company])
        if (input.endsWith("/api/parties/trading")) return json(company)
        return json([])
      })
    )
    const user = userEvent.setup()

    const { page: sheet } = await openRecordPage(
      "customers",
      "trading",
      "Doha Trading",
      { details: true }
    )
    const details = within(sheet).getByRole("region", { name: "Company" })
    const actions = within(sheet).getByRole("navigation", {
      name: "Customer actions",
    })
    // Two saved mobiles (the company's and its contact person's): Call asks
    // which, naming each as its row on the sheet.
    await user.click(
      within(actions).getByRole("button", { name: "Call: choose a number" })
    )
    expect(
      await screen.findByRole("menuitem", {
        name: /^Mobile\s*\+974 5555 1234$/,
      })
    ).toHaveAttribute("href", "tel:+97455551234")
    expect(
      screen.getByRole("menuitem", {
        name: /^Khalid Rahman\s*\+974 5566 7788$/,
      })
    ).toHaveAttribute("href", "tel:+97455667788")
    await user.keyboard("{Escape}")
    expect(
      within(details).getByRole("link", { name: "WhatsApp +974 5555 1234" })
    ).toHaveAttribute("href", "https://wa.me/97455551234")
    // The map link reads as its place and opens the whole link.
    expect(
      within(details).getByRole("link", {
        name: "Open Souq Waqif, Doha in Google Maps",
      })
    ).toHaveAttribute("href", company.map_url)
    const contact = within(sheet).getByRole("region", {
      name: "Contact person",
    })
    expect(within(contact).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Khalid Rahman"
    )
    expect(
      within(contact).getByRole("link", { name: "WhatsApp +974 5566 7788" })
    ).toHaveAttribute("href", "https://wa.me/97455667788")
    // + opens one more contact mobile, Qatar's code first; Escape drops it.
    await user.click(
      within(contact).getByRole("button", { name: "Add another mobile" })
    )
    const added = within(contact).getByRole("textbox", { name: "Mobile 2" })
    expect(added).toHaveFocus()
    expect(
      within(added.closest("dd")!).getByRole("combobox", {
        name: "Country code",
      })
    ).toHaveTextContent("+974")
    await user.keyboard("{Escape}")
    expect(within(contact).queryByText("Mobile 2")).not.toBeInTheDocument()

    // An overdue follow-up puts a dot on Notes until it is done.
    await user.click(await screen.findByRole("tab", { name: /Notes, 1 due/ }))
    expect(screen.getByRole("tab", { name: /Notes/ })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      screen.getByRole("region", { name: "Follow-ups" })
    ).toHaveTextContent("Overdue")

    // A saved note is an open field: click in, change it, leave to save.
    const saved = screen.getByRole("group", {
      name: "Call about the revised quote.",
    })
    const body = within(saved).getByRole("textbox", { name: "Note" })
    await user.clear(body)
    await user.type(body, "Call about the new quote.")
    await user.tab()
    await waitFor(() =>
      expect(edited).toEqual([
        { body: "Call about the new quote.", follow_up_on: "2020-01-05" },
      ])
    )
    expect(
      within(saved).getByRole("button", { name: "Follow up on" })
    ).toBeInTheDocument()

    // The + beside the Follow-ups heading opens the composer; an empty note
    // is refused.
    await user.click(screen.getByRole("button", { name: "New note" }))
    await user.click(screen.getByRole("button", { name: "Add note" }))
    expect(screen.getByText("Write a note first.")).toBeInTheDocument()
    await user.type(
      screen.getByRole("textbox", { name: "New note" }),
      "Prefers WhatsApp."
    )
    await user.click(screen.getByRole("button", { name: "Add note" }))
    await waitFor(() =>
      expect(posted).toEqual([
        {
          body: "Prefers WhatsApp.",
          follow_up_on: null,
          idempotency_key: expect.stringMatching(/^party-note-/),
        },
      ])
    )
  })

  it("adds a person from the Person choice and turns the sheet into the profile", async () => {
    const posted: Record<string, unknown>[] = []
    const created = {
      id: "corner",
      display_name: "Corner Store",
      entity_type: "person",
      is_customer: true,
      is_supplier: false,
      notes: "",
      is_active: true,
      phone: "+974 5555 1234",
      email: "owner@example.invalid",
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
        if (input.endsWith("/api/parties")) return json(parties)
        if (input.endsWith("/api/parties/corner")) return json(created)
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPartiesList()
    await user.click(await screen.findByRole("button", { name: "New" }))
    const sheet = await screen.findByRole("complementary", {
      name: "Add customer",
    })
    // The add form is a property page in the peek, its name first.
    expect(within(sheet).getByRole("textbox", { name: "Name" })).toHaveFocus()
    // A blank name is caught before anything is sent.
    await user.click(
      within(sheet).getByRole("button", { name: "Save customer" })
    )
    expect(within(sheet).getByText("Enter a name.")).toBeInTheDocument()
    expect(posted).toHaveLength(0)
    await user.type(
      within(sheet).getByRole("textbox", { name: "Name" }),
      "Corner Store"
    )
    await user.type(
      within(sheet).getByRole("textbox", { name: "Mobile" }),
      "5555 1234"
    )
    await user.type(
      within(sheet).getByRole("textbox", { name: "Email" }),
      "owner@example.invalid"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save customer" })
    )
    await waitFor(() =>
      expect(posted[0]).toMatchObject({
        display_name: "Corner Store",
        entity_type: "person",
        phone: "+974 5555 1234",
        email: "owner@example.invalid",
        is_customer: true,
        is_supplier: false,
      })
    )
    // The same sheet now shows the saved customer's profile.
    expect(
      await screen.findByRole("complementary", {
        name: peekName("Corner Store"),
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("complementary", { name: "Add customer" })
    ).not.toBeInTheDocument()
  })

  it("reuses a matching record instead of a second one, adding the supplier role when needed", async () => {
    const hamad = {
      id: "c-1",
      display_name: "Hamad Phones",
      phone: "+974 5555 0001",
      notes: "",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    }
    const writes: { method: string; url: string; body: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method && init.method !== "GET") {
          writes.push({
            method: init.method,
            url: input,
            body: typeof init.body === "string" ? JSON.parse(init.body) : null,
          })
          return json({ ...hamad, is_supplier: true })
        }
        if (input.endsWith("/api/parties")) return json([...parties, hamad])
        if (input.endsWith("/api/parties/fatima")) return json(parties[2])
        if (input.endsWith("/api/parties/c-1"))
          return json({ ...hamad, is_supplier: true })
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    const customers = renderPartiesList()
    await user.click(await screen.findByRole("button", { name: "New" }))
    const customerSheet = await screen.findByRole("complementary", {
      name: "Add customer",
    })
    await user.type(
      within(customerSheet).getByRole("textbox", { name: "Name" }),
      "fatima al-sabah"
    )
    await user.click(
      within(customerSheet).getByRole("button", { name: "Save customer" })
    )
    expect(
      await within(customerSheet).findByText(
        "Use the existing record, or tick that this is a different one."
      )
    ).toBeInTheDocument()
    await user.click(
      within(customerSheet).getByRole("button", { name: /^Use/ })
    )
    expect(
      await screen.findByRole("complementary", {
        name: peekName("Fatima Al-Sabah"),
      })
    ).toBeInTheDocument()
    expect(writes).toEqual([])
    customers.unmount()

    // A matching customer becomes a supplier too, keeping its saved roles.
    renderPartiesList("suppliers")
    await user.click(await screen.findByRole("button", { name: "New" }))
    const supplierSheet = await screen.findByRole("complementary", {
      name: "Add supplier",
    })
    await user.type(
      within(supplierSheet).getByRole("textbox", { name: "Mobile" }),
      "+974 5555 0001"
    )
    await user.click(
      within(supplierSheet).getByRole("button", {
        name: "Use Hamad Phones as a supplier too",
      })
    )
    await waitFor(() =>
      expect(writes).toEqual([
        {
          method: "PATCH",
          url: "/api/parties/c-1",
          body: {
            display_name: "Hamad Phones",
            is_customer: true,
            is_supplier: true,
          },
        },
      ])
    )
  })

  it("creates a company customer or supplier with a separate contact and opens its profile", async () => {
    const posted: Record<string, unknown>[] = []
    const createdCustomer = {
      id: "company-1",
      display_name: "Demo Devices Company",
      entity_type: "company",
      notes: "",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    }
    const createdSupplier = {
      ...createdCustomer,
      id: "s-new",
      display_name: "Doha Mobile Wholesale",
      is_customer: false,
      is_supplier: true,
    }
    const created = [createdCustomer, createdSupplier]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/parties") && init?.method === "POST") {
          if (typeof init.body !== "string")
            throw new Error("Expected JSON party body")
          posted.push(JSON.parse(init.body))
          return json(created[posted.length - 1], 201)
        }
        if (input.endsWith("/api/parties"))
          return json(created.slice(0, posted.length))
        const single = created.find((party) =>
          input.endsWith(`/api/parties/${party.id}`)
        )
        if (single) return json(single)
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        return json([])
      })
    )
    const user = userEvent.setup()
    const customers = renderPartiesList()
    await user.click(await screen.findByRole("button", { name: "New" }))
    const customerSheet = await screen.findByRole("complementary", {
      name: "Add customer",
    })
    await user.click(
      within(customerSheet).getByRole("combobox", { name: "Type" })
    )
    await user.click(await screen.findByRole("option", { name: "Company" }))
    await user.type(
      within(customerSheet).getByRole("textbox", { name: "Name" }),
      "Demo Devices Company"
    )
    await user.type(
      within(customerSheet).getByRole("textbox", { name: "Email" }),
      "accounts@example.invalid"
    )
    await user.type(
      within(customerSheet).getByRole("textbox", { name: "Contact person" }),
      "Demo purchasing contact"
    )
    await user.type(
      within(customerSheet).getByRole("textbox", { name: "Job title" }),
      "Purchasing manager"
    )
    await user.type(
      within(customerSheet).getByRole("textbox", { name: "Contact email" }),
      "buyer@example.invalid"
    )
    await user.click(
      within(customerSheet).getByRole("button", { name: "Save customer" })
    )
    await waitFor(() =>
      expect(posted[0]).toMatchObject({
        display_name: "Demo Devices Company",
        entity_type: "company",
        contact_name: "Demo purchasing contact",
        contact_email: "buyer@example.invalid",
        contact_role: "Purchasing manager",
        email: "accounts@example.invalid",
        is_customer: true,
        is_supplier: false,
        source_context: "directory",
      })
    )
    // The saved customer opens in the same sheet.
    expect(
      await screen.findByRole("complementary", {
        name: peekName("Demo Devices Company"),
      })
    ).toBeInTheDocument()
    customers.unmount()

    // Suppliers adds a company in the same kind of page; Company comes first.
    renderPartiesList("suppliers")
    await user.click(await screen.findByRole("button", { name: "New" }))
    const supplierSheet = await screen.findByRole("complementary", {
      name: "Add supplier",
    })
    await user.type(
      within(supplierSheet).getByRole("textbox", { name: "Name" }),
      "Doha Mobile Wholesale"
    )
    await user.type(
      within(supplierSheet).getByRole("textbox", { name: "Mobile" }),
      "+974 4444 1000"
    )
    await user.click(
      within(supplierSheet).getByRole("button", { name: "Save supplier" })
    )
    await waitFor(() =>
      expect(posted[1]).toMatchObject({
        display_name: "Doha Mobile Wholesale",
        entity_type: "company",
        phone: "+974 4444 1000",
        is_customer: false,
        is_supplier: true,
      })
    )
    expect(
      await screen.findByRole("complementary", {
        name: peekName("Doha Mobile Wholesale"),
      })
    ).toBeInTheDocument()
  })

  it("opens the add form from the section menu's create link", async () => {
    renderPartiesList("customers", "?create=true")
    expect(
      await screen.findByRole("complementary", { name: "Add customer" })
    ).toBeInTheDocument()
    cleanup()
    renderPartiesList("suppliers", "?create=true")
    expect(
      await screen.findByRole("complementary", { name: "Add supplier" })
    ).toBeInTheDocument()
  })

  it("asks once before a row replaces a half-typed customer, and the next New is empty", async () => {
    stubParties()
    const user = userEvent.setup()
    renderPartiesList()
    const row = await screen.findByRole("button", {
      name: "Open Fatima Al-Sabah",
    })
    const nameField = async () =>
      within(
        await screen.findByRole("complementary", { name: "Add customer" })
      ).getByRole("textbox", { name: "Name" })
    await user.click(screen.getByRole("button", { name: "New" }))
    await user.type(await nameField(), "Corner Sto")

    await user.click(row)
    await screen.findByRole("alertdialog")
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await nameField()).toHaveValue("Corner Sto")

    await user.click(row)
    await screen.findByRole("alertdialog")
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await screen.findByRole("complementary", {
      name: peekName("Fatima Al-Sabah"),
    })
    expect(screen.queryByRole("alertdialog")).toBeNull()

    await user.click(screen.getByRole("button", { name: "New" }))
    expect(await nameField()).toHaveValue("")
  })

  it("keeps the add form and shows a rejected save", async () => {
    let answer = () => {}
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/parties") && init?.method === "POST") {
          await held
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
    await user.click(await screen.findByRole("button", { name: "New" }))
    const sheet = await screen.findByRole("complementary", {
      name: "Add customer",
    })
    await user.type(
      within(sheet).getByRole("textbox", { name: "Name" }),
      "Corner Store"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save customer" })
    )
    // The form stays until its save is answered, and the agent knows of it.
    await waitFor(() =>
      expect(
        within(sheet).getByRole("button", { name: "Close" })
      ).toBeDisabled()
    )
    expect(isSheetSaving()).toBe(true)
    answer()
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Name taken"
    )
    expect(within(sheet).getByRole("button", { name: "Close" })).toBeEnabled()
    expect(isSheetSaving()).toBe(false)
    expect(within(sheet).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Corner Store"
    )
  })
})

describe("Customer and supplier lookup", () => {
  const lookupParties = [
    {
      id: "phone-party",
      display_name: "Phone Holder",
      phone: "+974 5501 2345",
      is_customer: true,
      is_supplier: false,
      notes: "",
      is_active: true,
    },
    {
      id: "legal-party",
      display_name: "Trading Alias",
      legal_name: "Gulf Devices W.L.L. Legal",
      entity_type: "company",
      is_customer: true,
      is_supplier: true,
      notes: "",
      is_active: true,
    },
    {
      id: "contact-party",
      display_name: "Someone Else",
      email: "primary@example.invalid",
      contact_name: "Mariam Buyer",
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
      is_customer: true,
      is_supplier: true,
      notes: "",
      is_active: false,
    },
  ]

  it("sends the settled search to the server and keeps search and status together", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/activity"))
          return json({ rows: [], has_more: false })
        if (input.endsWith("/api/parties")) return json(lookupParties)
        return json([])
      })
    )
    const user = userEvent.setup()
    const suppliers = renderPartiesList("suppliers")

    await screen.findByRole("button", { name: "Open Trading Alias" })
    const supplierSearch = await openToolbarSearch(user, "Search suppliers")
    // The server gets the typed words trimmed, once typing settles.
    await user.type(supplierSearch, "  MARIAM   purchasing  ")
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open Trading Alias" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: "Open Someone Else" })
    ).toBeInTheDocument()
    expect(
      requestedUrls()
        .filter((url) => url.startsWith("/api/parties/suppliers?"))
        .map((url) => new URL(url, "http://test").searchParams.get("search"))
    ).toContain("MARIAM   purchasing")
    await user.clear(supplierSearch)
    await user.type(supplierSearch, "no-such-party-zz")
    expect(await screen.findByText("No matching suppliers")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("button", { name: "Open Trading Alias" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search suppliers" })
    ).toBeNull()
    suppliers.unmount()

    renderPartiesList("customers")
    await screen.findByRole("button", { name: "Open Phone Holder" })
    expect(
      screen.getByRole("button", { name: "Open Trading Alias" })
    ).toBeInTheDocument()
    const customerSearch = await openToolbarSearch(user, "Search customers")
    await user.type(customerSearch, "5501")
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open Trading Alias" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: "Open Phone Holder" })
    ).toBeInTheDocument()
    await user.clear(customerSearch)
    await user.type(customerSearch, "dual")
    expect(await screen.findByText("No matching customers")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Archived" }))
    expect(
      await screen.findByRole("button", { name: "Open Archived Dual" })
    ).toBeInTheDocument()
    expect(customerSearch).toHaveValue("dual")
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
  } as Party
  const lines = [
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

  function renderAccount(party: Party) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const rootRoute = createRootRoute({
      component: () => (
        <QueryClientProvider client={queryClient}>
          <Outlet />
        </QueryClientProvider>
      ),
    })
    const accountRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <PartyAccount party={party} />,
    })
    const documentRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/documents/$documentId",
      component: () => <p>Document</p>,
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([accountRoute, documentRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    })
    return render(<RouterProvider router={router} />)
  }

  it("filters each account by number, type and entry kind, and recovers from no match or a failed refetch", async () => {
    let failing = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === "/api/parties/stmt-1/statement")
          return failing
            ? json({ error: { code: "unavailable", message: "boom" } }, 500)
            : json(lines)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderAccount(statementParty)

    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    expect(screen.getByText("2 lines")).toBeInTheDocument()
    const search = screen.getByLabelText("Search customer documents")

    // Every word must match a number, a document type or an entry kind;
    // ids and amounts are not searched.
    await user.type(search, "1042 owes")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    expect(screen.getByText("INV-1042")).toBeInTheDocument()
    expect(screen.queryAllByText("DEP-021")).toHaveLength(0)
    expect(screen.getByText("2 lines")).toBeInTheDocument()
    for (const [query, count] of [
      ["deposit", "1 of 3 lines"],
      ["0007", "1 of 3 lines"],
      ["invoice", "2 of 3 lines"],
    ] as const) {
      await user.clear(search)
      await user.type(search, query)
      expect(await screen.findByText(count)).toBeInTheDocument()
    }
    for (const query of ["1042 deposit", "zero-1", "2300"]) {
      await user.clear(search)
      await user.type(search, query)
      expect(
        await screen.findByText("No matching documents.")
      ).toBeInTheDocument()
    }

    // No match clears from its button or from the keyboard.
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    await user.type(search, "zzz-no-match")
    expect(
      await screen.findByText("No matching documents.")
    ).toBeInTheDocument()
    await user.tab()
    expect(
      screen.getByRole("button", { name: "Clear customer document search" })
    ).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText("3 lines")).toBeInTheDocument()
    expect(search).toHaveValue("")
    expect(search).toHaveFocus()
    expect(screen.getByText("QAR 2,300.00")).toBeInTheDocument()
    expect(screen.getByText("QAR 800.00")).toBeInTheDocument()

    // A failed refetch and Retry keep both typed searches.
    await user.type(search, "dep")
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    await user.type(screen.getByLabelText("Search supplier documents"), "adv")
    expect(await screen.findByText("1 of 2 lines")).toBeInTheDocument()
    failing = true
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    expect(
      await screen.findByText(
        "Account activity could not be loaded. Check the connection and try again."
      )
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Search customer documents")).toBeNull()
    failing = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("1 of 3 lines")).toBeInTheDocument()
    expect(screen.getByLabelText("Search customer documents")).toHaveValue(
      "dep"
    )
    expect(screen.getByText("DEP-021")).toBeInTheDocument()
    expect(screen.getByLabelText("Search supplier documents")).toHaveValue(
      "adv"
    )
    expect(screen.getByText("1 of 2 lines")).toBeInTheDocument()
    expect(screen.getByText("ADV-009")).toBeInTheDocument()
    focusManager.setFocused(undefined)
  })

  it("sorts each account by its own saved layout", async () => {
    // Only the customer account's layout sorts by amount.
    window.localStorage.setItem(
      "kawave.party-statement.customer.views.v1",
      JSON.stringify([
        {
          id: "all",
          name: "Customer account",
          layout: "table",
          sort: { column: "amount", dir: "asc" },
        },
      ])
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === "/api/parties/stmt-1/statement") return json(lines)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    try {
      renderAccount(statementParty)
      expect(await screen.findByText("3 lines")).toBeInTheDocument()
      await waitFor(() =>
        expect(
          screen.getAllByRole("link").map((link) => link.textContent)
        ).toEqual(["INV-0007", "DEP-021", "INV-1042", "BILL-087", "ADV-009"])
      )
    } finally {
      window.localStorage.removeItem("kawave.party-statement.customer.views.v1")
    }
  })
})
