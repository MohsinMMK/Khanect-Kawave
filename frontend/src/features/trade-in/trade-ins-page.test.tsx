import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useSearch,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { TradeInsPage } from "./trade-ins-page"
import { tradeInNote } from "./trade-in-database"
import { validateTradeInsSearch, type TradeInsSearch } from "./trade-in-search"
import { roleCapabilities } from "@/test/permission-fixtures"

const authState = vi.hoisted(() => ({
  user: { id: "books", username: "books", role: "accountant" } as {
    id: string
    username: string
    role: string
    capabilities?: string[]
  },
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: authState.user }),
}))

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: toasts }))

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })

const tradeIn = {
  id: "ti-1",
  doc_number: "TI-0001",
  transaction_date: "2026-10-12",
  posted_at: "2026-10-12T10:00:00Z",
  party_id: "cus-1",
  party_name: "Ahmed Hassan",
  value: "50.00",
  purchase: {
    id: "pur-3",
    doc_type: "purchase_invoice",
    doc_number: "PUR-0003",
    total: "100.00",
    items: ["iPhone 13"],
  },
  sale: {
    id: "inv-9",
    doc_type: "sales_invoice",
    doc_number: "INV-0009",
    total: "200.00",
    items: ["iPhone 15"],
  },
  memo: "",
  staff_name: "Books",
  status: "posted",
}

function installFetch() {
  const urls: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      urls.push(input)
      if (input.includes("/api/trade-ins?"))
        return json({ rows: [tradeIn], has_more: false, total: 1 })
      return json([])
    })
  )
  return urls
}

/** An open period that always holds today, and one that never does. */
const OPEN_PERIOD = {
  id: "per",
  name: "Open period",
  starts_on: "2000-01-01",
  ends_on: "2999-12-31",
}
const PAST_PERIOD = {
  id: "past",
  name: "September 1999",
  starts_on: "1999-09-01",
  ends_on: "1999-09-30",
}

function installTradeFixture({
  periods = [OPEN_PERIOD],
}: { periods?: (typeof OPEN_PERIOD)[] } = {}) {
  let posts = 0
  let payload: unknown
  // Flipped by a test to make the device or model disappear on refetch.
  const gone = { devices: false, variants: false }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = input
      if (url.endsWith("/api/trade-ins") && init?.method === "POST") {
        posts += 1
        payload = typeof init.body === "string" ? JSON.parse(init.body) : null
        return json(
          {
            offset_amount: "50.00",
            sale: { id: "sale-doc", doc_number: "SI-9", party_id: "ahmed" },
            purchase: {
              id: "purchase-doc",
              doc_number: "PO-9",
              party_id: "ahmed",
            },
          },
          201
        )
      }
      if (url.includes("/api/trade-ins?"))
        return json({ rows: [tradeIn], has_more: false, total: 1 })
      if (url.endsWith("/api/trade-ins/sale-doc")) return json(tradeIn)
      if (url.endsWith("/api/periods/open")) return json(periods)
      if (url.endsWith("/api/parties"))
        return json([
          {
            id: "ahmed",
            display_name: "Ahmed Hassan",
            is_active: true,
            is_customer: true,
            is_supplier: true,
            notes: "",
          },
          {
            id: "omar",
            display_name: "Omar Ali",
            is_active: true,
            is_customer: true,
            is_supplier: true,
            notes: "",
          },
          {
            id: "customer-only",
            display_name: "Customer Only",
            is_active: true,
            is_customer: true,
            is_supplier: false,
            notes: "",
          },
          {
            id: "inactive",
            display_name: "Inactive Dual",
            is_active: false,
            is_customer: true,
            is_supplier: true,
            notes: "",
          },
        ])
      if (url.endsWith("/api/products"))
        return json([{ id: "product-1", name: "Pixel 9" }])
      if (url.endsWith("/api/variants") && gone.variants) return json([])
      if (url.endsWith("/api/variants"))
        return json([
          {
            id: "serial-variant",
            product_id: "product-1",
            sku: "SER",
            name: "Serial Phone",
            is_active: true,
            tracking_mode: "serialized",
            required_identifier_kind: "serial",
          },
          {
            id: "imei-variant",
            product_id: "product-2",
            sku: "IMEI",
            name: "Dual SIM Phone",
            is_active: true,
            tracking_mode: "serialized",
            required_identifier_kind: "imei",
          },
        ])
      if (url.includes("/api/devices") && gone.devices) return json([])
      if (url.includes("/api/devices"))
        return json([
          {
            id: "device",
            variant_id: "imei-variant",
            status: "available",
            identifiers: [
              {
                identifier_type: "imei",
                value: "OUT-1",
                manufacturer_scope: null,
              },
              {
                identifier_type: "imei",
                value: "OUT-2",
                manufacturer_scope: null,
              },
            ],
          },
        ])
      return json([])
    })
  )
  return {
    gone,
    getPayload: () => payload,
    getPosts: () => posts,
  }
}

function renderTradeIns(path = "/trade-ins") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  // Mirrors `routes/_app/trade-ins.tsx`.
  const trade = createRoute({
    getParentRoute: () => root,
    path: "/trade-ins",
    validateSearch: validateTradeInsSearch,
    component: function TradeInsTestRoute() {
      const search = validateTradeInsSearch(
        useSearch({ strict: false }) as Record<string, unknown>
      )
      const navigate = useNavigate({ from: "/trade-ins" })
      const write = (patch: Partial<TradeInsSearch>, replace = true) =>
        void navigate({
          search: (previous) => ({ ...previous, ...patch }),
          replace,
        })
      return (
        <TradeInsPage
          search={search}
          onSearchChange={write}
          onCreate={() =>
            write({ create: undefined, new: true, trade: undefined }, false)
          }
        />
      )
    },
  })
  const document = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Document detail</p>,
  })
  const customers = createRoute({
    getParentRoute: () => root,
    path: "/customers",
    component: () => <p>Customers</p>,
  })
  const devices = createRoute({
    getParentRoute: () => root,
    path: "/devices",
    component: () => <p>Devices</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([trade, document, customers, devices]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <SidebarProvider>
      <RouterProvider router={router} />
    </SidebarProvider>
  )
  return Object.assign(router, { queryClient })
}

type User = ReturnType<typeof userEvent.setup>

function region(name: string) {
  return within(screen.getByRole("region", { name }))
}

/** The register row's Open button; its name is the row's label. */
const OPEN_ROW = "Open TI-0001, Ahmed Hassan"

/** The side peek of a trade-in, named after its number. */
function peekName(number: string) {
  return `${number}, trade-in page`
}

async function openAddForm(user: User) {
  await screen.findByRole("button", { name: OPEN_ROW })
  await user.click(screen.getByRole("button", { name: "New trade-in" }))
  return screen.findByRole("dialog", { name: "New trade-in" })
}

async function chooseCustomer(user: User, name = "Ahmed Hassan") {
  const input = await screen.findByRole("combobox", { name: "Customer" })
  await user.click(input)
  await user.click(await screen.findByRole("option", { name }))
}

async function chooseModel(user: User, name: RegExp) {
  await user.click(screen.getByLabelText("Model"))
  await user.click(await screen.findByRole("option", { name }))
}

async function chooseSoldDevice(user: User) {
  await user.click(screen.getByRole("combobox", { name: "Device" }))
  await user.click(await screen.findByRole("option", { name: /OUT-1/ }))
  await user.type(screen.getByLabelText("Sale price"), "200")
}

async function payOnAccount(user: User, offset = "50") {
  await user.type(
    region("Paid to customer").getByLabelText("On account QAR"),
    "100"
  )
  await user.type(
    region("Paid by customer").getByLabelText("On account QAR"),
    "200"
  )
  await user.type(screen.getByLabelText("Applied amount"), offset)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  window.localStorage.clear()
  authState.user = { id: "books", username: "books", role: "accountant" }
})

describe("tradeInNote", () => {
  it("shows the typed note and hides the old automatic text", () => {
    expect(tradeInNote({ memo: " Cracked back " })).toBe("Cracked back")
    expect(tradeInNote({ memo: "trade-in offset" })).toBe("")
    expect(tradeInNote({ memo: "" })).toBe("")
  })
})

describe("TradeInsPage", () => {
  it("lists trade-ins as a database, opens the purchase and sale from the peek and asks for cancelled ones", async () => {
    const urls = installFetch()
    const user = userEvent.setup()
    const router = renderTradeIns()

    // The register is the shared database: its views as tabs, the open
    // view as a table.
    expect(
      await screen.findByRole("button", { name: "All trade-ins" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Cancelled" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("table", { name: "All trade-ins" })
    ).toBeInTheDocument()
    const open = await screen.findByRole("button", { name: OPEN_ROW })
    expect(urls.find((url) => url.includes("/api/trade-ins?"))).toContain(
      "sort=date_desc"
    )
    await user.click(open)

    await waitFor(() =>
      expect((router.state.location.search as TradeInsSearch).trade).toBe(
        "ti-1"
      )
    )
    const peek = await screen.findByRole("complementary", {
      name: peekName("TI-0001"),
    })
    // A saved trade-in's number only shows.
    const title = within(peek).getByRole("textbox", {
      name: "Trade-in number",
    })
    expect(title).toHaveValue("TI-0001")
    expect(title).toHaveAttribute("readonly")
    expect(
      within(peek).getAllByRole("link", { name: "Open purchase PUR-0003" })[0]
    ).toHaveAttribute("href", "/documents/pur-3")
    expect(
      within(peek).getAllByRole("link", { name: "Open sale INV-0009" })[0]
    ).toHaveAttribute("href", "/documents/inv-9")
    // The register's columns are the page's properties.
    expect(
      within(peek).getByRole("list", { name: "Trade-in properties" })
    ).toBeInTheDocument()
    await user.click(within(peek).getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        (router.state.location.search as TradeInsSearch).trade
      ).toBeUndefined()
    )

    // The Cancelled view asks the server for cancelled trade-ins.
    await user.click(screen.getByRole("button", { name: "Cancelled" }))
    await waitFor(() =>
      expect(
        urls.some(
          (url) =>
            url.includes("/api/trade-ins?") && url.includes("status=cancelled")
        )
      ).toBe(true)
    )

    // An older link's Cancelled tab opens the Cancelled view once and
    // leaves the URL.
    cleanup()
    window.localStorage.clear()
    const cancelledUrls = installFetch()
    const linked = renderTradeIns("/trade-ins?view=cancelled")
    await screen.findByRole("button", { name: OPEN_ROW })
    await waitFor(() =>
      expect(
        cancelledUrls.some(
          (url) =>
            url.includes("/api/trade-ins?") && url.includes("status=cancelled")
        )
      ).toBe(true)
    )
    await waitFor(() =>
      expect(
        (linked.state.location.search as TradeInsSearch).view
      ).toBeUndefined()
    )
  })

  it("says a linked trade-in the shop does not have was not found, with nothing to try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/api/trade-ins?"))
          return json({ rows: [tradeIn], has_more: false, total: 1 })
        if (input.endsWith("/api/trade-ins/ti-missing"))
          return json(
            { error: { code: "not_found", message: "Trade-in not found." } },
            404
          )
        return json([])
      })
    )
    renderTradeIns("/trade-ins?trade=ti-missing")

    const sheet = await screen.findByRole("complementary", {
      name: peekName("Trade-in"),
    })
    expect(
      await within(sheet).findByText("Trade-in not found")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText(
        "This trade-in could not be found. Search for it in Trade-ins."
      )
    ).toBeInTheDocument()
    expect(
      within(sheet).queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })

  it("opens New trade-in as one sheet over the register, closes back and opens from the create link", async () => {
    installTradeFixture()
    const user = userEvent.setup()
    const router = renderTradeIns()

    const sheet = await openAddForm(user)
    await waitFor(() =>
      expect(router.state.location.search as TradeInsSearch).toMatchObject({
        new: true,
      })
    )
    // One sheet, no steps: every section and one save button at once.
    for (const name of [
      "Customer",
      "Device bought",
      "Paid to customer",
      "Device sold",
      "Paid by customer",
    ])
      expect(within(sheet).getByRole("region", { name })).toBeInTheDocument()
    expect(
      within(sheet).getByRole("button", { name: "Save trade-in" })
    ).toBeEnabled()
    expect(within(sheet).queryByRole("button", { name: "Continue" })).toBeNull()
    // Today's period is chosen on its own.
    expect(within(sheet).queryByLabelText("Accounting period")).toBeNull()

    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        (router.state.location.search as TradeInsSearch).new
      ).toBeUndefined()
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New trade-in" })
      ).not.toBeInTheDocument()
    )

    // The sidebar's create link turns into the add form.
    cleanup()
    const linked = renderTradeIns("/trade-ins?create=true")
    expect(
      await screen.findByRole("dialog", { name: "New trade-in" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(linked.state.location.search as TradeInsSearch).toMatchObject({
        new: true,
      })
    )
    expect(
      (linked.state.location.search as TradeInsSearch).create
    ).toBeUndefined()
  })

  it("keeps the register from roles outside the books and New trade-in from staff without the purchase permission", async () => {
    authState.user = { id: "cash", username: "cash", role: "cashier" }
    const urls = installFetch()
    renderTradeIns()
    expect(await screen.findByText("Not permitted")).toBeInTheDocument()
    expect(urls.some((url) => url.includes("/api/trade-ins"))).toBe(false)
    expect(
      screen.queryByRole("button", { name: "New trade-in" })
    ).not.toBeInTheDocument()
    cleanup()

    installTradeFixture()
    authState.user = {
      id: "books",
      username: "books",
      role: "accountant",
      capabilities: roleCapabilities("accountant", { purchase_record: false }),
    } as typeof authState.user
    renderTradeIns("/trade-ins?new=true")

    await screen.findByRole("button", { name: OPEN_ROW })
    expect(
      screen.queryByRole("button", { name: "New trade-in" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("dialog", { name: "New trade-in" })
    ).not.toBeInTheDocument()
  })
})

describe("New trade-in sheet", () => {
  it("shows errors only after the first save, blocks a vanished device or model and asks for a period when none holds today", async () => {
    const fixture = installTradeFixture()
    const user = userEvent.setup()
    const router = renderTradeIns()

    const sheet = await openAddForm(user)
    expect(
      within(sheet).queryByText("Choose a customer who is also a supplier.")
    ).toBeNull()
    await user.click(
      within(sheet).getByRole("button", { name: "Save trade-in" })
    )
    expect(
      await within(sheet).findByText(
        "Choose a customer who is also a supplier."
      )
    ).toBeInTheDocument()
    expect(within(sheet).getByText("Choose the model.")).toBeInTheDocument()
    expect(
      within(sheet).getByText("Choose a device in stock.")
    ).toBeInTheDocument()
    expect(fixture.getPosts()).toBe(0)

    // A chosen device or model that disappears blocks the save again.
    await chooseCustomer(user)
    await chooseModel(user, /Dual SIM Phone · IMEI/)
    await user.type(screen.getByLabelText("IMEI 1"), "IN-1")
    await user.type(screen.getByLabelText("Agreed value"), "100")
    await chooseSoldDevice(user)
    await payOnAccount(user)
    expect(screen.queryByText("Choose a device in stock.")).toBeNull()
    expect(screen.queryByText("Choose the model.")).toBeNull()
    fixture.gone.devices = true
    await act(async () => {
      router.queryClient.setQueryData(keys.devices("available"), {
        devices: [],
        complete: true,
      })
      // Query updates reach the sheet on the next macrotask.
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))
    expect(
      await screen.findByText("Choose a device in stock.")
    ).toBeInTheDocument()
    fixture.gone.variants = true
    await act(async () => {
      router.queryClient.setQueryData(keys.variants, [])
      // Query updates reach the sheet on the next macrotask.
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))
    expect(await screen.findByText("Choose the model.")).toBeInTheDocument()
    expect(fixture.getPosts()).toBe(0)

    // With no period holding today, staff choose one.
    cleanup()
    const past = installTradeFixture({ periods: [PAST_PERIOD] })
    renderTradeIns()
    await openAddForm(user)
    await chooseCustomer(user)
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /September 1999/ })
    )
    await chooseModel(user, /Dual SIM Phone · IMEI/)
    await user.type(screen.getByLabelText("IMEI 1"), "IN-1")
    await user.type(screen.getByLabelText("Agreed value"), "100")
    await chooseSoldDevice(user)
    await payOnAccount(user)
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))
    await waitFor(() => expect(past.getPosts()).toBe(1))
    expect(past.getPayload()).toMatchObject({
      period_id: "past",
      purchase: { period_id: "past" },
      sale: { period_id: "past" },
    })
  })

  it("posts a contract-valid serial trade-in and shows it in the sheet", async () => {
    const fixture = installTradeFixture()
    const user = userEvent.setup()
    const router = renderTradeIns()
    const invalidate = vi.spyOn(router.queryClient, "invalidateQueries")

    await openAddForm(user)
    // Only active customers who are also suppliers are offered.
    await user.click(await screen.findByRole("combobox", { name: "Customer" }))
    const listbox = await screen.findByRole("listbox")
    expect(within(listbox).getByText("Omar Ali")).toBeInTheDocument()
    expect(within(listbox).queryByText("Customer Only")).toBeNull()
    expect(within(listbox).queryByText("Inactive Dual")).toBeNull()
    await user.click(
      within(listbox).getByRole("option", { name: "Ahmed Hassan" })
    )
    await chooseModel(user, /^Pixel 9 · Serial Phone · SER$/)
    await user.type(screen.getByLabelText("Serial number"), "SER-1")
    await user.type(screen.getByLabelText("Brand"), "Acme")
    await user.type(screen.getByLabelText("Agreed value"), "100")
    await chooseSoldDevice(user)
    await payOnAccount(user)
    await user.type(screen.getByLabelText("Note"), " Cracked back ")
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))

    await waitFor(() => expect(fixture.getPosts()).toBe(1))
    expect(fixture.getPayload()).toMatchObject({
      idempotency_key: expect.stringMatching(/^ti-/),
      period_id: "per",
      party_id: "ahmed",
      offset_amount: "50.00",
      memo: "Cracked back",
      purchase: {
        idempotency_key: expect.stringMatching(/^ti-p-/),
        period_id: "per",
        party_id: "ahmed",
        source: "individual",
        devices: [
          {
            variant_id: "serial-variant",
            condition: "used",
            unit_cost: "100.00",
            identifiers: [
              {
                identifier_type: "serial",
                value: "SER-1",
                manufacturer_scope: "Acme",
              },
            ],
          },
        ],
        accessories: [],
        settlements: [{ method: "on_account", amount: "100.00" }],
      },
      sale: {
        idempotency_key: expect.stringMatching(/^ti-s-/),
        period_id: "per",
        party_id: "ahmed",
        discount_amount: "0.00",
        lines: [{ kind: "device", device_id: "device", unit_price: "200.00" }],
        settlements: [{ method: "on_account", amount: "200.00" }],
      },
    })
    expect(toasts.success).toHaveBeenCalledWith("Trade-in saved.")
    // The saved trade-in opens in the peek, loaded from its sale's id.
    const profile = await screen.findByRole("complementary", {
      name: peekName("TI-0001"),
    })
    expect(
      within(profile).getAllByRole("link", { name: "Open sale INV-0009" })[0]
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search as TradeInsSearch).toMatchObject({
        trade: "sale-doc",
      })
    )
    expect((router.state.location.search as TradeInsSearch).new).toBeUndefined()
    for (const prefix of ["documents", "devices", "reports"])
      expect(invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: businessQueryKey([prefix]) })
      )
    expect(fixture.getPosts()).toBe(1)
  })

  it("keeps dual IMEI, ignores a scanner's Enter and blocks an applied amount above either on-account part", async () => {
    const fixture = installTradeFixture()
    const user = userEvent.setup()
    renderTradeIns()

    await openAddForm(user)
    await chooseCustomer(user)
    await chooseModel(user, /Dual SIM Phone · IMEI/)
    await user.type(screen.getByLabelText("IMEI 1"), "IN-1")
    await user.type(screen.getByLabelText("Agreed value"), "100")
    await chooseSoldDevice(user)
    await payOnAccount(user)
    // The trade-in is complete: a scanner's Enter suffix must still not post.
    await user.type(screen.getByLabelText("IMEI 2"), "IN-2{Enter}")
    await user.type(screen.getByLabelText("Applied amount"), "{Enter}")
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(fixture.getPosts()).toBe(0)

    await user.clear(screen.getByLabelText("Applied amount"))
    await user.type(screen.getByLabelText("Applied amount"), "150")
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))
    expect(
      await screen.findByText(
        "Enter an amount above zero, up to the on-account amount on both sides."
      )
    ).toBeInTheDocument()
    expect(fixture.getPosts()).toBe(0)

    await user.clear(screen.getByLabelText("Applied amount"))
    await user.type(screen.getByLabelText("Applied amount"), "50")
    await user.clear(screen.getByLabelText("IMEI 2"))
    await user.type(screen.getByLabelText("IMEI 2"), "IN-1")
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))
    expect(
      await screen.findByText(
        "IMEI 1 and IMEI 2 are the same. Enter the second IMEI."
      )
    ).toBeInTheDocument()
    expect(fixture.getPosts()).toBe(0)

    await user.clear(screen.getByLabelText("IMEI 2"))
    await user.type(screen.getByLabelText("IMEI 2"), "IN-2")
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))
    await waitFor(() => expect(fixture.getPosts()).toBe(1))
    expect(fixture.getPayload()).toMatchObject({
      purchase: {
        devices: [
          {
            identifiers: [
              { identifier_type: "imei", value: "IN-1" },
              { identifier_type: "imei", value: "IN-2" },
            ],
          },
        ],
      },
    })
  })
})
