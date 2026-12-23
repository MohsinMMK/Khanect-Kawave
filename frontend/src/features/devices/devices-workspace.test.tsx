import type { ComponentPropsWithoutRef, ReactNode } from "react"
import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DevicePage } from "./device-page"
import { DevicesListPage } from "./devices-workspace"
import type { DevicesSearch } from "./device-register-search"
import { keys } from "@/lib/query-keys"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { openToolbarSearch } from "@/test/toolbar-search"

const auth = { role: "cashier" }
const router = vi.hoisted(() => ({ navigate: vi.fn() }))
const camera = vi.hoisted(() => ({ code: "" }))
const originalViewportWidth = window.innerWidth

vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onScan,
    onOpenChange,
  }: {
    onScan: (code: string) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onScan(camera.code)
        onOpenChange(false)
      }}
    >
      Camera reads
    </button>
  ),
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "u1", username: "user", role: auth.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => router.navigate,
  useCanGoBack: () => false,
  useLocation: () => "/devices",
  useBlocker: () => ({ status: "idle" }),
  useRouter: () => ({
    history: { back: vi.fn(), flush: vi.fn(), subscribe: () => () => {} },
  }),
  Link: ({
    children,
    to,
    params: _params,
    search: _search,
    ...props
  }: {
    children: ReactNode
    to: string
    params?: Record<string, string>
    search?: Record<string, unknown>
  } & Omit<ComponentPropsWithoutRef<"a">, "href">) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  router.navigate.mockReset()
  auth.role = "cashier"
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalViewportWidth,
  })
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function devicePage(items: unknown[], nextCursor: string | null = null) {
  return json({ items, next_cursor: nextCursor })
}

const device = {
  id: "dev-1",
  variant_id: "var-1",
  product_name: "iPhone 15",
  product_brand: "Apple",
  variant_name: "128GB Black",
  sku: "IP15-128-BLK",
  condition_at_acquisition: "new",
  status: "available",
  acquisition_cost: "100.00",
  current_cost: "100.00",
  notes: "",
  identifiers: [
    {
      id: "id-1",
      identifier_type: "imei",
      value: "111111111111111",
      manufacturer_scope: null,
    },
  ],
  warranties: [],
}

const products = [
  {
    id: "prod-1",
    name: "iPhone 15",
    brand: "Apple",
    notes: "",
    is_active: true,
  },
]

const variants = [
  {
    id: "var-1",
    product_id: "prod-1",
    sku: "IP15-128-BLK",
    name: "128GB Black",
    tracking_mode: "serialized",
    condition_default: "new",
    required_identifier_kind: "imei",
    is_active: true,
  },
]

function catalogResponse(url: string) {
  if (url.includes("/api/custom-properties?"))
    return json({
      properties: [],
      values: {},
      records: {},
      back_links: [],
      system_links: [],
      stamps: {},
      labels: {},
    })
  if (url.endsWith("/images")) return json([])
  if (url.includes("/api/products")) return json(products)
  if (url.includes("/api/variants")) return json(variants)
  return null
}

function renderPage(page: ReactNode, width = 1440) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
  )
  return Object.assign(view, { queryClient })
}

/** The register with its URL search held in state, as the route does. */
function DevicesHarness({
  initial = {},
  onSearch,
}: {
  initial?: DevicesSearch
  onSearch?: (search: DevicesSearch) => void
}) {
  const [search, setSearch] = useState<DevicesSearch>(initial)
  return (
    <DevicesListPage
      search={search}
      onSearchChange={(patch) =>
        setSearch((current) => {
          const next = { ...current, ...patch }
          onSearch?.(next)
          return next
        })
      }
    />
  )
}

const rowName = /Open Apple iPhone 15 128GB Black, IMEI 111111111111111/
const sheetName = "Apple iPhone 15 128GB Black"
const peekName = `${sheetName}, device page`
const moreName = `More for ${sheetName}`

describe("DevicesWorkspace", () => {
  it("copies a saved IMEI exactly without exposing cashier costs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const catalog = catalogResponse(String(input))
        if (catalog) return catalog
        if (String(input).includes("/api/devices/dev-1"))
          return json({
            ...device,
            acquisition_cost: null,
            current_cost: null,
            identifiers: [
              { ...device.identifiers[0], value: "001234567890123" },
            ],
          })
        return json([])
      })
    )
    const user = userEvent.setup()
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue()
    renderPage(<DevicePage deviceId="dev-1" />)
    await user.click(await screen.findByRole("button", { name: "Copy IMEI" }))
    expect(write).toHaveBeenCalledWith("001234567890123")
    expect(screen.queryByText(/Cost/)).not.toBeInTheDocument()
    write.mockRestore()
  })

  it("opens a device's details on its catalog item's photo and name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/variants/var-1/images"))
          return json([
            {
              id: "img-1",
              variant_id: "var-1",
              mime: "image/webp",
              position: 0,
              is_primary: true,
              is_active: true,
            },
          ])
        if (url.endsWith("/api/brands"))
          return json([
            {
              id: "brand-apple",
              name: " apple",
              has_logo: true,
              is_active: true,
            },
          ])
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/dev-1")) return json(device)
        return json([])
      })
    )
    renderPage(<DevicePage deviceId="dev-1" />)
    const photo = await screen.findByRole("img", { name: sheetName })
    expect(photo).toHaveAttribute("src", "/api/variants/var-1/images/img-1")
    const hero = photo.closest("[data-slot=record-photo-hero]") as HTMLElement
    // Two lines beside the small photo: the product, then this item.
    expect(hero).toHaveTextContent("iPhone 15")
    // Photos are changed from the catalog item, not the device.
    expect(
      within(hero).queryByRole("button", { name: /photo/i })
    ).not.toBeInTheDocument()
  })

  it("keeps purchase links in More, receives a device in place and refreshes devices after the save", async () => {
    auth.role = "owner"
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/api/purchases") && init?.method === "POST") {
          posts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : null
          )
          return json(
            { id: "po1", doc_number: "PO-1", lines: [], settlements: [] },
            201
          )
        }
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage([])
        if (url.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (url.endsWith("/api/parties"))
          return json([
            {
              id: "supplier-1",
              display_name: "Device supplier",
              is_supplier: true,
              is_customer: false,
              is_active: true,
              notes: "",
            },
          ])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              status: "open",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPage(<DevicesHarness />)
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(
      await screen.findByRole("button", { name: "More device actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Purchases" })
    ).toHaveAttribute("href", "/purchases")
    expect(
      screen.getByRole("menuitem", { name: "Purchase orders" })
    ).toHaveAttribute("href", "/purchase-orders")
    await user.click(
      screen.getByRole("menuitem", { name: "Search by serial number" })
    )
    await user.click(
      screen.getByRole("button", { name: "More device actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Search by IMEI" })
    )
    expect(
      screen.queryByRole("link", { name: "Receive device" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Receive device" }))
    // The purchase sheet opens over Devices, with its device fields.
    const sheet = await screen.findByRole("dialog", { name: "New purchase" })
    await user.click(
      await within(sheet).findByRole("combobox", { name: "Supplier" })
    )
    await user.click(
      await screen.findByRole("option", { name: "Device supplier" })
    )
    await user.click(within(sheet).getByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", {
        name: "iPhone 15 · 128GB Black · IP15-128-BLK",
      })
    )
    await user.type(
      within(sheet).getByRole("textbox", { name: "Unit cost" }),
      "100"
    )
    await user.type(within(sheet).getByLabelText("IMEI 1"), "001234567890123")
    await user.click(within(sheet).getByRole("button", { name: "Add device" }))
    await user.type(within(sheet).getByLabelText("On account QAR"), "100")
    await user.click(
      within(sheet).getByRole("button", { name: "Save purchase" })
    )
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(
      await screen.findByRole("heading", { name: "Purchase PO-1 saved" })
    ).toBeInTheDocument()
    // The register stays on Devices and reloads its device pages.
    await waitFor(() =>
      expect(
        invalidate.mock.calls.map(([filters]) => filters?.queryKey)
      ).toContainEqual(keys.devicePages("imei|||").slice(0, -1))
    )
  })

  it("shows cost to owners in the register and the device sheet, never to cashiers", async () => {
    // The server leaves costs out for a cashier.
    const shown = () =>
      auth.role === "owner"
        ? device
        : { ...device, acquisition_cost: null, current_cost: null }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage([shown()])
        if (url.includes("/api/devices/dev-1")) return json(shown())
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    auth.role = "cashier"
    renderPage(<DevicesHarness />)
    await user.click(await screen.findByRole("button", { name: rowName }))
    const cashierSheet = await screen.findByRole("complementary", {
      name: peekName,
    })
    expect(
      await within(cashierSheet).findByText("111111111111111")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Cost/)).not.toBeInTheDocument()
    expect(screen.queryByText(/QAR 100\.00/)).not.toBeInTheDocument()
    expect(
      within(cashierSheet).queryByRole("navigation", { name: "Device actions" })
    ).toBeNull()
    cleanup()
    renderPage(<DevicePage deviceId="dev-1" />)
    expect(await screen.findByText("111111111111111")).toBeInTheDocument()
    expect(screen.queryByText(/Acquisition/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Cost/)).not.toBeInTheDocument()
    cleanup()

    auth.role = "owner"
    renderPage(<DevicesHarness />)
    await screen.findByRole("button", { name: rowName })
    const table = screen.getByRole("table")
    expect(within(table).getByText("Cost")).toBeInTheDocument()
    expect(within(table).getAllByText("QAR 100.00")).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: rowName }))
    const sheet = await screen.findByRole("complementary", { name: peekName })
    // The Cost property, then what it cost when bought in Details.
    expect(within(sheet).getByText("Acquisition")).toBeInTheDocument()
    expect(within(sheet).getAllByText("QAR 100.00")).toHaveLength(2)
  })

  it("distinguishes same-variant rows by exact identifiers", async () => {
    const rows = [
      {
        ...device,
        identifiers: [
          device.identifiers[0],
          {
            id: "id-2",
            identifier_type: "imei",
            value: "222222222222222",
            manufacturer_scope: null,
          },
        ],
      },
      {
        ...device,
        id: "dev-2",
        identifiers: [
          {
            id: "id-3",
            identifier_type: "imei",
            value: "333333333333333",
            manufacturer_scope: null,
          },
        ],
      },
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage(rows)
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    renderPage(<DevicesHarness />)

    expect(
      await screen.findByRole("button", {
        name: "Open Apple iPhone 15 128GB Black, IMEI 111111111111111 / IMEI 222222222222222",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Open Apple iPhone 15 128GB Black, IMEI 333333333333333",
      })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", {
        name: /Open Apple iPhone 15 128GB Black/,
      })
    ).toHaveLength(2)
  })

  it("filters by status view and searches one exact IMEI or serial number", async () => {
    const fetchCalls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        fetchCalls.push(url)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) {
          const search = new URL(url, "http://local").searchParams
          const imei = search.get("imei")
          const serial = search.get("serial")
          if (imei && imei !== "111111111111111") return devicePage([])
          if (serial && serial !== "SERIAL-ONE") return devicePage([])
          if (search.get("status") === "sold") return devicePage([])
          return devicePage([
            {
              ...device,
              identifiers: [
                device.identifiers[0],
                {
                  id: "serial-1",
                  identifier_type: "serial",
                  value: "SERIAL-ONE",
                  manufacturer_scope: "Apple",
                },
              ],
            },
          ])
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const searches: DevicesSearch[] = []
    const user = userEvent.setup()
    renderPage(<DevicesHarness onSearch={(search) => searches.push(search)} />)

    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()
    // A saved view asks the server for its status; the URL keeps no view.
    await user.click(screen.getByRole("button", { name: "Sold" }))
    expect(
      await screen.findByRole("heading", { name: "No devices" })
    ).toBeInTheDocument()
    expect(fetchCalls.some((url) => url.includes("status=sold"))).toBe(true)
    expect(searches.some((search) => "status" in search)).toBe(false)
    await user.click(screen.getByRole("button", { name: "All devices" }))
    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()

    const field = await openToolbarSearch(
      user,
      "Search by IMEI or serial number"
    )
    await user.type(field, "999999999999999")
    expect(await screen.findByText("No matching devices")).toBeInTheDocument()
    // The search settles into the URL before it looks anything up.
    expect(searches.at(-1)).toMatchObject({ q: "999999999999999" })
    expect(fetchCalls.filter((url) => /[?&]imei=/.test(url))).toEqual([
      expect.stringContaining("imei=999999999999999"),
    ])
    await user.clear(field)
    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()

    // Searching serial numbers instead of IMEIs lives in More.
    await user.click(
      screen.getByRole("button", { name: "More device actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Search by serial number" })
    )
    await user.type(
      await openToolbarSearch(user, "Search by IMEI or serial number"),
      "SERIAL-ONE"
    )
    await waitFor(() =>
      expect(fetchCalls.some((url) => url.includes("serial=SERIAL-ONE"))).toBe(
        true
      )
    )
    expect(fetchCalls.some((url) => url.includes("imei=SERIAL-ONE"))).toBe(
      false
    )
  })

  it("looks a scanned number up as what it is, a serial or an IMEI", async () => {
    const fetchCalls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        fetchCalls.push(url)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage([device])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicesHarness />)
    await screen.findByRole("button", { name: rowName })
    const scan = async (code: string) => {
      camera.code = code
      await user.click(
        screen.getByRole("button", { name: "Scan IMEI or serial with camera" })
      )
      await user.click(screen.getByRole("button", { name: "Camera reads" }))
    }

    await scan("C39ZX1ABCD12")
    await waitFor(() =>
      expect(
        fetchCalls.some((url) => url.includes("serial=C39ZX1ABCD12"))
      ).toBe(true)
    )
    expect(fetchCalls.some((url) => url.includes("imei=C39"))).toBe(false)
    await scan("490154203237518")
    await waitFor(() =>
      expect(
        fetchCalls.some((url) => url.includes("imei=490154203237518"))
      ).toBe(true)
    )
    expect(fetchCalls.some((url) => url.includes("serial=4901"))).toBe(false)

    // An IMEI kept without its check digit is still an IMEI.
    await scan("C39ZX1ABCD12")
    await scan("35693803564380")
    await waitFor(() =>
      expect(
        fetchCalls.some((url) => url.includes("imei=35693803564380"))
      ).toBe(true)
    )
  })

  it("keeps one item's devices from the item link", async () => {
    const fetchCalls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        fetchCalls.push(url)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage([device])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const searches: DevicesSearch[] = []
    const user = userEvent.setup()
    renderPage(
      <DevicesHarness
        initial={{ item: "var-1" }}
        onSearch={(search) => searches.push(search)}
      />
    )

    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()
    expect(
      fetchCalls.some(
        (url) =>
          url.includes("/api/devices/page") && url.includes("variant_id=var-1")
      )
    ).toBe(true)
    // The rows carry their catalog names; the register loads no catalog.
    expect(
      fetchCalls.some(
        (url) => url.includes("/api/products") || url.includes("/api/variants")
      )
    ).toBe(false)
    await user.click(
      await screen.findByRole("button", {
        name: "Clear item filter: Apple iPhone 15 128GB Black",
      })
    )
    expect(searches.at(-1)?.item).toBeUndefined()
  })

  it("offers owners real device actions in the sheet", async () => {
    auth.role = "owner"
    const held = { ...device, status: "return_hold" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage([held])
        if (url.includes("/api/devices/dev-1")) return json(held)
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicesHarness initial={{ device: "dev-1" }} />)

    const sheet = await screen.findByRole("complementary", { name: peekName })
    const actions = await within(sheet).findByRole("navigation", {
      name: "Device actions",
    })
    // Correcting a number is a rare fix: it lives in More, not the chips.
    expect(
      within(actions).queryByRole("button", {
        name: "Correct IMEI or serial number",
      })
    ).toBeNull()
    await user.click(
      within(actions).getByRole("button", { name: "Release for sale" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Release for sale" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep waiting" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Release for sale" })
      ).toBeNull()
    )

    await user.click(within(sheet).getByRole("button", { name: moreName }))
    expect(
      await screen.findByRole("menuitem", {
        name: "Correct IMEI or serial number",
      })
    ).toBeInTheDocument()
    await user.click(await screen.findByRole("menuitem", { name: "Write off" }))
    expect(
      await screen.findByRole("dialog", { name: "Write off device" })
    ).toBeInTheDocument()
  })

  it("offers Write off only for a device in stock or awaiting inspection", async () => {
    auth.role = "owner"
    const sold = { ...device, status: "sold" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/dev-1")) return json(sold)
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicePage deviceId="dev-1" />)
    await user.click(await screen.findByRole("button", { name: moreName }))
    expect(
      await screen.findByRole("menuitem", {
        name: "Correct IMEI or serial number",
      })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Write off" })).toBeNull()
  })

  it("shows a device on its full page, with Back and Drawer returning to the register", async () => {
    auth.role = "owner"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/dev-1")) return json(device)
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicePage deviceId="dev-1" />)
    expect(
      await screen.findByRole("heading", { level: 1, name: sheetName })
    ).toBeInTheDocument()
    // An available device has no one-tap action, so no action row.
    expect(
      screen.queryByRole("navigation", { name: "Device actions" })
    ).toBeNull()
    // The register's columns are the page's properties; every number to
    // copy is one of the device's details.
    const properties = screen.getByRole("list", { name: "Device properties" })
    expect(within(properties).getByText("Item code")).toBeInTheDocument()
    const details = screen.getByRole("region", { name: "Device details" })
    expect(within(details).getByText("IMEI")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Warranty" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(router.navigate).toHaveBeenLastCalledWith({ to: "/devices" })
    await user.click(screen.getByRole("button", { name: "Layout" }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Drawer" })
    )
    expect(router.navigate).toHaveBeenLastCalledWith({
      to: "/devices",
      search: { device: "dev-1" },
      replace: true,
    })
  })

  it("corrects the selected identifier id from a labeled picker", async () => {
    auth.role = "owner"
    const posted: { identifier_id?: string; new_value?: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (
          url.includes("/api/devices/dev-1/identifier-corrections") &&
          init?.method === "POST"
        ) {
          posted.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          if (posted.length === 1)
            return json(
              {
                error: {
                  code: "conflict",
                  message: "That IMEI is already on another device.",
                },
              },
              409
            )
          return json(device)
        }
        if (url.includes("/api/devices/dev-1")) return json(device)
        if (url.includes("/api/devices")) return json([device])
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicePage deviceId="dev-1" />)
    await user.click(await screen.findByRole("button", { name: moreName }))
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Correct IMEI or serial number",
      })
    )
    // The sheet opens on the current number, ready to fix.
    expect(await screen.findByLabelText("New value")).toHaveValue(
      "111111111111111"
    )
    await user.click(await screen.findByLabelText("Number"))
    await user.click(
      await screen.findByRole("option", { name: /IMEI 111111111111111/ })
    )
    // Saving the current value unchanged says so and sends nothing.
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing to change.")
    expect(posted).toHaveLength(0)
    // Two scans joined in the field are not an IMEI.
    await user.clear(screen.getByLabelText("New value"))
    await user.type(
      screen.getByLabelText("New value"),
      "111111111111111888888888888888"
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "IMEI must contain 8 to 16 digits."
    )
    expect(posted).toHaveLength(0)
    await user.clear(screen.getByLabelText("New value"))
    await user.type(screen.getByLabelText("New value"), "888888888888888")
    expect(screen.queryByRole("alert")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(
      await screen.findByText("That IMEI is already on another device.")
    ).toBeInTheDocument()

    // A refusal from the last opening does not come back.
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
    await user.click(await screen.findByRole("button", { name: moreName }))
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Correct IMEI or serial number",
      })
    )
    expect(await screen.findByLabelText("New value")).toHaveValue(
      "111111111111111"
    )
    expect(screen.queryByRole("alert")).toBeNull()
    await user.clear(screen.getByLabelText("New value"))
    await user.type(screen.getByLabelText("New value"), "999999999999999")
    await user.type(screen.getByLabelText("Reason"), "typo")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1]).toMatchObject({
      identifier_id: "id-1",
      new_value: "999999999999999",
    })
    expect(JSON.stringify(posted[1])).not.toContain("111111111111111")

    // Opening it again starts from the current value, not the last draft.
    await user.click(await screen.findByRole("button", { name: moreName }))
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Correct IMEI or serial number",
      })
    )
    expect(await screen.findByLabelText("New value")).toHaveValue(
      "111111111111111"
    )
    expect(screen.getByLabelText("Reason")).toHaveValue("")
  })

  it("lets an owner add a device note, saved through the device PATCH", async () => {
    auth.role = "owner"
    const patched: unknown[] = []
    let current = device
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.includes("/api/devices/dev-1") && init?.method === "PATCH") {
          const body =
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          patched.push(body)
          current = { ...device, notes: body.notes }
          return json(current)
        }
        if (url.includes("/api/devices/dev-1")) return json(current)
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicePage deviceId="dev-1" />)
    await user.type(
      await screen.findByRole("textbox", { name: "Notes" }),
      "Box kept"
    )
    // Leaving the field keeps the note.
    await user.tab()
    await waitFor(() => expect(patched).toEqual([{ notes: "Box kept" }]))
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue(
      "Box kept"
    )
  })

  it("keeps the write-off idempotency key after a failed post", async () => {
    auth.role = "owner"
    const posted: { idempotency_key?: string; period_id?: string }[] = []
    let fail = true
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (
          url.includes("/api/devices/dev-1/write-off") &&
          init?.method === "POST"
        ) {
          posted.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          if (fail) {
            fail = false
            return json(
              { error: { code: "conflict", message: "Till closed" } },
              409
            )
          }
          return json({ id: "d1", doc_number: "WO-1" })
        }
        if (url.includes("/api/devices/dev-1")) return json(device)
        if (url.includes("/api/devices")) return json([device])
        if (url.includes("/api/periods")) {
          return json([
            {
              id: "per-1",
              name: "Open month",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicePage deviceId="dev-1" />)
    await user.click(await screen.findByRole("button", { name: moreName }))
    await user.click(await screen.findByRole("menuitem", { name: "Write off" }))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /Open month/ }))
    await user.type(screen.getByLabelText("Note (optional)"), "Water damage")
    await user.click(screen.getByRole("button", { name: "Write off" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Till closed")
    await user.click(screen.getByRole("button", { name: "Write off" }))
    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[0]?.idempotency_key).toBe(posted[1]?.idempotency_key)
    expect(posted[0]?.period_id).toBe("per-1")
    expect(posted[1]).toMatchObject({ memo: "Water damage" })
  })
})
