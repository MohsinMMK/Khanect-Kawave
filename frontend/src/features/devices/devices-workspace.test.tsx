import type { ComponentPropsWithoutRef, ReactNode } from "react"
import { act } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DeviceDetailPage, DevicesListPage } from "./devices-workspace"
import { keys } from "@/lib/query-keys"

const auth = { role: "cashier" }
const originalViewportWidth = window.innerWidth

vi.mock("@/lib/auth", () => ({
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
  useParams: () => ({ deviceId: "dev-1" }),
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
    renderPage(<DeviceDetailPage />)
    await user.click(
      await screen.findByRole("button", { name: "Copy IMEI 001234567890123" })
    )
    expect(write).toHaveBeenCalledWith("001234567890123")
    expect(screen.queryByText(/Cost/)).not.toBeInTheDocument()
    write.mockRestore()
  })

  it("offers owners the purchase intake entry point from Devices", async () => {
    auth.role = "owner"
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (input: string) =>
          catalogResponse(String(input)) ?? devicePage([])
      )
    )
    renderPage(<DevicesListPage />)
    expect(
      await screen.findByRole("link", { name: "Receive device" })
    ).toHaveAttribute("href", "/purchases")
  })

  it("omits cost columns and text for cashier", async () => {
    auth.role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/dev-1"))
          return json({ ...device, acquisition_cost: null, current_cost: null })
        if (url.includes("/api/devices/page"))
          return devicePage([
            { ...device, acquisition_cost: null, current_cost: null },
          ])
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    renderPage(<DevicesListPage />)
    expect(await screen.findByText("Available")).toBeInTheDocument()
    expect(screen.queryByText("Cost")).not.toBeInTheDocument()
    expect(screen.queryByText(/QAR 100\.00/)).not.toBeInTheDocument()
    renderPage(<DeviceDetailPage />)
    expect(await screen.findByText(/IMEI 111111111111111/)).toBeInTheDocument()
    expect(screen.queryByText(/Acquisition/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Cost/)).not.toBeInTheDocument()
  })

  it("shows cost for owner", async () => {
    auth.role = "owner"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/dev-1")) return json(device)
        if (url.includes("/api/devices/page")) return devicePage([device])
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    renderPage(<DevicesListPage />)
    expect(await screen.findByText("Cost")).toBeInTheDocument()
    expect(screen.getAllByText("QAR 100.00")).toHaveLength(2)
  })

  it("loads the next device page without losing the first page", async () => {
    const requests: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) {
          requests.push(url)
          const cursor = new URL(url, "http://local").searchParams.get("cursor")
          if (cursor === "dev-1") {
            return devicePage([
              {
                ...device,
                id: "dev-2",
                identifiers: [
                  { ...device.identifiers[0], value: "222222222222222" },
                ],
              },
            ])
          }
          return devicePage([device], "dev-1")
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicesListPage />)
    expect(await screen.findByText("1 loaded device")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Load more devices" }))
    expect(await screen.findByText("2 loaded devices")).toBeInTheDocument()
    expect(screen.getByText("IMEI 111111111111111")).toBeInTheDocument()
    expect(screen.getByText("IMEI 222222222222222")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Load more devices" })
    ).toBeNull()
    expect(requests).toHaveLength(2)
  })

  it("groups units by status and keeps dual IMEIs on one linked row", async () => {
    auth.role = "owner"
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
        id: "dev-sold",
        status: "sold",
        current_cost: "0.00",
        identifiers: [
          {
            id: "id-sold",
            identifier_type: "serial",
            value: "SERIAL-SOLD",
            manufacturer_scope: "Apple",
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
    const user = userEvent.setup()
    renderPage(<DevicesListPage />)

    const availableRow = await screen.findByRole("button", {
      name: /Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111/,
    })
    expect(
      within(availableRow).getByText("IMEI 111111111111111")
    ).toBeInTheDocument()
    expect(
      within(availableRow).getByText("IMEI 222222222222222")
    ).toBeInTheDocument()
    expect(screen.queryByText("SERIAL-SOLD")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Expand Sold (1)" }))
    expect(await screen.findByText(/SERIAL-SOLD/)).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", {
        name: /Inspect Apple iPhone 15 128GB Black, Serial SERIAL-SOLD/,
      })
    )
    expect(screen.getAllByText("QAR 0.00")).toHaveLength(2)
  })

  it("distinguishes same-variant unit links by exact identifiers", async () => {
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
    renderPage(<DevicesListPage />)

    expect(
      await screen.findByRole("button", {
        name: "Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111 / IMEI 222222222222222",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Inspect Apple iPhone 15 128GB Black, IMEI 333333333333333",
      })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", {
        name: /Inspect Apple iPhone 15 128GB Black/,
      })
    ).toHaveLength(2)
  })

  it("auto-expands filtered results without changing normal disclosure state", async () => {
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
    const user = userEvent.setup()
    renderPage(<DevicesListPage />)
    const rowName = /Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111/

    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Collapse Available (1)" })
    )
    expect(
      screen.queryByRole("button", { name: rowName })
    ).not.toBeInTheDocument()

    await user.type(
      screen.getByRole("textbox", { name: "Search by IMEI or serial number" }),
      "111111111111111"
    )
    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: rowName })
      ).not.toBeInTheDocument()
    )

    // Search by (IMEI / Serial) lives in the header's Filters popover.
    await user.click(screen.getByRole("button", { name: /^Filters/ }))
    await screen.findByRole("dialog", { name: "Filters" })
    await user.click(screen.getByRole("combobox", { name: "Search by" }))
    await user.click(await screen.findByRole("option", { name: "Serial" }))
    await user.type(
      screen.getByRole("textbox", { name: "Search by IMEI or serial number" }),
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

  it("opens selected device details in a bottom drawer on mobile", async () => {
    const dualImeiDevice = {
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
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page"))
          return devicePage([dualImeiDevice])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DevicesListPage />, 390)

    const row = await screen.findByRole("button", {
      name: /Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111/,
    })
    expect(row).toHaveAttribute("aria-pressed", "false")
    await user.click(row)
    const drawer = await screen.findByRole("dialog", {
      name: "Device details",
    })
    expect(within(drawer).getByText("111111111111111")).toBeInTheDocument()
    expect(within(drawer).getByText("222222222222222")).toBeInTheDocument()
    expect(
      within(drawer).getByRole("link", { name: "Open full device" })
    ).toHaveAttribute("href", "/devices/$deviceId")
    expect(within(drawer).queryByText("Cost")).not.toBeInTheDocument()
    await user.click(
      within(drawer).getByRole("button", { name: "Close device details" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Device details" })
      ).toBeNull()
    )
  })

  it("keeps the mobile drawer closed when a refresh drops and later returns the selected device", async () => {
    const live: (typeof device)[] = [device]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage(live)
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPage(<DevicesListPage />, 390)
    const refreshPages = async (): Promise<void> => {
      await act(async () => {
        await queryClient.invalidateQueries({
          queryKey: keys.devicePages("imei||"),
        })
      })
    }

    await user.click(
      await screen.findByRole("button", {
        name: /Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111/,
      })
    )
    expect(
      await screen.findByRole("dialog", { name: "Device details" })
    ).toBeInTheDocument()

    live.splice(0, 1)
    await refreshPages()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Device details" })
      ).toBeNull()
    )

    live.push(device)
    await refreshPages()
    expect(
      await screen.findByRole("button", {
        name: /Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111/,
      })
    ).toHaveAttribute("aria-pressed", "false")
    expect(screen.queryByRole("dialog", { name: "Device details" })).toBeNull()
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
          return json(device)
        }
        if (url.includes("/api/devices/dev-1")) return json(device)
        if (url.includes("/api/devices")) return json([device])
        if (url.includes("/api/periods")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPage(<DeviceDetailPage />)
    await user.click(
      await screen.findByRole("button", {
        name: "Correct IMEI or serial number",
      })
    )
    await user.click(await screen.findByLabelText("IMEI or serial number"))
    await user.click(
      await screen.findByRole("option", { name: /IMEI 111111111111111/ })
    )
    await user.type(screen.getByLabelText("New value"), "999999999999999")
    await user.type(screen.getByLabelText("Reason"), "typo")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({
      identifier_id: "id-1",
      new_value: "999999999999999",
    })
    expect(JSON.stringify(posted[0])).not.toContain("111111111111111")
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
    renderPage(<DeviceDetailPage />)
    await user.click(await screen.findByRole("button", { name: "More" }))
    await user.click(await screen.findByRole("menuitem", { name: "Write off" }))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /Open month/ }))
    await user.click(screen.getByRole("button", { name: "Write off" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Till closed")
    await user.click(screen.getByRole("button", { name: "Write off" }))
    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[0]?.idempotency_key).toBe(posted[1]?.idempotency_key)
    expect(posted[0]?.period_id).toBe("per-1")
  })

  it("keeps the explicit selection unavailable instead of swapping to another device after a same-filter refresh", async () => {
    const devB = {
      ...device,
      id: "dev-2",
      identifiers: [
        { ...device.identifiers[0], id: "id-2", value: "333333333333333" },
      ],
    }
    const devA = { ...device, id: "dev-1" }
    const live: (typeof device)[] = [devB, devA]
    const requests: { url: string; method: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        requests.push({ url, method: init?.method ?? "GET" })
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage(live)
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPage(<DevicesListPage />)
    const pane = (): HTMLElement => {
      const aside = document.querySelector(
        'aside[aria-label="Selected device details"]'
      )
      expect(aside).not.toBeNull()
      return aside as HTMLElement
    }
    const refreshPages = async (): Promise<void> => {
      await act(async () => {
        await queryClient.invalidateQueries({
          queryKey: keys.devicePages("imei||"),
        })
      })
    }

    expect(
      await screen.findByRole("button", {
        name: "Inspect Apple iPhone 15 128GB Black, IMEI 333333333333333",
      })
    ).toBeInTheDocument()
    expect(within(pane()).getByText("333333333333333")).toBeInTheDocument()
    expect(
      within(pane()).queryByText("111111111111111")
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole("button", {
        name: "Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111",
      })
    )
    await waitFor(() =>
      expect(within(pane()).getByText("111111111111111")).toBeInTheDocument()
    )
    expect(
      within(pane()).getByRole("button", { name: "Copy IMEI" })
    ).toBeInTheDocument()

    live.splice(1, 1)
    const pageUrlsBefore: string[] = requests
      .filter((request) => request.url.includes("/api/devices/page"))
      .map((request) => request.url)
    expect(pageUrlsBefore.length).toBeGreaterThan(0)
    await refreshPages()
    const pageUrls: string[] = requests
      .filter((request) => request.url.includes("/api/devices/page"))
      .map((request) => request.url)
    expect(pageUrls.length).toBeGreaterThan(pageUrlsBefore.length)
    const firstQuery = new URL(pageUrlsBefore[0], "http://local").search
    for (const url of pageUrls) {
      expect(new URL(url, "http://local").search).toBe(firstQuery)
    }

    // QueryClient notifications can replace the reader after invalidate resolves.
    // Re-query the live aside on each poll, not once before a scoped async find.
    await waitFor(() =>
      expect(
        within(pane()).getByText("Selected device unavailable")
      ).toBeInTheDocument()
    )
    expect(
      within(pane()).getByText(/no longer in the current results/)
    ).toBeInTheDocument()
    expect(
      within(pane()).queryByText("333333333333333")
    ).not.toBeInTheDocument()
    expect(
      within(pane()).queryByRole("button", { name: "Copy IMEI" })
    ).not.toBeInTheDocument()
    expect(document.querySelector('button[aria-pressed="true"]')).toBeNull()
    expect(requests.every((request) => request.method === "GET")).toBe(true)

    live.splice(0, 0, devA)
    await refreshPages()
    await waitFor(() =>
      expect(within(pane()).getByText("111111111111111")).toBeInTheDocument()
    )
    expect(
      within(pane()).queryByText("333333333333333")
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole("button", {
        name: "Inspect Apple iPhone 15 128GB Black, IMEI 333333333333333",
      })
    )
    await waitFor(() =>
      expect(within(pane()).getByText("333333333333333")).toBeInTheDocument()
    )
  })

  it("keeps the explicit device selection when its row reorders within a same-filter refresh", async () => {
    const devB = {
      ...device,
      id: "dev-2",
      identifiers: [
        { ...device.identifiers[0], id: "id-2", value: "333333333333333" },
      ],
    }
    const devA = { ...device, id: "dev-1" }
    // A starts first but becomes second after refresh: default-first fallback
    // must not satisfy the explicit-ID assertion below.
    const live: (typeof device)[] = [devA, devB]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        const catalog = catalogResponse(url)
        if (catalog) return catalog
        if (url.includes("/api/devices/page")) return devicePage(live)
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPage(<DevicesListPage />)
    await user.click(
      await screen.findByRole("button", {
        name: "Inspect Apple iPhone 15 128GB Black, IMEI 111111111111111",
      })
    )
    const pane = document.querySelector(
      'aside[aria-label="Selected device details"]'
    ) as HTMLElement
    expect(within(pane).getByText("111111111111111")).toBeInTheDocument()

    live.reverse()
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: keys.devicePages("imei||"),
      })
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Inspect Apple iPhone 15 128GB Black, IMEI 333333333333333",
        })
      ).toBeInTheDocument()
    )
    expect(within(pane).getByText("111111111111111")).toBeInTheDocument()
    expect(
      within(pane).queryByText("Selected device unavailable")
    ).not.toBeInTheDocument()
  })
})
