import { SidebarProvider } from "@/components/ui/sidebar"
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
import type {
  InventoryLocation,
  LocalReadiness,
  Role,
  ShopSettings,
  UserRecord,
} from "@/lib/types"

import { SettingsWorkspace } from "./settings-workspace"

const authState = { role: "owner" as Role, managed: false }

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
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
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  document.documentElement.classList.remove("light", "dark")
  document.documentElement.dir = "ltr"
})

beforeEach(() => {
  authState.role = "owner"
  authState.managed = false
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
  accessory_cost_method: "moving_average",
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
      label: "Create the first sellable item",
      status: "observed",
      description: "One serialized variant is active.",
      action_label: "Open catalog",
      action_href: "/catalog",
    },
    {
      id: "till",
      label: "Close and reconcile a till",
      status: "missing",
      description: "Counted cash and variance must reconcile.",
      action_label: "Open money",
      action_href: "/money?task=cash-shift",
    },
  ],
  deferred_scope: ["multi-location transfers, stocktakes, and expiry"],
}

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <Outlet />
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
  const history = createMemoryHistory({ initialEntries: ["/settings"] })
  const router = createRouter({
    routeTree: rootRoute.addChildren([settingsRoute, checkRoute, homeRoute]),
    history,
  })
  return {
    queryClient,
    history,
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
          id: "u-new",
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
  it("reviews and saves a compatible general-retail profile", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(
      await screen.findByRole("button", { name: "Capabilities" })
    )
    expect(
      screen.getByRole("heading", { name: "Business capabilities" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Edit capabilities" }))
    await user.click(screen.getByRole("radio", { name: /general retail/i }))
    await user.click(screen.getByRole("button", { name: "Review changes" }))
    expect(
      await screen.findByRole("heading", { name: "Confirm the configuration" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Save capabilities" }))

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
  })

  it("keeps dependent device capabilities disabled without identity tracking", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(
      await screen.findByRole("button", { name: "Capabilities" })
    )
    await user.click(screen.getByRole("button", { name: "Edit capabilities" }))
    await user.click(screen.getByRole("radio", { name: /general retail/i }))
    expect(
      screen.getByRole("checkbox", { name: /trade-ins/i })
    ).not.toBeChecked()
    expect(
      screen.getByRole("checkbox", { name: /warranty tracking/i })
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
    expect(screen.getByText(/not synced to staff accounts/i)).toBeVisible()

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
      screen.getByText(/Required shop policy fields are missing/i)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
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

    await user.click(screen.getByRole("button", { name: "System" }))
    expect(
      await screen.findByRole("heading", { name: "System information" })
    ).toBeVisible()
    expect(screen.getByText("Tax treatment")).toBeInTheDocument()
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
    await screen.findByRole("heading", { name: "Shop" })
    await user.click(screen.getByRole("button", { name: "Team" }))
    await screen.findByText("No members were returned.")
    expect(screen.getByRole("button", { name: "Invite member" })).toBeEnabled()
    expect(urls.some((url) => url.endsWith("/api/business/team"))).toBe(true)
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)
    expect(
      screen.queryByRole("button", { name: "Add user" })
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

  it("keeps location management read-only for cashiers", async () => {
    authState.role = "cashier"
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Locations" }))
    expect((await screen.findAllByText("Current shop"))[0]).toBeVisible()
    expect(screen.getByText(/Cashiers can view locations/i)).toBeVisible()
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
      await screen.findByRole("button", { name: "Make current" })
    )

    await waitFor(() =>
      expect(queryClient.getQueryState(keys.reports.stock)?.isInvalidated).toBe(
        true
      )
    )
  })

  it("validates, reviews, retains, and saves the shop name", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(
      await screen.findByRole("button", { name: "Edit shop name" })
    )
    const name = screen.getByLabelText("Shop name")
    await user.clear(name)
    expect(screen.getByText("Shop name is required.")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review changes" })
    ).toBeDisabled()

    await user.type(name, "Khanect Doha")
    await user.click(screen.getByRole("button", { name: "Review changes" }))
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Confirm the saved name" })
      ).toHaveFocus()
    )
    expect(screen.getByText("Khanect Doha")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect Doha")
    await user.click(screen.getByRole("button", { name: "Review changes" }))
    await user.click(screen.getByRole("button", { name: "Save shop name" }))

    await waitFor(() =>
      expect(patches).toContainEqual({ shop_name: "Khanect Doha" })
    )
    expect(
      await screen.findByRole("heading", { name: "Shop name saved" })
    ).toBeInTheDocument()
  })

  it("blocks invalid warranty days and reviews before saving", async () => {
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
    await user.click(screen.getByRole("button", { name: "Edit policy" }))
    const days = screen.getByLabelText("Default duration in days")
    await user.clear(days)
    await user.type(days, "-1")
    expect(
      screen.getByText("Warranty duration must be a whole number of days.")
    ).toBeInTheDocument()

    await user.clear(days)
    await user.type(days, "60")
    await user.click(screen.getByRole("button", { name: "Review changes" }))
    await waitFor(() =>
      expect(
        screen.getByRole("heading", {
          name: "Confirm the new default policy",
        })
      ).toHaveFocus()
    )
    expect(screen.getAllByText("30 days")).toHaveLength(2)
    expect(screen.getByText("60 days")).toBeInTheDocument()
    expect(screen.getByText("Unchanged")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save policy" }))

    await waitFor(() =>
      expect(patches).toContainEqual({
        warranty_duration_days: 60,
        warranty_terms_text: baseSettings.warranty_terms_text,
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Warranty policy saved" })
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
    await user.click(screen.getByRole("button", { name: "Add user" }))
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
    await user.click(screen.getByRole("button", { name: "Review user" }))

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Confirm the staff account" })
      ).toHaveFocus()
    )
    expect(screen.queryByDisplayValue("safe-password-2026")).toBeNull()
    expect(screen.queryByText("safe-password-2026")).toBeNull()
    expect(screen.getByText(/Hidden · meets the 12–200/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Username")).toHaveValue("mohamed")
    expect(screen.getByLabelText("Password")).toHaveValue("safe-password-2026")
    await user.click(screen.getByRole("button", { name: "Review user" }))
    await user.click(screen.getByRole("button", { name: "Create user" }))

    await waitFor(() =>
      expect(posts).toContainEqual({
        username: "mohamed",
        password: "safe-password-2026",
        role: "accountant",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "Staff user created" })
    ).toBeInTheDocument()
    expect(screen.queryByText("safe-password-2026")).toBeNull()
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
      screen.getByText("Cannot list, create or manage staff accounts.")
    ).toBeInTheDocument()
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
      screen.getByText(/prevents sign-in and revokes existing sessions/i)
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Disable account" }))
    await waitFor(() => expect(patches).toContainEqual({ is_active: false }))
  })

  it("shows actual read-only access and never requests staff for cashier", async () => {
    authState.role = "cashier"
    const urls: string[] = []
    mockSettingsApi((url) => {
      urls.push(url)
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Team" }))
    expect(
      screen.getByText(/only the owner can list or manage staff accounts/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText("Cannot list, create or manage staff accounts.")
    ).toBeInTheDocument()
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)
    expect(screen.queryByRole("button", { name: "Readiness" })).toBeNull()
  })

  it("shows an owner-only source-backed readiness walkthrough", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    await user.click(await screen.findByRole("button", { name: "Readiness" }))
    expect(
      await screen.findByRole("heading", { name: "Local pilot readiness" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /5 of 9 required facts observed for the electronics profile; 1 manual review step\(s\) remain/i
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Create the first sellable item")
    ).toBeInTheDocument()
    expect(screen.getByText("Close and reconcile a till")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Open money/ })).toHaveAttribute(
      "href",
      "/money?task=cash-shift"
    )
    expect(
      screen.getByText("multi-location transfers, stocktakes, and expiry")
    ).toBeInTheDocument()
  })
})
