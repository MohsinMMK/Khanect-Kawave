import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DiningTable, ShopSettings } from "@/lib/types"

import { TablesSection } from "./settings-tables"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => ({
    id: "u-owner",
    role: "owner",
    current_business: null,
  }),
}))

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function table(overrides: Partial<DiningTable>): DiningTable {
  return {
    id: "t1",
    label: "T1",
    area: "Terrace",
    seats: 4,
    sort_order: 0,
    updated_at: "2026-12-02T08:00:00Z",
    ...overrides,
  }
}

function renderSection(canManage = true, settings?: ShopSettings) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <TablesSection canManage={canManage} settings={settings} />
      </QueryClientProvider>
    ),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("TablesSection", () => {
  it("groups tables by area and adds a trimmed table, refusing bad seats", async () => {
    let tables: DiningTable[] = [
      table({ id: "t2", label: "T2", area: null, seats: 1, sort_order: 1 }),
      table({}),
    ]
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/dining-tables") && init?.method === "POST") {
        const added = table({ id: "t3", label: "T3", seats: 2, sort_order: 2 })
        tables = [...tables, added]
        return json(added, 201)
      }
      if (input.endsWith("/api/dining-tables")) return json(tables)
      return json({ error: { message: "unexpected" } }, 404)
    })
    vi.stubGlobal("fetch", fetch)
    renderSection()
    const user = userEvent.setup()

    const terrace = await screen.findByRole("list", { name: "Terrace" })
    expect(within(terrace).getByText("T1")).toBeInTheDocument()
    expect(within(terrace).getByText("4 seats")).toBeInTheDocument()
    const other = screen.getByRole("list", { name: "Other tables" })
    expect(within(other).getByText("1 seat")).toBeInTheDocument()

    await user.click(screen.getAllByRole("button", { name: /Add/ })[0]!)
    const name = await screen.findByLabelText("Name")
    await user.type(name, "  T3 ")
    await user.type(screen.getByLabelText("Area"), " Terrace ")
    await user.type(screen.getByLabelText("Seats"), "0")
    expect(screen.getByText("Use 1 to 99 seats.")).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Seats"))
    await user.type(screen.getByLabelText("Seats"), "2")
    await user.click(screen.getByRole("button", { name: "Add" }))

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/dining-tables$/),
        expect.objectContaining({ method: "POST" })
      )
    )
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST")
    expect(JSON.parse(post?.[1]?.body as string)).toEqual({
      label: "T3",
      area: "Terrace",
      seats: 2,
    })
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Terrace" })).getByText("T3")
      ).toBeInTheDocument()
    )
  })

  it("shows the plan without actions to staff who cannot manage it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([table({})]))
    )
    renderSection(false)
    expect(await screen.findByText("T1")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Actions for T1" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Add/ })
    ).not.toBeInTheDocument()
  })

  it("saves the service charge, refusing a rate above 50%", async () => {
    const fetch = vi.fn(async (input: string, _init?: RequestInit) => {
      if (input.endsWith("/api/settings/service-charge")) {
        return json({
          service_charge_percent: "12.50",
          service_charge_dine_in_only: false,
        })
      }
      if (input.endsWith("/api/dining-tables")) return json([])
      return json({ error: { message: "unexpected" } }, 404)
    })
    vi.stubGlobal("fetch", fetch)
    renderSection(true, {
      service_charge_percent: null,
      service_charge_dine_in_only: true,
    } as ShopSettings)
    const user = userEvent.setup()

    const percent = await screen.findByRole("textbox", {
      name: "Service charge",
    })
    expect(percent).toHaveAttribute("placeholder", "Off")
    await user.type(percent, "60")
    expect(
      screen.getByText("Use more than 0 and at most 50%.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save service charge" })
    ).toBeDisabled()
    await user.clear(percent)
    await user.type(percent, "12.5")
    await user.click(screen.getByRole("switch", { name: "Dine-in only" }))
    await user.click(
      screen.getByRole("button", { name: "Save service charge" })
    )

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/settings\/service-charge$/),
        expect.objectContaining({ method: "PUT" })
      )
    )
    const put = fetch.mock.calls.find(([, init]) => init?.method === "PUT")
    expect(JSON.parse(put?.[1]?.body as string)).toEqual({
      percent: "12.5",
      dine_in_only: false,
    })
    await waitFor(() => expect(percent).toHaveValue("12.5"))
  })
})
