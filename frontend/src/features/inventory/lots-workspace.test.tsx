import { SidebarProvider } from "@/components/ui/sidebar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import { LotsWorkspace } from "./lots-workspace"

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "owner", role: "owner" } as AuthUser,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function client() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
}

describe("lots workspace", () => {
  it("hydrates settings controls and preserves flags on alert-only edits", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string; body: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined
        requests.push({ url, method: init?.method ?? "GET", body })
        if (url.endsWith("/api/variants"))
          return new Response(
            JSON.stringify([
              {
                id: "v-1",
                name: "Cable",
                sku: "CABLE",
                tracking_mode: "quantity",
                is_active: true,
              },
            ]),
            { status: 200 }
          )
        if (url.includes("/lot-settings")) {
          if ((init?.method ?? "GET") !== "GET") {
            return new Response(
              JSON.stringify({ ...body, variant_id: "v-1" }),
              {
                status: 200,
              }
            )
          }
          return new Response(
            JSON.stringify({
              variant_id: "v-1",
              lot_tracking: true,
              expiry_tracking: true,
              alert_window_days: 30,
            }),
            { status: 200 }
          )
        }
        if (url.includes("/lot-balances")) {
          return new Response(JSON.stringify([]), { status: 200 })
        }
        return new Response(JSON.stringify([]), { status: 200 })
      })
    )
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    // Controls hydrate from fetched settings: expiry stays checked.
    const expiry = await screen.findByRole("checkbox", {
      name: "Expiry tracking",
    })
    await waitFor(() => expect(expiry).toBeChecked())
    const window = screen.getByLabelText("Alert window (days)")
    await user.clear(window)
    await user.type(window, "45")
    await user.click(screen.getByRole("button", { name: "Save settings" }))
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === "PUT" &&
            request.url.includes("/lot-settings") &&
            (request.body as Record<string, unknown>).expiry_tracking ===
              true &&
            (request.body as Record<string, unknown>).alert_window_days === 45
        )
      ).toBe(true)
    )
  })
  const variantList = [
    {
      id: "v-1",
      name: "Cable",
      sku: "CABLE",
      tracking_mode: "quantity",
      is_active: true,
    },
    {
      id: "v-2",
      name: "Widget",
      sku: "WDG-2",
      tracking_mode: "quantity",
      is_active: false,
    },
    {
      id: "v-3",
      name: "Phone",
      sku: "PHONE-9",
      tracking_mode: "serialized",
      is_active: true,
    },
  ]
  function stubCatalog(
    requests: { url: string; method: string; body?: unknown }[],
    getCatalog: () => typeof variantList = () => variantList
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({
          url,
          method: init?.method ?? "GET",
          body:
            typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        })
        if (url.endsWith("/api/variants"))
          return new Response(JSON.stringify(getCatalog()), { status: 200 })
        if (url.endsWith("/api/inventory/locations"))
          return new Response(
            JSON.stringify([{ id: "loc-1", code: "SHOP", name: "Shop" }]),
            { status: 200 }
          )
        if (url.endsWith("/api/parties"))
          return new Response(
            JSON.stringify([
              { id: "supplier-1", display_name: "Supplier", is_supplier: true },
            ]),
            { status: 200 }
          )
        if (url.includes("/lot-settings")) {
          const variantId = url.split("/api/variants/")[1]?.split("/")[0]
          return new Response(
            JSON.stringify({
              variant_id: variantId,
              lot_tracking: true,
              expiry_tracking: false,
              alert_window_days: 30,
            }),
            { status: 200 }
          )
        }
        return new Response(JSON.stringify([]), { status: 200 })
      })
    )
  }
  it("refetches lot settings, balances and alerts after saving settings", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string }[] = []
    stubCatalog(requests)
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    const reads = (part: string) =>
      requests.filter(
        (request) => request.method === "GET" && request.url.includes(part)
      ).length
    await waitFor(() => expect(reads("/lot-settings")).toBe(1))
    await waitFor(() => expect(reads("/lot-balances")).toBe(1))
    await waitFor(() => expect(reads("/lot-alerts")).toBe(1))
    await user.click(
      await screen.findByRole("button", { name: "Save settings" })
    )
    // The screen's own invalidation reaches its queries (keys are not
    // double-prefixed), so each is read again.
    await waitFor(() => expect(reads("/lot-settings")).toBe(2))
    await waitFor(() => expect(reads("/lot-balances")).toBe(2))
    await waitFor(() => expect(reads("/lot-alerts")).toBe(2))
  })
  it("filters quantity choices by name/SKU and recovers on clear", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string }[] = []
    stubCatalog(requests)
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    const search = await screen.findByLabelText("Search items")
    await waitFor(() => expect(search).toBeEnabled())
    await user.type(search, "cable")
    expect(search).toHaveValue("cable")
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    expect(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    ).toBeTruthy()
    expect(screen.queryByRole("option", { name: "Widget · WDG-2" })).toBeNull()
    // Serialized variants are never offered, even when the search matches.
    await user.clear(search)
    await user.type(search, "phone")
    expect(screen.queryByRole("option", { name: /PHONE-9/ })).toBeNull()
    expect(await screen.findByText(/No matching item/)).toBeTruthy()
    // Clearing the search restores every quantity choice, inactive included.
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    expect(
      await screen.findByRole("option", { name: "Widget · WDG-2" })
    ).toBeTruthy()
    expect(screen.getByRole("option", { name: "Cable · CABLE" })).toBeTruthy()
    // Typing never fires a new variants request.
    expect(
      requests.filter((request) => request.url.endsWith("/api/variants"))
    ).toHaveLength(1)
    expect(
      requests.some((request) => request.url.includes("/lot-settings"))
    ).toBe(false)
  })
  it("keeps the draft stable when filtered out and loads only the explicit id", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string }[] = []
    stubCatalog(requests)
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    // Filter the drafted choice out of the list: the draft must survive.
    const search = await screen.findByLabelText("Search items")
    await waitFor(() => expect(search).toBeEnabled())
    await user.type(search, "zzz")
    expect(await screen.findByText(/No matching item/)).toBeTruthy()
    expect(screen.getByRole("combobox", { name: "Item" })).toHaveTextContent(
      "Cable · CABLE"
    )
    const load = screen.getByRole("button", { name: "Load" })
    expect(load).toBeEnabled()
    await user.click(load)
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === "GET" &&
            request.url.endsWith("/api/variants/v-1/lot-settings")
        )
      ).toBe(true)
    )
    // Only the explicit id loads; nothing else was requested.
    expect(
      requests.filter((request) => request.url.includes("/lot-settings"))
    ).toHaveLength(1)
    expect(await screen.findByText("Item tracking")).toBeTruthy()
    // Later search edits only refilter choices; loaded data stays put.
    await user.clear(screen.getByLabelText("Search items"))
    await waitFor(() =>
      expect(screen.queryByText(/No matching item/)).toBeNull()
    )
    expect(screen.getByText("Item tracking")).toBeTruthy()
    expect(
      requests.filter((request) => request.url.includes("/lot-settings"))
    ).toHaveLength(1)
  })
  it("drops a draft whose variant disappears on refetch so Load stays off", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string }[] = []
    let catalog = variantList
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({ url, method: init?.method ?? "GET" })
        if (url.endsWith("/api/variants"))
          return new Response(JSON.stringify(catalog), { status: 200 })
        return new Response(JSON.stringify([]), { status: 200 })
      })
    )
    const queryClient = client()
    render(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    expect(screen.getByRole("button", { name: "Load" })).toBeEnabled()

    catalog = variantList.filter((variant) => variant.id !== "v-1")
    await queryClient.invalidateQueries()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Load" })).toBeDisabled()
    )
    expect(
      screen.getByRole("combobox", { name: "Item" })
    ).not.toHaveTextContent("Cable · CABLE")
    expect(
      requests.some((request) => request.url.includes("/lot-settings"))
    ).toBe(false)
  })
  it("does not load on Enter inside Search items; only explicit Load applies", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string }[] = []
    stubCatalog(requests)
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    // Load A explicitly.
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === "GET" &&
            request.url.endsWith("/api/variants/v-1/lot-settings")
        )
      ).toBe(true)
    )
    expect(await screen.findByText("Item tracking")).toBeTruthy()
    // Draft B without loading it.
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Widget · WDG-2" })
    )
    // Typing in search then pressing Enter must not submit Load.
    const search = screen.getByLabelText("Search items")
    await user.click(search)
    await user.type(search, "wid")
    await user.keyboard("{Enter}")
    await waitFor(() => expect(search).toHaveValue("wid"))
    // Loaded A remains; B settings/balances never requested.
    expect(
      requests.some((request) => request.url.includes("/api/variants/v-2/"))
    ).toBe(false)
    expect(
      requests.filter((request) => request.url.includes("/lot-settings"))
    ).toHaveLength(1)
    expect(screen.getByText("Item tracking")).toBeTruthy()
    expect(screen.getByRole("combobox", { name: "Item" })).toHaveTextContent(
      "Widget · WDG-2"
    )
    expect(screen.getByText(/Loaded item:/)).toHaveTextContent(
      "Loaded item: Cable · CABLE"
    )
    expect(
      screen.getByText(/The selected item is not loaded/)
    ).toHaveTextContent("Choose Load to switch")
    // Explicit Load still applies the draft afterwards.
    await user.click(screen.getByRole("button", { name: "Load" }))
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === "GET" &&
            request.url.endsWith("/api/variants/v-2/lot-settings")
        )
      ).toBe(true)
    )
    expect(screen.getByText(/Loaded item:/)).toHaveTextContent(
      "Loaded item: Widget · WDG-2"
    )
    expect(screen.queryByText(/The selected item is not loaded/)).toBeNull()
  })
  it("names the loaded item and keeps settings and attribution on it until Load switches", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string; body?: unknown }[] = []
    stubCatalog(requests)
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    await screen.findByRole("button", { name: "Save settings" })
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Widget · WDG-2" })
    )

    async function saveAndAttribute() {
      await user.click(screen.getByRole("button", { name: "Save settings" }))
      await screen.findByText("Batch settings saved.")
      await user.click(screen.getByRole("combobox", { name: "Location" }))
      await user.click(
        await screen.findByRole("option", { name: "SHOP · Shop" })
      )
      await user.click(screen.getByRole("combobox", { name: "Supplier" }))
      await user.click(await screen.findByRole("option", { name: "Supplier" }))
      await user.type(
        screen.getByLabelText("Supplier batch number"),
        "REAL-LOT"
      )
      await user.type(screen.getByLabelText("Quantity"), "1.2500")
      await user.type(screen.getByLabelText("Reason"), "Counted supplier stock")
      await user.click(
        screen.getByRole("button", { name: "Assign old stock to a batch" })
      )
      await screen.findByText(
        "Old stock is now assigned to its batch. Total stock is unchanged."
      )
    }

    expect(screen.getByText(/Loaded item:/)).toHaveTextContent("Cable · CABLE")
    expect(screen.getByText(/The selected item is not loaded/)).toBeTruthy()
    await saveAndAttribute()
    expect(screen.getByText(/Loaded item:/)).toHaveTextContent("Cable · CABLE")
    expect(requests.filter((request) => request.method !== "GET")).toEqual([
      {
        url: "/api/variants/v-1/lot-settings",
        method: "PUT",
        body: {
          lot_tracking: true,
          expiry_tracking: false,
          alert_window_days: 30,
        },
      },
      {
        url: "/api/variants/v-1/lot-attribution",
        method: "POST",
        body: {
          idempotency_key: expect.any(String),
          location_id: "loc-1",
          supplier_id: "supplier-1",
          supplier_lot_code: "REAL-LOT",
          expiry_date: null,
          quantity: "1.2500",
          reason: "Counted supplier stock",
        },
      },
    ])
    expect(
      requests.some((request) => request.url.includes("/variants/v-2/"))
    ).toBe(false)

    await user.click(screen.getByRole("button", { name: "Load" }))
    await screen.findByRole("button", { name: "Save settings" })
    expect(screen.getByText(/Loaded item:/)).toHaveTextContent("Widget · WDG-2")
    expect(screen.queryByText(/The selected item is not loaded/)).toBeNull()
    expect(screen.getByLabelText("Quantity")).toHaveValue("")
    await saveAndAttribute()
    const mutations = requests.filter((request) => request.method !== "GET")
    expect(mutations.map(({ url, method }) => ({ url, method }))).toEqual([
      { url: "/api/variants/v-1/lot-settings", method: "PUT" },
      { url: "/api/variants/v-1/lot-attribution", method: "POST" },
      { url: "/api/variants/v-2/lot-settings", method: "PUT" },
      { url: "/api/variants/v-2/lot-attribution", method: "POST" },
    ])
    expect(mutations[3]?.body).toEqual({
      idempotency_key: expect.any(String),
      location_id: "loc-1",
      supplier_id: "supplier-1",
      supplier_lot_code: "REAL-LOT",
      expiry_date: null,
      quantity: "1.2500",
      reason: "Counted supplier stock",
    })
  })
  it("remembers the loaded identity when refreshed choices omit it without substituting another item", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string; body?: unknown }[] = []
    let catalog = variantList
    stubCatalog(requests, () => catalog)
    const queryClient = client()
    render(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    await screen.findByRole("button", { name: "Save settings" })
    catalog = variantList.filter((variant) => variant.id !== "v-1")
    await queryClient.invalidateQueries()
    expect(
      await screen.findByText(/This loaded item is not in the current choices/)
    ).toHaveTextContent("Choose an available item and use Load to switch")
    expect(screen.getByText(/Loaded item:/)).toHaveTextContent("Cable · CABLE")
    expect(screen.getByText(/Loaded item:/)).not.toHaveTextContent("Widget")
    expect(screen.getByRole("button", { name: "Load" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Save settings" }))
    await screen.findByText("Batch settings saved.")
    expect(requests.filter((request) => request.method === "PUT")).toEqual([
      {
        url: "/api/variants/v-1/lot-settings",
        method: "PUT",
        body: expect.any(Object),
      },
    ])
    expect(
      requests.some((request) => request.url.includes("/variants/v-2/"))
    ).toBe(false)
  })
  it("shows explicit missing name and SKU fallbacks with the loaded item ID", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    stubCatalog([], () => [{ ...variantList[0]!, name: "", sku: "" }])
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(await screen.findByRole("option", { name: "·" }))
    await user.click(screen.getByRole("button", { name: "Load" }))
    expect(screen.getByText(/Loaded item:/)).toHaveTextContent(
      "Loaded item: Item name unavailable · Product code unavailable (item ID: v-1)"
    )
    await screen.findByRole("button", { name: "Save settings" })
  })
  it("renders settings, attribution, and alert sections", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              {
                lot_id: "lot-1",
                variant_id: "v-1",
                variant_sku: "SKU-1",
                location_id: "loc-1",
                supplier_lot_code: "SUP-1",
                expiry_date: "2026-10-01",
                quantity: "5.0000",
                status: "expiring",
              },
            ]),
            { status: 200 }
          )
      )
    )
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    expect(
      screen.getByRole("heading", { name: "Batches & expiry" })
    ).toBeTruthy()
    expect(screen.getByRole("combobox", { name: "Item" })).toBeTruthy()
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Expiry alerts" })
      ).toBeTruthy()
    )
  })

  it("renders nothing-yet empty states for empty lot registers", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/variants"))
          return new Response(
            JSON.stringify([
              {
                id: "v-1",
                name: "Cable",
                sku: "CABLE",
                tracking_mode: "quantity",
                is_active: true,
              },
            ]),
            { status: 200 }
          )
        return new Response(JSON.stringify([]), { status: 200 })
      })
    )
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    const alerts = await screen.findByText("No expiring or expired batches")
    expect(alerts.closest("[data-kind]")).toHaveAttribute(
      "data-kind",
      "nothing-yet"
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    const balances = await screen.findByText("No batches")
    expect(balances.closest("[data-kind]")).toHaveAttribute(
      "data-kind",
      "nothing-yet"
    )
  })
})
