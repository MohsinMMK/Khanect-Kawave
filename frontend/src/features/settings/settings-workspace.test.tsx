import { NewSaleContext } from "@/features/sell/use-new-sale"
import { CommandPalette } from "@/components/command-palette/command-palette"
import { requestPaletteOpen } from "@/components/command-palette/palette-bus"
import { SidebarProvider } from "@/components/ui/sidebar"
import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { APPEARANCE_STORAGE_KEY } from "@/lib/appearance"
import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import type { BusinessMember, BusinessTeam } from "@/lib/business-access"
import type {
  InventoryLocation,
  LocalReadiness,
  Role,
  ShopSettings,
  UserRecord,
} from "@/lib/types"

import { SettingsWorkspace } from "./settings-workspace"
import { readinessTarget } from "./settings-model"
import type { SettingsSection } from "./settings-model"

const authState = { role: "owner" as Role, managed: false, runtime: false }

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: authState.runtime
      ? sessionRuntime.getSnapshot().user
      : {
          id: "u-owner",
          username: "owner",
          role: authState.role,
          ...(authState.managed
            ? {
                identity: {
                  kind: "managed",
                  email: "admin@example.test",
                  email_verified: true,
                  display_name: "Admin",
                },
                current_business: {
                  business_id: "business-test",
                  display_name: "Business test",
                },
                capabilities: ["member_manage"],
              }
            : {}),
        },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
    refreshSession: vi.fn(async () => null),
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  document.documentElement.classList.remove("light", "dark")
  document.documentElement.dir = "ltr"
  sessionRuntime.adopt(null, true)
})

beforeEach(() => {
  authState.role = "owner"
  authState.managed = false
  authState.runtime = false
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const baseSettings: ShopSettings = {
  shop_name: "Khanect POS",
  base_currency: "QAR",
  money_scale: 2,
  rounding_mode: "half_up",
  tax_treatment: "not_configured",
  tax_configured: false,
  tax_applied: false,
  tax_status: "not_configured",
  compliance_certified: false,
  not_legal_guidance: true,
  device_cost_method: "specific_identification",
  accessory_cost_method: "moving_weighted_average",
  accessory_cost_policy_status: "provisional",
  allow_retrospective_recosting: false,
  allow_backdated_posting: false,
  business_profile: "electronics",
  capabilities: {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
  },
  warranty_terms_text:
    "Coverage follows the terms recorded at the time of sale.",
  warranty_duration_days: 30,
  updated_at: "2026-09-13T00:00:00Z",
}

const baseUsers: UserRecord[] = [
  { id: "u-owner", username: "owner", role: "owner", is_active: true },
  { id: "u-sara", username: "sara", role: "cashier", is_active: true },
  {
    id: "u-ahmed",
    username: "ahmed",
    role: "accountant",
    is_active: true,
  },
  { id: "u-bilal", username: "bilal", role: "cashier", is_active: false },
]

const baseLocations: InventoryLocation[] = [
  {
    id: "loc_current_shop",
    code: "MAIN",
    name: "Current shop",
    is_active: true,
    is_current: true,
    can_be_current: true,
    created_at: "2026-09-19T00:00:00Z",
    updated_at: "2026-09-19T00:00:00Z",
  },
]

const baseReadiness: LocalReadiness = {
  business_profile: "electronics",
  overall_status: "setup_required",
  observed_required_steps: 5,
  required_steps: 9,
  manual_review_steps: 1,
  total_steps: 11,
  steps: [
    {
      id: "catalog",
      label: "Add your first item",
      status: "observed",
      description: "1 device item in the catalog.",
      action_label: "Open catalog",
      action_href: "/catalog",
    },
    {
      id: "till",
      label: "Close a till with no difference",
      status: "missing",
      description: "Count the cash when you close a till.",
      action_label: "Open Cash & payments",
      action_href: "/money?task=cash-shift",
    },
  ],
  deferred_scope: ["multi-location transfers, stocktakes, and expiry"],
}

function renderSettings(withPalette = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <Outlet />
          {withPalette ? (
            <NewSaleContext.Provider
              value={{ openSale: () => undefined, warmSale: () => undefined }}
            >
              <CommandPalette
                role="owner"
                capabilities={baseSettings.capabilities}
              />
            </NewSaleContext.Provider>
          ) : null}
        </QueryClientProvider>
      </ThemeProvider>
    ),
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    component: SettingsWorkspace,
  })
  const checkRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/check",
    component: () => <p>Developer checks page</p>,
  })
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <p>Home after settings</p>,
  })
  const invoiceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/new",
    component: () => <p>New invoice destination</p>,
  })
  const history = createMemoryHistory({ initialEntries: ["/settings"] })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      settingsRoute,
      checkRoute,
      homeRoute,
      invoiceRoute,
    ]),
    history,
  })
  return {
    queryClient,
    history,
    router,
    ...render(
      <SidebarProvider>
        <RouterProvider router={router} />
      </SidebarProvider>
    ),
  }
}

describe("Settings dialog", () => {
  it("keeps its section navigation inside a modal and returns home on Escape", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    const { history } = renderSettings()
    const dialog = await screen.findByRole("dialog", { name: "Settings" })
    expect(
      await within(dialog).findByRole("navigation", {
        name: "Settings sections",
      })
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Appearance" }))
    expect(
      within(dialog).getByRole("heading", { name: "Appearance" })
    ).toBeVisible()

    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(history.location.pathname).toBe("/")
      expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull()
    })
  })
})

function mockSettingsApi(
  extra?: (url: string, init?: RequestInit) => Response | null
) {
  let settings = { ...baseSettings }
  let users = baseUsers.map((row) => ({ ...row }))
  let locations = baseLocations.map((row) => ({ ...row }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = input
      const override = extra?.(url, init)
      if (override) return override
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        const patch =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as Partial<ShopSettings>)
            : {}
        settings = { ...settings, ...patch }
        return json(settings)
      }
      if (url.endsWith("/api/settings")) return json(settings)
      if (url.endsWith("/api/readiness")) return json(baseReadiness)
      if (url.endsWith("/api/inventory/locations") && init?.method === "POST") {
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as { name: string; code: string })
            : { name: "", code: "" }
        const created: InventoryLocation = {
          id: "loc-doha-2",
          name: body.name,
          code: body.code,
          is_active: true,
          is_current: false,
          can_be_current: true,
          created_at: "2026-09-19T00:00:00Z",
          updated_at: "2026-09-19T00:00:00Z",
        }
        locations = [...locations, created]
        return json(created, 201)
      }
      if (
        url.includes("/api/inventory/locations/") &&
        init?.method === "PATCH"
      ) {
        const id = url.split("/").at(-1)
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as {
                is_active?: boolean
                is_current?: boolean
              })
            : {}
        locations = locations.map((row) => ({
          ...row,
          is_current: body.is_current ? row.id === id : row.is_current,
          is_active:
            row.id === id && body.is_active !== undefined
              ? body.is_active
              : row.is_active,
        }))
        return json(locations.find((row) => row.id === id))
      }
      if (url.endsWith("/api/inventory/locations")) return json(locations)
      if (url.endsWith("/api/users") && init?.method === "POST") {
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as {
                username: string
                role: Role
              })
            : { username: "", role: "cashier" as const }
        const created: UserRecord = {
          id: `u-new-${users.length}`,
          username: body.username,
          role: body.role,
          is_active: true,
        }
        users = [...users, created]
        return json(created, 201)
      }
      if (url.includes("/api/users/") && init?.method === "PATCH") {
        const id = url.split("/").at(-1)
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as { is_active?: boolean })
            : {}
        users = users.map((row) =>
          row.id === id && body.is_active !== undefined
            ? { ...row, is_active: body.is_active }
            : row
        )
        return json(users.find((row) => row.id === id))
      }
      if (url.endsWith("/api/users")) return json(users)
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
}

describe("SettingsWorkspace", () => {
  it("saves a compatible general-retail profile from its inline card", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Features" }))
    expect(screen.getByRole("heading", { name: "Features" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Edit capabilities" })
    ).toBeNull()
    await user.click(screen.getByRole("radio", { name: /general retail/i }))
    expect(screen.getByText("Unsaved changes.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save features" }))

    await waitFor(() =>
      expect(patches).toContainEqual({
        business_profile: "general_retail",
        capabilities: {
          device_identity: false,
          trade_ins: false,
          warranties: false,
          immediate_services: true,
          delivery: false,
        },
      })
    )
    expect(await screen.findByText("No unsaved changes.")).toBeInTheDocument()
  })

  it("keeps dependent device capabilities disabled without identity tracking", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Features" }))
    await user.click(screen.getByRole("radio", { name: /general retail/i }))
    expect(
      screen.getByRole("checkbox", { name: /trade-ins/i })
    ).not.toBeChecked()
    expect(
      screen.getByRole("checkbox", { name: /warranties/i })
    ).not.toBeChecked()
  })

  it("applies, persists, previews, resets, and fully undoes appearance choices", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Appearance" }))
    expect(
      screen.getByRole("heading", { name: "Appearance" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/These choices stay on this device\./)
    ).toBeVisible()

    await user.click(screen.getByRole("radio", { name: /Dark/i }))
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ theme: "dark", direction: "ltr" })

    await user.type(screen.getByLabelText("Find an item"), "pixel")
    expect(screen.getByText("No sample items match.")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Add sample" }))
    expect(screen.getByText("Pixel 9")).toBeVisible()

    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(screen.getByRole("radio", { name: /System/i })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ theme: "system", direction: "ltr" })

    await user.click(screen.getByRole("radio", { name: /Dark/i }))
    await user.click(screen.getByRole("button", { name: "Reset defaults" }))
    expect(screen.getByRole("radio", { name: /System/i })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(screen.getByRole("radio", { name: /Dark/i })).toHaveAttribute(
      "aria-checked",
      "true"
    )
  })

  it("supports arrow-key navigation between theme choices", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()
    await user.click(await screen.findByRole("button", { name: "Appearance" }))
    await user.click(screen.getByRole("radio", { name: /^Light/i }))
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("radio", { name: /Dark/i })).toBeChecked()
    expect(document.documentElement).toHaveClass("dark")
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("radio", { name: /System/i })).toBeChecked()
  })

  it("fails closed and offers recovery for a malformed settings response", async () => {
    mockSettingsApi((url) => (url.endsWith("/api/settings") ? json([]) : null))
    renderSettings()

    expect(
      await screen.findByText("Settings data is unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Some shop settings did not load/i)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
  })

  it("renders only the active section and loads staff only for owner Team", async () => {
    const urls: string[] = []
    mockSettingsApi((url) => {
      urls.push(url)
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    expect(await screen.findByRole("heading", { name: "Shop" })).toBeVisible()
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)

    await user.click(screen.getByRole("button", { name: "Team" }))
    expect(await screen.findByText("sara")).toBeInTheDocument()
    expect(urls.filter((url) => url.endsWith("/api/users"))).toHaveLength(1)
    expect(
      screen.queryByText(
        "Used across the staff workspace and posted documents."
      )
    ).not.toBeInTheDocument()

    await user.type(
      screen.getByRole("searchbox", { name: "Search staff" }),
      "sa"
    )
    expect(screen.getByText("1 of 4 staff shown")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Reset filters" }))
    expect(screen.getByText("4 of 4 staff shown")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "About & checks" }))
    expect(
      await screen.findByRole("heading", { name: "About & checks" })
    ).toBeVisible()
    expect(screen.getByText("Tax")).toBeInTheDocument()
    expect(screen.queryByText("4 of 4 staff shown")).not.toBeInTheDocument()
  })

  it("uses canonical managed team APIs and never requests legacy users", async () => {
    authState.managed = true
    const urls: string[] = []
    mockSettingsApi((url) => {
      urls.push(url)
      if (url.endsWith("/api/business/team"))
        return json({ members: [], invitations: [] })
      return null
    })
    const user = userEvent.setup()
    renderSettings()
    await screen.findByText("Owner access needed")
    await user.click(screen.getByRole("button", { name: "Team" }))
    await screen.findByText("No staff were returned.")
    expect(
      screen.getByRole("button", { name: "Invite staff member" })
    ).toBeEnabled()
    expect(urls.some((url) => url.endsWith("/api/business/team"))).toBe(true)
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)
    expect(
      screen.queryByRole("button", { name: "Add staff member" })
    ).not.toBeInTheDocument()
  })

  it("creates an empty location through review without exposing stock controls", async () => {
    const posts: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/inventory/locations") && init?.method === "POST") {
        posts.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Locations" }))
    expect(screen.getByText("Stock by location")).toBeVisible()
    expect(screen.queryByRole("button", { name: /transfer/i })).toBeNull()
    const addLocationButtons = screen.getAllByRole("button", {
      name: "Add location",
    })
    await user.click(addLocationButtons[addLocationButtons.length - 1])
    await user.type(screen.getByLabelText("Location name"), "Doha counter")
    await user.type(screen.getByLabelText("Location code"), "doha-2")
    await user.click(screen.getByRole("button", { name: "Review location" }))
    expect(await screen.findByText("Empty stock location")).toBeVisible()
    const reviewActions = screen.getAllByRole("button", {
      name: "Add location",
    })
    await user.click(reviewActions[reviewActions.length - 1])

    await waitFor(() =>
      expect(posts).toContainEqual({ name: "Doha counter", code: "DOHA-2" })
    )
  })

  it("hides location management from cashiers", async () => {
    authState.role = "cashier"
    mockSettingsApi()
    renderSettings()

    const rail = await screen.findByRole("navigation", {
      name: "Settings sections",
    })
    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeVisible()
    expect(within(rail).queryByRole("button", { name: "Locations" })).toBeNull()
    expect(screen.queryByText(/Cashiers can view locations/i)).toBeNull()
    expect(screen.queryByRole("button", { name: "Add location" })).toBeNull()
  })

  it("invalidates cached stock context when the current location changes", async () => {
    let locations: InventoryLocation[] = [
      ...baseLocations,
      {
        id: "loc-doha-2",
        code: "DOHA-2",
        name: "Doha counter",
        is_active: true,
        is_current: false,
        can_be_current: true,
        created_at: "2026-09-19T00:00:00Z",
        updated_at: "2026-09-19T00:00:00Z",
      },
    ]
    mockSettingsApi((url, init) => {
      if (
        url.includes("/api/inventory/locations/") &&
        init?.method === "PATCH"
      ) {
        const id = url.split("/").at(-1)
        locations = locations.map((row) => ({
          ...row,
          is_current: row.id === id,
        }))
        return json(locations.find((row) => row.id === id))
      }
      if (url.endsWith("/api/inventory/locations")) return json(locations)
      return null
    })
    const user = userEvent.setup()
    const { queryClient } = renderSettings()
    queryClient.setQueryData(keys.reports.stock, {
      location_context: {
        id: "loc_current_shop",
        code: "MAIN",
        name: "Current shop",
        allocation_status: "persisted_location_routing",
      },
      locations: [],
      devices: [],
      accessories: [],
      device_total: "0.00",
      accessory_total: "0.00",
      total: "0.00",
    })

    await user.click(await screen.findByRole("button", { name: "Locations" }))
    await user.click(
      await screen.findByRole("button", { name: "Make main location" })
    )

    await waitFor(() =>
      expect(queryClient.getQueryState(keys.reports.stock)?.isInvalidated).toBe(
        true
      )
    )
  })

  it("validates and saves the shop name inline without a sheet", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    const name = await screen.findByLabelText("Shop name")
    expect(screen.queryByRole("button", { name: "Edit shop name" })).toBeNull()
    await user.clear(name)
    expect(screen.getByText("Shop name is required.")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save shop name" })
    ).toBeDisabled()

    await user.type(name, "Khanect Doha")
    await user.click(screen.getByRole("button", { name: "Save shop name" }))

    await waitFor(() =>
      expect(patches).toContainEqual({ shop_name: "Khanect Doha" })
    )
    expect(
      await screen.findByText(/Shop name saved. Staff will now see/)
    ).toBeInTheDocument()
    expect(screen.getByText("No unsaved changes.")).toBeInTheDocument()
  })

  it("leaves the shop card clean after the server trims the saved name", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    const name = await screen.findByLabelText("Shop name")
    await user.clear(name)
    await user.type(name, " Doha ")
    await user.click(screen.getByRole("button", { name: "Save shop name" }))

    expect(
      await screen.findByText(/Shop name saved. Staff will now see/)
    ).toBeInTheDocument()
    // The draft adopts the canonical trimmed value, so the card is clean
    // without waiting for the refetch.
    expect(screen.getByLabelText("Shop name")).toHaveValue("Doha")
    expect(screen.getByText("No unsaved changes.")).toBeInTheDocument()
  })

  it("leaves the warranty card clean after the server normalizes the duration", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Warranty" }))
    const days = screen.getByLabelText("Default duration in days")
    await user.clear(days)
    await user.type(days, "060")
    await user.click(screen.getByRole("button", { name: "Save terms" }))

    expect(
      await screen.findByText(/Warranty terms saved. New sales will use/)
    ).toBeInTheDocument()
    // The draft adopts the canonical numeric value ("60", not "060").
    expect(screen.getByLabelText("Default duration in days")).toHaveValue("60")
    expect(screen.getByText("No unsaved changes.")).toBeInTheDocument()
  })

  it("rejects a shop name longer than 120 bytes before sending", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    const name = await screen.findByLabelText("Shop name")
    const save = screen.getByRole("button", { name: "Save shop name" })
    // 41 Arabic presentation letters encode as 123 UTF-8 bytes.
    await user.clear(name)
    await user.type(name, "ﻡ".repeat(41))
    expect(
      screen.getByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    expect(save).toBeDisabled()

    // Exactly 120 bytes stays valid.
    await user.clear(name)
    await user.type(name, "ﻡ".repeat(40))
    expect(
      screen.queryByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeNull()
    expect(save).toBeEnabled()
  })

  it("blocks invalid warranty days and saves only changed fields inline", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Warranty" }))
    expect(screen.queryByRole("button", { name: "Edit policy" })).toBeNull()
    const days = screen.getByLabelText("Default duration in days")
    await user.clear(days)
    await user.type(days, "-1")
    expect(
      screen.getByText("Warranty duration must be a whole number of days.")
    ).toBeInTheDocument()

    await user.clear(days)
    await user.type(days, "60")
    await user.click(screen.getByRole("button", { name: "Save terms" }))

    await waitFor(() =>
      expect(patches).toContainEqual({ warranty_duration_days: 60 })
    )
    expect(
      await screen.findByText(/Warranty terms saved. New sales will use/)
    ).toBeInTheDocument()
  })

  it("links the warranty defaults to the policies workspace", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Warranty" }))
    const link = await screen.findByRole("link", {
      name: "Manage warranty terms",
    })
    expect(link).toHaveAttribute("href", "/warranties?tab=policies")
    expect(
      screen.getByText(/Default warranty terms for new sales/)
    ).toBeInTheDocument()
  })

  it("creates staff through review without echoing the password", async () => {
    const posts: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/users") && init?.method === "POST") {
        posts.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Team" }))
    await screen.findByText("sara")
    await user.click(screen.getByRole("button", { name: "Add staff member" }))
    await user.type(screen.getByLabelText("Username"), "mohamed")
    const password = screen.getByLabelText("Password")
    fireEvent.change(password, { target: { value: "safe-password\u0001" } })
    expect(
      screen.getByText("Password cannot contain control characters.")
    ).toBeInTheDocument()
    await user.clear(password)
    await user.type(password, "safe-password-2026")
    await user.click(screen.getByLabelText("Role", { selector: "#new-role" }))
    await user.click(await screen.findByRole("option", { name: "Accountant" }))
    await user.click(
      screen.getByRole("button", { name: "Review staff member" })
    )

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Confirm the staff account" })
      ).toHaveFocus()
    )
    expect(
      screen.getByText(
        "Can manage invoice and quote settings, locations and warranty terms."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Cannot change shop details, warranty defaults or manage the team."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Can use Appearance and printer settings.")
    ).toBeNull()
    expect(screen.queryByDisplayValue("safe-password-2026")).toBeNull()
    expect(screen.queryByText("safe-password-2026")).toBeNull()
    expect(screen.getByText(/Hidden · meets the 12–200/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Username")).toHaveValue("mohamed")
    expect(screen.getByLabelText("Password")).toHaveValue("safe-password-2026")
    await user.click(
      screen.getByRole("button", { name: "Review staff member" })
    )
    await user.click(
      within(
        screen.getByRole("dialog", { name: "Review staff member" })
      ).getByRole("button", {
        name: "Add staff member",
      })
    )

    await waitFor(() =>
      expect(posts).toContainEqual({
        username: "mohamed",
        password: "safe-password-2026",
        role: "accountant",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Staff member added" })
    ).toBeInTheDocument()
    expect(screen.queryByText("safe-password-2026")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Staff member added" })
      ).toBeNull()
    )
    await user.click(screen.getByRole("button", { name: "Add staff member" }))
    expect(
      await screen.findByRole("heading", { name: "Add staff member" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Username")).toHaveValue("")
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(
      screen.getByLabelText("Role", { selector: "#new-role" })
    ).toHaveTextContent("Cashier")
    expect(
      screen.getByRole("button", { name: "Review staff member" })
    ).toBeDisabled()
    expect(screen.queryByText(/mohamed can sign in/)).toBeNull()

    await user.type(screen.getByLabelText("Username"), "second_cashier")
    await user.type(
      screen.getByLabelText("Password"),
      "fictional-password-2026"
    )
    await user.click(
      screen.getByRole("button", { name: "Review staff member" })
    )
    expect(
      screen.getByText("Can use Appearance and printer settings.")
    ).toBeInTheDocument()
    expect(screen.getByText("Cannot change shop settings.")).toBeInTheDocument()
    expect(
      screen.queryByText(
        "Can manage invoice and quote settings, locations and warranty terms."
      )
    ).toBeNull()
    await user.click(
      within(
        screen.getByRole("dialog", { name: "Review staff member" })
      ).getByRole("button", {
        name: "Add staff member",
      })
    )
    await waitFor(() =>
      expect(posts).toEqual([
        {
          username: "mohamed",
          password: "safe-password-2026",
          role: "accountant",
        },
        {
          username: "second_cashier",
          password: "fictional-password-2026",
          role: "cashier",
        },
      ])
    )
    expect(
      await screen.findByRole("heading", { name: "Staff member added" })
    ).toBeInTheDocument()
  })

  it("protects the owner and supports staff access, reset and disable actions", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.includes("/api/users/") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Team" }))
    expect(await screen.findByText("Protected")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Actions for sara" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "View access" })
    )
    expect(screen.getByText("Access · sara")).toBeInTheDocument()
    expect(
      screen.getByText("Can use Appearance and printer settings.")
    ).toBeInTheDocument()
    expect(screen.getByText("Cannot change shop settings.")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Close access details" })
    )

    await user.click(screen.getByRole("button", { name: "Actions for sara" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Reset password" })
    )
    await user.type(screen.getByLabelText("New password"), "new-password-2026")
    await user.click(screen.getByRole("button", { name: "Review reset" }))
    expect(screen.queryByText("new-password-2026")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Reset password" }))
    await waitFor(() =>
      expect(patches).toContainEqual({ password: "new-password-2026" })
    )
    await user.click(screen.getByRole("button", { name: "Done" }))

    await user.click(screen.getByRole("button", { name: "Actions for sara" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Disable account" })
    )
    expect(
      screen.getByText(/stops sign-in and logs them out now/i)
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Disable account" }))
    await waitFor(() => expect(patches).toContainEqual({ is_active: false }))
  })

  it("hides Team from cashiers and never requests staff", async () => {
    authState.role = "cashier"
    const urls: string[] = []
    mockSettingsApi((url) => {
      urls.push(url)
      return null
    })
    window.history.replaceState(null, "", "/settings?section=team")
    try {
      renderSettings()
      expect(
        await screen.findByRole("heading", { name: "Appearance" })
      ).toBeVisible()
      const rail = screen.getByRole("navigation", {
        name: "Settings sections",
      })
      expect(within(rail).queryByRole("button", { name: "Team" })).toBeNull()
      expect(within(rail).queryByRole("button", { name: "Shop" })).toBeNull()
      expect(
        within(rail).queryByRole("button", { name: "Warranty" })
      ).toBeNull()
      expect(
        within(rail).queryByRole("button", { name: "Features" })
      ).toBeNull()
      expect(
        within(rail).queryByRole("button", { name: "Setup checklist" })
      ).toBeNull()
      expect(
        within(rail).getByRole("button", { name: "Printer and scanner" })
      ).toBeInTheDocument()
      expect(
        within(rail).getByRole("button", { name: "About & checks" })
      ).toBeInTheDocument()
      expect(screen.getByLabelText("Section")).toHaveValue("appearance")
      expect(
        screen.queryByText(/only the owner can list or manage staff accounts/i)
      ).toBeNull()
      expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)
    } finally {
      window.history.replaceState(null, "", "/")
    }
  })

  it("shows an owner-only source-backed readiness walkthrough", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(
      await screen.findByRole("button", { name: "Setup checklist" })
    )
    expect(
      await screen.findByRole("heading", { name: "Setup checklist" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "5 of 9 required steps are done. The list also has 1 optional step and 1 check only you can do."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("Add your first item")).toBeInTheDocument()
    expect(
      screen.getByText("Close a till with no difference")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /Open Cash & payments/ })
    ).toHaveAttribute("href", "/money?task=cash-shift")
    // The developer-facing out-of-scope list is not shown to owners.
    expect(
      screen.queryByText("multi-location transfers, stocktakes, and expiry")
    ).not.toBeInTheDocument()
  })
})

describe("Settings simplified rail and guards", () => {
  it("groups the rail under You and Shop with matching phone optgroups", async () => {
    mockSettingsApi()
    renderSettings()

    const rail = await screen.findByRole("navigation", {
      name: "Settings sections",
    })
    expect(
      within(rail).getByRole("heading", { name: "You" })
    ).toBeInTheDocument()
    expect(
      within(rail).getByRole("heading", { name: "Shop" })
    ).toBeInTheDocument()
    await waitFor(() => {
      const buttons = within(rail).getAllByRole("button")
      expect(buttons.map((button) => button.textContent)).toEqual([
        "Appearance",
        "Printer and scanner",
        "Setup checklist",
        "Shop",
        "Locations",
        "Invoices & quotes",
        "Warranty",
        "Team",
        "Features",
        "About & checks",
      ])
    })

    const selector = screen.getByLabelText("Section")
    expect(selector.tagName).toBe("SELECT")
    expect(
      within(selector).getByRole("group", { name: "You" })
    ).toBeInTheDocument()
    expect(
      within(selector).getByRole("group", { name: "Shop" })
    ).toBeInTheDocument()
  })

  it("shows accountants the books sections they can change", async () => {
    authState.role = "accountant"
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    const rail = await screen.findByRole("navigation", {
      name: "Settings sections",
    })
    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeVisible()
    await waitFor(() => {
      expect(
        within(rail)
          .getAllByRole("button")
          .map((button) => button.textContent)
      ).toEqual([
        "Appearance",
        "Printer and scanner",
        "Locations",
        "Invoices & quotes",
        "Warranty",
        "About & checks",
      ])
    })
    await user.click(within(rail).getByRole("button", { name: "Warranty" }))
    expect(
      await screen.findByRole("heading", { name: "Warranty terms" })
    ).toBeVisible()
    expect(screen.getByLabelText("Default duration in days")).toBeDisabled()
    expect(screen.getByLabelText("Default terms")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Save terms" })).toBeNull()
    expect(
      screen.getByRole("link", { name: "Manage warranty terms" })
    ).toHaveAttribute("href", "/warranties?tab=policies")
    expect(
      screen.getByText(
        "Only the owner can change these shop defaults. You can manage warranty terms."
      )
    ).toBeInTheDocument()
    await user.click(within(rail).getByRole("button", { name: "Locations" }))
    expect(screen.queryByText(/Cashiers can view locations/i)).toBeNull()
    expect(
      screen.getAllByRole("button", { name: "Add location" }).length
    ).toBeGreaterThan(0)
    await user.click(
      within(rail).getByRole("button", { name: "Invoices & quotes" })
    )
    expect(
      await screen.findByRole("heading", { name: "Invoices & quotes" })
    ).toBeVisible()
    expect(
      screen.queryByText(
        /Only the owner or an accountant can change invoice and quote settings/i
      )
    ).toBeNull()
  })

  it("hides Warranty while the warranties capability is off", async () => {
    mockSettingsApi((url) =>
      url.endsWith("/api/settings")
        ? json({
            ...baseSettings,
            capabilities: { ...baseSettings.capabilities, warranties: false },
          })
        : null
    )
    renderSettings()

    const rail = await screen.findByRole("navigation", {
      name: "Settings sections",
    })
    // The rail renders before the settings answer; wait for the answer.
    await screen.findByLabelText("Shop name")
    await waitFor(() => {
      expect(
        within(rail).queryByRole("button", { name: "Warranty" })
      ).toBeNull()
    })
    const selector = screen.getByLabelText("Section")
    expect(
      within(selector).queryByRole("option", { name: "Warranty" })
    ).toBeNull()
  })

  it("falls back to the first visible section for a hidden warranty deep link", async () => {
    mockSettingsApi((url) =>
      url.endsWith("/api/settings")
        ? json({
            ...baseSettings,
            capabilities: { ...baseSettings.capabilities, warranties: false },
          })
        : null
    )
    window.history.replaceState(null, "", "/settings?section=warranty")
    try {
      renderSettings()
      // Hidden warranty content never renders; the first visible section
      // does, and the phone selector matches it.
      expect(
        await screen.findByRole("heading", { name: "Appearance" })
      ).toBeVisible()
      expect(
        screen.queryByRole("heading", { name: "Warranty terms" })
      ).toBeNull()
      const selector = screen.getByLabelText("Section")
      expect(selector).toHaveValue("appearance")
      expect(
        within(selector).queryByRole("option", { name: "Warranty" })
      ).toBeNull()
    } finally {
      window.history.replaceState(null, "", "/")
    }
  })

  it("falls back to the first visible section for a role-hidden deep link", async () => {
    authState.role = "cashier"
    mockSettingsApi()
    window.history.replaceState(null, "", "/settings?section=readiness")
    try {
      renderSettings()
      expect(
        await screen.findByRole("heading", { name: "Appearance" })
      ).toBeVisible()
      expect(screen.getByLabelText("Section")).toHaveValue("appearance")
    } finally {
      window.history.replaceState(null, "", "/")
    }
  })

  it("keeps Readiness last once catalog, period and stock steps are observed", async () => {
    const complete: LocalReadiness = {
      ...baseReadiness,
      steps: [
        {
          id: "catalog",
          label: "Add your first item",
          status: "observed",
          description: "1 device item in the catalog.",
          action_label: "Open catalog",
          action_href: "/catalog",
        },
        {
          id: "period",
          label: "Open an accounting period",
          status: "observed",
          description: "An open period covers today.",
          action_label: "Open accounting",
          action_href: "/accounting?task=new-period",
        },
        {
          id: "opening_stock",
          label: "Add your starting stock",
          status: "observed",
          description: "Done once any stock is recorded.",
          action_label: "Open accounting",
          action_href: "/accounting",
        },
      ],
    }
    mockSettingsApi((url) =>
      url.endsWith("/api/readiness") ? json(complete) : null
    )
    renderSettings()

    const rail = await screen.findByRole("navigation", {
      name: "Settings sections",
    })
    await waitFor(() => {
      const buttons = within(rail).getAllByRole("button")
      expect(buttons[buttons.length - 1]).toHaveTextContent("Setup checklist")
    })
  })

  it("guards route departure before unmounting unsaved Settings", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    if (typeof Element.prototype.scrollIntoView !== "function")
      Element.prototype.scrollIntoView = () => undefined
    mockSettingsApi()
    const user = userEvent.setup()
    const { router, history } = renderSettings(true)
    await user.type(await screen.findByLabelText("Shop name"), " (Doha)")
    act(() => requestPaletteOpen())
    await user.click(await screen.findByRole("option", { name: /New invoice/ }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(history.location.pathname).toBe("/settings")
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS (Doha)")
    await act(async () => {
      void router.navigate({ to: "/check" })
    })
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard changes" })
    )
    expect(await screen.findByText("Developer checks page")).toBeVisible()
  })

  it("asks before switching sections with a dirty card and keeps the edit on cancel", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    const name = await screen.findByLabelText("Shop name")
    await user.type(name, " (Doha)")
    await user.click(screen.getByRole("button", { name: "Features" }))

    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(
      within(dialog).getByRole("button", { name: "Keep editing" })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS (Doha)")
    expect(
      screen.getByRole("button", { name: "Save shop name" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Features" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard changes" })
    )
    expect(
      await screen.findByRole("heading", { name: "Features" })
    ).toBeVisible()
    expect(screen.getByLabelText("Section")).toHaveValue("capabilities")
  })

  it("asks before switching sections with a chosen-but-not-uploaded logo", async () => {
    const extended = {
      ...baseSettings,
      configuration_version: 7,
      document_template_default: "detailed",
      document_paper_default: "a4",
      quote_validity_days: 14,
      invoice_default_notes: "",
      quote_default_terms: "",
      payment_details_text: "",
      receipt_footer_text: "",
      return_policy_text: "",
      receipt_shows_reference_notes: false,
      invoice_number_prefix: "",
      quote_number_prefix: "",
      logo: null,
    }
    mockSettingsApi((url) =>
      url.endsWith("/api/settings") ? json(extended) : null
    )
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:logo")
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    const user = userEvent.setup()
    renderSettings()

    await user.click(
      await screen.findByRole("button", { name: "Invoices & quotes" })
    )
    const input = await screen.findByLabelText("Choose an image")
    await user.upload(
      input,
      new File([new Uint8Array([137, 80, 78, 71])], "logo.png", {
        type: "image/png",
      })
    )
    expect(await screen.findByAltText("New logo preview")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Features" }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(
      within(dialog).getByRole("button", { name: "Keep editing" })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Discard changes" })
    )
    expect(
      await screen.findByRole("heading", { name: "Features" })
    ).toBeVisible()
    vi.restoreAllMocks()
  })

  it("asks before closing Settings with a dirty card", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    const { history } = renderSettings()

    const name = await screen.findByLabelText("Shop name")
    await user.type(name, " (Doha)")
    await user.keyboard("{Escape}")

    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(history.location.pathname).toBe("/settings")
    await user.click(
      within(dialog).getByRole("button", { name: "Discard changes" })
    )
    await waitFor(() => {
      expect(history.location.pathname).toBe("/")
      expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull()
    })
  })

  it("renders Appearance when the settings request fails", async () => {
    mockSettingsApi((url) =>
      url.endsWith("/api/settings")
        ? json({ error: { message: "Service unavailable" } }, 500)
        : null
    )
    const user = userEvent.setup()
    renderSettings()

    expect(
      await screen.findByText("Settings data is unavailable")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Appearance" }))
    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Printer and scanner" })
    )
    expect(
      await screen.findByRole("heading", { name: "Printer and scanner" })
    ).toBeInTheDocument()
  })

  it("parses readiness hrefs into router targets without reloading", () => {
    expect(readinessTarget("/catalog")).toEqual({ to: "/catalog", search: {} })
    expect(readinessTarget("/money?task=cash-shift")).toEqual({
      to: "/money",
      search: { task: "cash-shift" },
    })
    expect(readinessTarget("/settings?section=team")).toEqual({
      to: "/settings",
      search: { section: "team" },
    })
  })
})

describe("Settings managed Team task ownership", () => {
  type TeamRequestBody = {
    role: string
    status: string
    expected_membership_version: number
    idempotency_key: string
    current_password: string
  }
  type TeamWrite = {
    path: string
    business: string | null
    body: TeamRequestBody
  }
  const memberA: BusinessMember = {
    identity_id: "member-a",
    email: "member@example.test",
    display_name: "Member A",
    role: "cashier",
    status: "active",
    membership_version: 7,
  }
  const memberB: BusinessMember = {
    ...memberA,
    identity_id: "member-b",
    display_name: "Member B",
    membership_version: 12,
  }
  function responseGate() {
    let resolve!: (response: Response) => void
    let reject!: (reason: unknown) => void
    const promise = new Promise<Response>((yes, no) => {
      resolve = yes
      reject = no
    })
    return { promise, resolve, reject }
  }
  function teamLedger() {
    const state = {
      reads: [] as { path: string; business: string | null }[],
      writes: [] as TeamWrite[],
      gates: [] as ReturnType<typeof responseGate>[],
      teams: {
        "business-test": { members: [memberA], invitations: [] },
        "team-business-a": { members: [memberA], invitations: [] },
        "team-business-b": { members: [memberB], invitations: [] },
      } as Record<string, BusinessTeam>,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, options?: RequestInit) => {
        const path = new URL(input, "http://localhost").pathname
        const business = new Headers(options?.headers).get(
          "X-Kawave-Expected-Business"
        )
        if (options?.method === "PATCH" || options?.method === "POST") {
          if (typeof options.body !== "string")
            throw new Error("Team requests must send a JSON string body.")
          state.writes.push({
            path,
            business,
            body: JSON.parse(options.body) as TeamRequestBody,
          })
          const gate = responseGate()
          state.gates.push(gate)
          return gate.promise
        }
        state.reads.push({ path, business })
        if (path === "/api/settings") return json(baseSettings)
        if (path === "/api/business/team")
          return json(state.teams[business ?? "business-test"])
        return json([])
      })
    )
    return state
  }
  function renderGuardedSettings(boundary = false) {
    let updateInitialSection: ((section: SettingsSection) => void) | undefined
    function SettingsRoute() {
      const [requestedSection, setRequestedSection] =
        useState<SettingsSection>("team")
      useEffect(() => {
        updateInitialSection = setRequestedSection
        return () => {
          updateInitialSection = undefined
        }
      }, [])
      return <SettingsWorkspace initialSection={requestedSection} />
    }
    let activeClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const rootRoute = createRootRoute({
      component: () =>
        boundary ? (
          <SessionWorkspaceBoundary>
            {(client) => {
              activeClient = client
              return (
                <ThemeProvider>
                  <Outlet />
                </ThemeProvider>
              )
            }}
          </SessionWorkspaceBoundary>
        ) : (
          <ThemeProvider>
            <QueryClientProvider client={activeClient}>
              <Outlet />
            </QueryClientProvider>
          </ThemeProvider>
        ),
    })
    const settingsRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/settings",
      component: SettingsRoute,
    })
    const homeRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <p>Home after settings</p>,
    })
    const history = createMemoryHistory({ initialEntries: ["/settings"] })
    const router = createRouter({
      routeTree: rootRoute.addChildren([settingsRoute, homeRoute]),
      history,
    })
    return {
      history,
      router,
      generationClient: () => activeClient,
      requestInitialSection: (section: SettingsSection) => {
        if (!updateInitialSection)
          throw new Error("The Settings host has not mounted.")
        updateInitialSection(section)
      },
      ...render(
        <SidebarProvider>
          <RouterProvider router={router} />
        </SidebarProvider>
      ),
    }
  }
  async function editManagedMember(
    user: ReturnType<typeof userEvent.setup>,
    password = "initial-step-up"
  ) {
    await user.click(
      await screen.findByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    await user.selectOptions(screen.getByLabelText("Role"), "accountant")
    await user.selectOptions(
      screen.getByLabelText("Access status"),
      "suspended"
    )
    await user.type(screen.getByLabelText("Your current password"), password)
  }
  async function attemptSettingsDismissal(
    user: ReturnType<typeof userEvent.setup>
  ) {
    const task = screen.getByRole("dialog", { name: "Settings" })
    const titleClose = within(task).getByRole("button", { name: "Close" })
    expect(titleClose).toBeDisabled()
    expect(titleClose).toHaveAttribute(
      "aria-describedby",
      "settings-team-lock-reason"
    )
    const reason = screen.getByText(/Finish this team change, or try it again/)
    expect(reason).toBeVisible()
    expect(reason.closest('[aria-live="polite"]')).not.toBeNull()
    await user.click(titleClose)
    await user.keyboard("{Escape}")
    expect(reason).toBeVisible()
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="dialog-overlay"]'
    )
    if (!overlay) throw new Error("Settings dialog overlay is unavailable.")
    await user.click(overlay)
    expect(screen.getByRole("dialog", { name: "Settings" })).toBe(task)
    expect(task).toBeVisible()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  }
  async function attemptSectionChange(
    user: ReturnType<typeof userEvent.setup>,
    mode: "desktop" | "phone"
  ) {
    if (mode === "desktop") {
      const rail = screen.getByRole("navigation", { name: "Settings sections" })
      expect(
        within(rail).getByRole("button", { name: "Appearance" })
      ).toBeDisabled()
      fireEvent.click(within(rail).getByRole("button", { name: "Appearance" }))
    } else {
      const selector = screen.getByLabelText("Section")
      expect(selector).toBeDisabled()
      await user.click(selector)
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
      expect(selector).toHaveTextContent("Team")
    }
  }

  it("guards initialSection prop changes with retained dirty proposal and explicit Keep or Discard", async () => {
    authState.managed = true
    const state = teamLedger()
    const user = userEvent.setup()
    const { history, requestInitialSection } = renderGuardedSettings()
    await editManagedMember(user)
    const proposal = screen.getByRole("form", {
      name: "Change access for member@example.test",
    })
    await act(async () => requestInitialSection("system"))
    const discard = await screen.findByRole("alertdialog", {
      name: "Discard team changes?",
    })
    expect(history.location.pathname).toBe("/settings")
    expect(screen.getByLabelText("Role")).toHaveValue("accountant")
    expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
    expect(screen.getByLabelText("Your current password")).toHaveValue(
      "initial-step-up"
    )
    expect(state.writes).toEqual([])
    await user.click(
      within(discard).getByRole("button", { name: "Keep editing" })
    )
    expect(
      screen.getByRole("form", {
        name: "Change access for member@example.test",
      })
    ).toBe(proposal)
    await act(async () => requestInitialSection("team"))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Section")).toHaveTextContent("Team")
    expect(
      screen.getByRole("form", {
        name: "Change access for member@example.test",
      })
    ).toBe(proposal)
    await act(async () => requestInitialSection("system"))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard team changes?",
        })
      ).getByRole("button", { name: "Discard changes" })
    )
    expect(
      await screen.findByRole("heading", { name: "About & checks" })
    ).toBeVisible()
    expect(screen.getByLabelText("Section")).toHaveTextContent("About & checks")
    expect(
      screen.queryByRole("form", {
        name: "Change access for member@example.test",
      })
    ).not.toBeInTheDocument()
    expect(state.writes).toEqual([])
    await act(async () => requestInitialSection("team"))
    await user.click(
      await screen.findByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    expect(screen.getByLabelText("Role")).toHaveValue("cashier")
    expect(screen.getByLabelText("Access status")).toHaveValue("active")
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
  })

  it.each(["pending", "unknown"] as const)(
    "%s command blocks initialSection prop navigation without abandoning the original request",
    async (outcome) => {
      authState.managed = true
      const state = teamLedger()
      const user = userEvent.setup()
      const { history, router, requestInitialSection } = renderGuardedSettings()
      await editManagedMember(user)
      const proposal = screen.getByRole("form", {
        name: "Change access for member@example.test",
      })
      await user.click(screen.getByRole("button", { name: "Confirm change" }))
      await waitFor(() => expect(state.writes).toHaveLength(1))
      if (outcome === "unknown") {
        await act(async () =>
          state.gates[0].reject(new TypeError("lost after dispatch"))
        )
        await screen.findByText(/Trying again sends the same change once/)
      }
      await act(async () => {
        void router.navigate({ to: "/" })
      })
      expect(history.location.pathname).toBe("/settings")
      expect(
        screen.getByRole("form", {
          name: "Change access for member@example.test",
        })
      ).toBe(proposal)
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      for (const section of ["system", "team", "appearance"] as const) {
        await act(async () => requestInitialSection(section))
        expect(history.location.pathname).toBe("/settings")
        expect(
          screen.getByRole("form", {
            name: "Change access for member@example.test",
          })
        ).toBe(proposal)
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
        expect(screen.getByLabelText("Section")).toHaveTextContent("Team")
        expect(screen.getByLabelText("Role")).toHaveValue("accountant")
        expect(screen.getByLabelText("Role")).toBeDisabled()
        expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
        expect(
          screen.getByRole("button", { name: "Close review" })
        ).toBeDisabled()
        expect(state.writes).toHaveLength(1)
      }
      expect(state.writes[0]).toMatchObject({
        path: "/api/business/members/member-a",
        business: "business-test",
        body: {
          role: "accountant",
          status: "suspended",
          expected_membership_version: 7,
          current_password: "initial-step-up",
        },
      })
      if (outcome === "unknown") {
        await user.type(
          screen.getByLabelText("Your current password"),
          "new-step-up"
        )
        await user.click(screen.getByRole("button", { name: "Try again" }))
        expect(state.writes[1]).toEqual({
          ...state.writes[0],
          body: { ...state.writes[0].body, current_password: "new-step-up" },
        })
        await act(async () =>
          state.gates[1].resolve(
            json({
              ...memberA,
              role: "accountant",
              status: "suspended",
              membership_version: 8,
            })
          )
        )
      } else
        await act(async () =>
          state.gates[0].resolve(
            json({
              ...memberA,
              role: "accountant",
              status: "suspended",
              membership_version: 8,
            })
          )
        )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
        )
      ).toBeVisible()
      expect(screen.getByLabelText("Section")).toHaveTextContent("Team")
    }
  )

  it.each([
    { mode: "desktop" as const, outcome: "pending" as const },
    { mode: "phone" as const, outcome: "pending" as const },
    { mode: "desktop" as const, outcome: "unknown" as const },
    { mode: "phone" as const, outcome: "unknown" as const },
  ])(
    "$mode preserves $outcome Team command through actual section/title/Escape/backdrop dismissal",
    async ({ mode, outcome }) => {
      authState.managed = true
      vi.stubGlobal("innerWidth", mode === "phone" ? 390 : 1440)
      const state = teamLedger()
      const user = userEvent.setup()
      const { history } = renderGuardedSettings()
      await editManagedMember(user)
      const form = screen.getByRole("form", {
        name: "Change access for member@example.test",
      })
      await user.click(screen.getByRole("button", { name: "Confirm change" }))
      await waitFor(() => expect(state.writes).toHaveLength(1))
      if (outcome === "unknown") {
        await act(async () =>
          state.gates[0].reject(new TypeError("lost after dispatch"))
        )
        expect(
          await screen.findByText(/Trying again sends the same change once/)
        ).toBeVisible()
      }
      expect(
        screen.getByRole("button", { name: "Close review" })
      ).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Close review" }))
      await attemptSectionChange(user, mode)
      await attemptSettingsDismissal(user)
      expect(history.location.pathname).toBe("/settings")
      expect(
        screen.getByRole("form", {
          name: "Change access for member@example.test",
        })
      ).toBe(form)
      expect(screen.getByLabelText("Role")).toHaveValue("accountant")
      expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
      expect(state.writes).toHaveLength(1)
      expect(state.writes[0]).toMatchObject({
        path: "/api/business/members/member-a",
        business: "business-test",
        body: {
          role: "accountant",
          status: "suspended",
          expected_membership_version: 7,
        },
      })
      expect(state.reads.some((read) => read.path === "/api/users")).toBe(false)
      if (outcome === "unknown") {
        await user.type(
          screen.getByLabelText("Your current password"),
          "new-step-up"
        )
        await user.click(screen.getByRole("button", { name: "Try again" }))
        expect(state.writes[1]).toEqual({
          ...state.writes[0],
          body: { ...state.writes[0].body, current_password: "new-step-up" },
        })
        await act(async () =>
          state.gates[1].resolve(
            json({
              ...memberA,
              role: "accountant",
              status: "suspended",
              membership_version: 8,
            })
          )
        )
      } else
        await act(async () =>
          state.gates[0].resolve(
            json({
              ...memberA,
              role: "accountant",
              status: "suspended",
              membership_version: 8,
            })
          )
        )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
        )
      ).toBeVisible()
      expect(
        screen.queryByText(/Finish this team change, or try it again/)
      ).not.toBeInTheDocument()
      expect(
        within(screen.getByRole("dialog", { name: "Settings" })).getByRole(
          "button",
          { name: "Close" }
        )
      ).toBeEnabled()
    }
  )

  it.each(["desktop", "phone"] as const)(
    "%s stale navigation and Close handlers cannot escape a same-render Team dispatch",
    async (mode) => {
      authState.managed = true
      vi.stubGlobal("innerWidth", mode === "phone" ? 390 : 1440)
      const state = teamLedger()
      const user = userEvent.setup()
      const { history } = renderGuardedSettings()
      await editManagedMember(user)
      const confirmButton = screen.getByRole("button", {
        name: "Confirm change",
      })
      const localClose = screen.getByRole("button", { name: "Close review" })
      const settingsClose = screen.getByRole("button", {
        name: "Close",
      })
      let navigation: HTMLElement
      if (mode === "phone") {
        await user.click(screen.getByLabelText("Section"))
        navigation = await screen.findByRole("option", { name: "Appearance" })
      } else
        navigation = within(
          screen.getByRole("navigation", { name: "Settings sections" })
        ).getByRole("button", { name: "Appearance" })
      act(() => {
        fireEvent.click(confirmButton)
        fireEvent.click(confirmButton)
        fireEvent.click(navigation)
        fireEvent.click(localClose)
        fireEvent.click(settingsClose)
      })
      await waitFor(() => expect(state.writes).toHaveLength(1))
      expect(history.location.pathname).toBe("/settings")
      expect(
        screen.getByRole("form", {
          name: "Change access for member@example.test",
        })
      ).toBeVisible()
      expect(screen.getByLabelText("Role")).toHaveValue("accountant")
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("heading", { name: "Appearance" })
      ).not.toBeInTheDocument()
      expect(screen.getByLabelText("Section")).toHaveTextContent("Team")
      await act(async () =>
        state.gates[0].resolve(
          json({
            ...memberA,
            role: "accountant",
            status: "suspended",
            membership_version: 8,
          })
        )
      )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
        )
      ).toBeVisible()
      expect(
        screen.queryByText(/Finish this team change, or try it again/)
      ).not.toBeInTheDocument()
      expect(
        within(screen.getByRole("dialog", { name: "Settings" })).getByRole(
          "button",
          { name: "Close" }
        )
      ).toBeEnabled()
    }
  )

  it.each(["desktop", "phone", "close"] as const)(
    "%s dirty transition waits for Keep or explicit Discard and commits the intended destination",
    async (mode) => {
      authState.managed = true
      vi.stubGlobal("innerWidth", mode === "phone" ? 390 : 1440)
      const state = teamLedger()
      const user = userEvent.setup()
      const { history } = renderGuardedSettings()
      await editManagedMember(user)
      let trigger: HTMLElement
      async function requestTransition() {
        if (mode === "phone") {
          trigger = screen.getByLabelText("Section")
          await user.selectOptions(trigger, "appearance")
        } else {
          trigger = screen.getByRole("button", {
            name: mode === "close" ? "Close" : "Appearance",
          })
          await user.click(trigger)
        }
      }
      await requestTransition()
      const discard = await screen.findByRole("alertdialog", {
        name: "Discard team changes?",
      })
      expect(history.location.pathname).toBe("/settings")
      expect(screen.getByLabelText("Role")).toHaveValue("accountant")
      expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
      await user.click(
        within(discard).getByRole("button", { name: "Keep editing" })
      )
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(
        screen.getByRole("form", {
          name: "Change access for member@example.test",
        })
      ).toBeVisible()
      expect(state.writes).toEqual([])
      await requestTransition()
      await user.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Discard changes",
        })
      )
      if (mode === "close") {
        await waitFor(() => expect(history.location.pathname).toBe("/"))
        expect(
          screen.queryByRole("dialog", { name: "Settings" })
        ).not.toBeInTheDocument()
      } else {
        expect(
          await screen.findByRole("heading", { name: "Appearance" })
        ).toBeVisible()
        expect(
          screen.queryByRole("form", {
            name: "Change access for member@example.test",
          })
        ).not.toBeInTheDocument()
        expect(state.writes).toEqual([])
        await user.click(screen.getByRole("button", { name: "Team" }))
        await user.click(
          await screen.findByRole("button", {
            name: "Change access for member@example.test",
          })
        )
        expect(screen.getByLabelText("Role")).toHaveValue("cashier")
        expect(screen.getByLabelText("Access status")).toHaveValue("active")
        expect(screen.getByLabelText("Your current password")).toHaveValue("")
      }
    }
  )

  it.each([
    { stage: "pending" as const, late: "success" as const },
    { stage: "pending" as const, late: "rejection" as const },
    { stage: "unknown" as const, late: "success" as const },
    { stage: "unknown" as const, late: "rejection" as const },
  ])(
    "retires business-A $stage despite local guards and ignores late $late while B remains pending",
    async ({ stage, late }) => {
      authState.runtime = true
      const ownerA = {
        id: "admin-a",
        username: "admin",
        role: "owner" as const,
        identity: {
          kind: "managed" as const,
          email: "admin@example.test",
          email_verified: true,
          display_name: "Admin",
        },
        current_business: {
          business_id: "team-business-a",
          display_name: "Business A",
        },
        capabilities: ["member_manage"],
      }
      const ownerB = {
        ...ownerA,
        id: "admin-b",
        current_business: {
          business_id: "team-business-b",
          display_name: "Business B",
        },
      }
      act(() => sessionRuntime.adopt(ownerA, true))
      const state = teamLedger()
      const user = userEvent.setup()
      const { generationClient, history } = renderGuardedSettings(true)
      await editManagedMember(user, "business-a-step-up")
      const clientA = generationClient()
      await user.click(screen.getByRole("button", { name: "Confirm change" }))
      await waitFor(() => expect(state.writes).toHaveLength(1))
      if (stage === "unknown") {
        await act(async () =>
          state.gates[0].reject(new TypeError("lost A response"))
        )
        await screen.findByText(/Trying again sends the same change once/)
        await user.type(
          screen.getByLabelText("Your current password"),
          "retry-a-step-up"
        )
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await waitFor(() => expect(state.writes).toHaveLength(2))
      }
      const lateIndex = state.writes.length - 1
      act(() => sessionRuntime.adopt(ownerB, true))
      expect(await screen.findByText("Member B")).toBeVisible()
      const clientB = generationClient()
      expect(clientB).not.toBe(clientA)
      expect(
        screen.queryByText(/Trying again sends the same change once/)
      ).not.toBeInTheDocument()
      await editManagedMember(user, "business-b-step-up")
      expect(screen.getByLabelText("Your current password")).toHaveValue(
        "business-b-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Confirm change" }))
      await waitFor(() => expect(state.writes).toHaveLength(lateIndex + 2))
      const bIndex = lateIndex + 1
      const readsBeforeLate = state.reads.length
      await act(async () =>
        state.gates[lateIndex].resolve(
          late === "success"
            ? json({
                ...memberA,
                role: "accountant",
                status: "suspended",
                membership_version: 8,
              })
            : json(
                {
                  error: {
                    code: "version_conflict",
                    message: "Retired A rejection",
                  },
                },
                409
              )
        )
      )
      expect(history.location.pathname).toBe("/settings")
      expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Close review" })
      ).toBeDisabled()
      expect(screen.getByLabelText("Role")).toHaveValue("accountant")
      expect(screen.getByLabelText("Your current password")).toHaveValue(
        "business-b-step-up"
      )
      expect(
        screen.queryByText(
          "Access updated. That person is logged out everywhere."
        )
      ).not.toBeInTheDocument()
      expect(screen.queryByText("Retired A rejection")).not.toBeInTheDocument()
      expect(state.reads).toHaveLength(readsBeforeLate)
      expect(state.writes[bIndex]).toMatchObject({
        path: "/api/business/members/member-b",
        business: "team-business-b",
        body: {
          expected_membership_version: 12,
          current_password: "business-b-step-up",
        },
      })
      expect(
        JSON.stringify(
          clientB
            .getQueryCache()
            .getAll()
            .map((query) => query.state.data)
        )
      ).not.toContain("member-a")
      expect(clientA.getQueryCache().getAll()).toHaveLength(0)
      await act(async () =>
        state.gates[bIndex].resolve(
          json({
            ...memberB,
            role: "accountant",
            status: "suspended",
            membership_version: 13,
          })
        )
      )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
        )
      ).toBeVisible()
      expect(
        screen.queryByText(/Finish this team change, or try it again/)
      ).not.toBeInTheDocument()
      expect(
        within(screen.getByRole("dialog", { name: "Settings" })).getByRole(
          "button",
          { name: "Close" }
        )
      ).toBeEnabled()
    }
  )
})

describe("Settings Team same-business authority retirement", () => {
  it("retires edited managed Team before same-turn stale confirm when role and capability change", async () => {
    authState.runtime = true
    const owner = {
      id: "u-owner",
      username: "owner",
      role: "owner" as const,
      identity: {
        kind: "managed" as const,
        email: "admin@example.test",
        email_verified: true,
        display_name: "Admin",
      },
      current_business: {
        business_id: "business-test",
        display_name: "Business test",
      },
      capabilities: ["member_manage"],
    }
    act(() => sessionRuntime.adopt(owner, true))
    const requests: { path: string; method: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = new URL(input, "http://localhost").pathname
        requests.push({ path, method: init?.method ?? "GET" })
        if (path === "/api/settings") return json(baseSettings)
        if (path === "/api/business/team")
          return json({
            members: [
              {
                identity_id: "member-a",
                email: "member@example.test",
                display_name: "Member",
                role: "cashier",
                status: "active",
                membership_version: 7,
              },
            ],
            invitations: [],
          })
        return json([])
      })
    )
    let activeClient!: QueryClient
    const rootRoute = createRootRoute({
      component: () => (
        <SessionWorkspaceBoundary>
          {(client) => {
            activeClient = client
            return (
              <ThemeProvider>
                <Outlet />
              </ThemeProvider>
            )
          }}
        </SessionWorkspaceBoundary>
      ),
    })
    const settingsRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/settings",
      component: () => <SettingsWorkspace initialSection="team" />,
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([settingsRoute]),
      history: createMemoryHistory({ initialEntries: ["/settings"] }),
    })
    render(
      <SidebarProvider>
        <RouterProvider router={router} />
      </SidebarProvider>
    )
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    await user.selectOptions(screen.getByLabelText("Role"), "accountant")
    await user.type(
      screen.getByLabelText("Your current password"),
      "retired-step-up"
    )
    const staleConfirm = screen.getByRole("button", { name: "Confirm change" })
    const staleReload = screen.getByRole("button", { name: "Reload team" })
    const clientA = activeClient
    const readsBefore = requests.length
    act(() => {
      sessionRuntime.adopt({ ...owner, role: "accountant", capabilities: [] })
      fireEvent.click(staleConfirm)
      fireEvent.click(staleReload)
    })
    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeVisible()
    expect(
      screen.queryByText("Only an owner can view and manage this team.")
    ).not.toBeInTheDocument()
    expect(activeClient).not.toBe(clientA)
    expect(clientA.getQueryCache().getAll()).toHaveLength(0)
    expect(requests.filter((request) => request.method !== "GET")).toEqual([])
    expect(requests.slice(readsBefore)).not.toContainEqual({
      path: "/api/business/team",
      method: "GET",
    })
    expect(
      screen.queryByRole("form", {
        name: "Change access for member@example.test",
      })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByDisplayValue("retired-step-up")
    ).not.toBeInTheDocument()
  })
})
