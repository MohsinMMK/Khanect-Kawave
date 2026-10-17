import { toast } from "sonner"
import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useParams,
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

import { CommandPalette } from "@/components/command-palette/command-palette"
import { requestPaletteOpen } from "@/components/command-palette/palette-bus"
import { ThemeProvider } from "@/components/theme-provider"
import { SidebarProvider } from "@/components/ui/sidebar"
import { NewSaleContext } from "@/features/sell/use-new-sale"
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
import { Route as SettingsSectionFileRoute } from "@/routes/_app/settings/$section"
import { Route as SettingsIndexFileRoute } from "@/routes/_app/settings/index"

import { readinessTarget } from "./settings-model"
import type { SettingsSection } from "./settings-model"
import { SettingsIndexPage, SettingsPage } from "./settings-page"

const authState = { role: "owner" as Role, managed: false, runtime: false }

vi.mock("@/lib/auth", () => {
  const currentUser = () =>
    authState.runtime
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
        }
  return {
    useAuth: () => ({
      user: currentUser(),
      isLoading: false,
      isError: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshSession: vi.fn(async () => null),
    }),
    useOptionalAuthUser: () => currentUser(),
  }
})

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

/** Renders `SettingsPage` for the section named in the URL. */
function SettingsSectionPage() {
  const { section } = useParams({ strict: false }) as {
    section: SettingsSection
  }
  return <SettingsPage section={section} />
}

/**
 * A memory router with the real Settings route rules (legacy `?section=`
 * redirect, unknown-section redirect) and plain text pages elsewhere.
 */
function createSettingsRouter({
  initialPath,
  shell,
  pages = [],
}: {
  initialPath: string
  shell: (outlet: ReactNode) => ReactNode
  pages?: { path: string; text: string }[]
}) {
  const rootRoute = createRootRoute({
    component: () => shell(<Outlet />),
  })
  const settingsIndexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    validateSearch: SettingsIndexFileRoute.options.validateSearch,
    beforeLoad: ({ search }) =>
      SettingsIndexFileRoute.options.beforeLoad?.({ search } as never),
    component: SettingsIndexPage,
  })
  const settingsSectionRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    params: SettingsSectionFileRoute.options.params,
    beforeLoad: ({ params }) =>
      SettingsSectionFileRoute.options.beforeLoad?.({ params } as never),
    component: SettingsSectionPage,
  })
  const pageRoutes = pages.map(({ path, text }) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: () => <p>{text}</p>,
    })
  )
  const history = createMemoryHistory({ initialEntries: [initialPath] })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      settingsIndexRoute,
      settingsSectionRoute,
      ...pageRoutes,
    ]),
    history,
  })
  return { router, history }
}

function renderSettings({
  path = "/settings/shop",
  withPalette = false,
}: { path?: string; withPalette?: boolean } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const { router, history } = createSettingsRouter({
    initialPath: path,
    shell: (outlet) => (
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          {outlet}
          {withPalette ? (
            <NewSaleContext.Provider
              value={{
                openSale: () => undefined,
                sellTo: () => undefined,
                warmSale: () => undefined,
              }}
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
    pages: [
      { path: "/check", text: "Developer checks page" },
      { path: "/", text: "Home after settings" },
      { path: "/invoices/new", text: "New invoice destination" },
    ],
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

/**
 * The page header's way back to the Settings list. Found by its label so the
 * test does not depend on whether the link is announced as a link or button.
 */
function allSettingsLink() {
  const back = screen.getByLabelText("All settings")
  expect(back).toHaveAttribute("href", "/settings")
  return back
}

/** The `/settings` list of pages this person may open. */
function settingsList() {
  return screen.findByRole("navigation", { name: "Settings sections" })
}

function sectionLinkNames(list: HTMLElement) {
  return within(list)
    .getAllByRole("link")
    .map((link) => link.textContent)
}

/** Goes back to the Settings list, then opens one page from it. */
async function openSection(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  await user.click(allSettingsLink())
  await user.click(within(await settingsList()).getByRole("link", { name }))
}

describe("Settings pages", () => {
  it("lists the pages under You, Shop and Help with links to each page", async () => {
    mockSettingsApi()
    const { history } = renderSettings({ path: "/settings" })

    expect(
      await screen.findByRole("heading", { name: "Settings", level: 1 })
    ).toBeVisible()
    const list = await settingsList()
    expect(
      within(list).getByRole("heading", { name: "You" })
    ).toBeInTheDocument()
    expect(
      within(list).getByRole("heading", { name: "Shop" })
    ).toBeInTheDocument()
    expect(
      within(list).getByRole("heading", { name: "Help" })
    ).toBeInTheDocument()
    // Setup is unfinished, so Help comes right after You.
    await waitFor(() => {
      expect(sectionLinkNames(list)).toEqual([
        "Profile",
        "Appearance",
        "Printer and scanner",
        "Setup checklist",
        "About & checks",
        "Shop profile",
        "Locations",
        "Invoices & quotes",
        "Warranty",
        "Team",
        "Features",
      ])
    })
    const you = within(list)
      .getByRole("heading", { name: "You" })
      .closest("section")
    if (!you) throw new Error("The You group is unavailable.")
    expect(
      within(you)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["Profile", "Appearance", "Printer and scanner"])
    expect(within(list).getByRole("link", { name: "Team" })).toHaveAttribute(
      "href",
      "/settings/team"
    )
    expect(
      within(list).getByRole("link", { name: "Invoices & quotes" })
    ).toHaveAttribute("href", "/settings/documents")
    expect(history.location.pathname).toBe("/settings")
  })

  it("opens a page from the list and returns with All settings", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    const { history } = renderSettings({ path: "/settings" })

    await user.click(
      within(await settingsList()).getByRole("link", { name: "Appearance" })
    )
    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/appearance")
    expect(
      screen.queryByRole("navigation", { name: "Settings sections" })
    ).toBeNull()

    const back = allSettingsLink()
    expect(back).toHaveAttribute("href", "/settings")
    await user.click(back)
    expect(await settingsList()).toBeVisible()
    expect(history.location.pathname).toBe("/settings")
  })

  it("sends a saved ?section= link to that page", async () => {
    mockSettingsApi()
    const { history } = renderSettings({ path: "/settings?section=team" })

    expect(await screen.findByText("sara")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/settings/team")
    expect(history.location.search).toBe("")
  })

  it("sends an unknown page name to the Settings list", async () => {
    mockSettingsApi()
    const { history } = renderSettings({ path: "/settings/bogus" })

    expect(await settingsList()).toBeVisible()
    expect(history.location.pathname).toBe("/settings")
  })

  it("ignores an unknown ?section= value and shows the list", async () => {
    mockSettingsApi()
    const { history } = renderSettings({ path: "/settings?section=bogus" })

    expect(await settingsList()).toBeVisible()
    expect(history.location.pathname).toBe("/settings")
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

describe("Settings page sections", () => {
  it("saves a compatible general-retail profile from its inline card", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings({ path: "/settings/capabilities" })

    expect(
      await screen.findByRole("heading", { name: "Features", level: 1 })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Edit capabilities" })
    ).toBeNull()
    await user.click(
      await screen.findByRole("radio", { name: /general retail/i })
    )
    expect(screen.getByText(/^\d+ unsaved changes?$/)).toBeInTheDocument()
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
    // A clean page hides the save bar.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save features" })).toBeNull()
    )
  })

  it("follows newer saved features while nothing is edited", async () => {
    mockSettingsApi()
    const { queryClient } = renderSettings({ path: "/settings/capabilities" })
    const delivery = await screen.findByRole("switch", { name: /delivery/i })
    expect(delivery).not.toBeChecked()

    // Another device turns delivery on; the untouched page follows it.
    act(() => {
      queryClient.setQueryData<ShopSettings>(keys.settings, (current) =>
        current
          ? {
              ...current,
              capabilities: { ...current.capabilities, delivery: true },
            }
          : current
      )
    })
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: /delivery/i })).toBeChecked()
    )
    expect(screen.queryByRole("button", { name: "Save features" })).toBeNull()
  })

  it("keeps dependent device capabilities disabled without identity tracking", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings({ path: "/settings/capabilities" })

    await user.click(
      await screen.findByRole("radio", { name: /general retail/i })
    )
    expect(screen.getByRole("switch", { name: /trade-ins/i })).not.toBeChecked()
    expect(
      screen.getByRole("switch", { name: /warranties/i })
    ).not.toBeChecked()
  })

  it("applies, persists, previews, resets, and fully undoes appearance choices", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings({ path: "/settings/appearance" })

    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/These choices stay on this device\./)
    ).toBeVisible()

    await user.click(screen.getByRole("radio", { name: /Dark/i }))
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ theme: "dark", language: "en" })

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
    ).toMatchObject({ theme: "system", language: "en" })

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
    renderSettings({ path: "/settings/appearance" })
    await user.click(await screen.findByRole("radio", { name: /^Light/i }))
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

    expect(
      await screen.findByRole("heading", { name: "Shop profile", level: 1 })
    ).toBeVisible()
    expect(await screen.findByLabelText("Shop name")).toBeInTheDocument()
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)

    await openSection(user, "Team")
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

    await openSection(user, "About & checks")
    expect(
      await screen.findByRole("heading", { name: "About & checks" })
    ).toBeVisible()
    expect(await screen.findByText("Tax")).toBeInTheDocument()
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
    // Every Shop profile state keeps the page title and the way back.
    expect(
      screen.getByRole("heading", { name: "Shop profile", level: 1 })
    ).toBeVisible()
    expect(allSettingsLink()).toBeInTheDocument()
    await openSection(user, "Team")
    await screen.findByText("No staff were returned.")
    expect(
      screen.getByRole("button", { name: "Invite teammate" })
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
    renderSettings({ path: "/settings/locations" })

    expect(await screen.findByText("Stock by location")).toBeVisible()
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
    const user = userEvent.setup()
    const { history } = renderSettings({ path: "/settings/locations" })

    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/profile")
    expect(screen.queryByText(/Cashiers can view locations/i)).toBeNull()
    expect(screen.queryByRole("button", { name: "Add location" })).toBeNull()
    await user.click(allSettingsLink())
    const list = await settingsList()
    expect(within(list).queryByRole("link", { name: "Locations" })).toBeNull()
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
    const { queryClient } = renderSettings({ path: "/settings/locations" })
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
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(name).toHaveFocus()
    expect(patches).toEqual([])

    await user.type(name, "Khanect Doha")
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(patches).toContainEqual({ shop_name: "Khanect Doha" })
    )
    expect(
      await screen.findByText(/Shop profile saved. New invoices, quotes/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  it("saves Shop profile contact details with only the changed fields", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings()

    await user.type(await screen.findByLabelText("Phone"), "+974 4400 0000")
    await user.type(screen.getByLabelText("Email"), "shop@example.test")
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(patches).toEqual([
        {
          business_phone: "+974 4400 0000",
          business_email: "shop@example.test",
        },
      ])
    )
    expect(
      await screen.findByText(/Shop profile saved. New invoices, quotes/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS")
  })

  it("leaves the shop card clean after the server trims the saved name", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    const name = await screen.findByLabelText("Shop name")
    await user.clear(name)
    await user.type(name, " Doha ")
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(
      await screen.findByText(/Shop profile saved. New invoices, quotes/)
    ).toBeInTheDocument()
    // The draft adopts the canonical trimmed value, so the card is clean
    // without waiting for the refetch.
    expect(screen.getByLabelText("Shop name")).toHaveValue("Doha")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  it("leaves the warranty card clean after the server normalizes the duration", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings({ path: "/settings/warranty" })

    const days = await screen.findByLabelText("Default duration in days")
    await user.clear(days)
    await user.type(days, "060")
    await user.click(screen.getByRole("button", { name: "Save terms" }))

    expect(
      await screen.findByText(/Warranty terms saved. New sales will use/)
    ).toBeInTheDocument()
    // The draft adopts the canonical numeric value ("60", not "060").
    expect(screen.getByLabelText("Default duration in days")).toHaveValue("60")
    // A clean page hides the save bar.
    expect(screen.queryByRole("button", { name: "Save terms" })).toBeNull()
  })

  it("rejects a shop name longer than 120 bytes before sending", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings()

    const name = await screen.findByLabelText("Shop name")
    // 41 Arabic presentation letters encode as 123 UTF-8 bytes.
    await user.clear(name)
    await user.type(name, "ﻡ".repeat(41))
    expect(
      screen.getByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    const save = screen.getByRole("button", { name: "Save" })
    // Save refuses an invalid name and points at it instead of sending.
    await user.click(save)
    expect(name).toHaveFocus()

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
    renderSettings({ path: "/settings/warranty" })

    const days = await screen.findByLabelText("Default duration in days")
    expect(screen.queryByRole("button", { name: "Edit policy" })).toBeNull()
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
    renderSettings({ path: "/settings/warranty" })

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
    renderSettings({ path: "/settings/team" })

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
    await user.click(screen.getByRole("radio", { name: "Accountant" }))
    await user.click(
      screen.getByRole("button", { name: "Review staff member" })
    )

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Confirm the staff account" })
      ).toHaveFocus()
    )
    expect(
      screen.getAllByText(
        "Sales, purchases, supplier payments, corrections and reports. Can’t change settings or the team."
      ).length
    ).toBeGreaterThan(0)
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
    expect(screen.getByRole("radio", { name: "Cashier" })).toBeChecked()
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
      screen.getAllByText(
        "Sells, takes payments, makes quotes and sends documents. Can’t see costs, purchases or the books."
      ).length
    ).toBeGreaterThan(0)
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

  it("protects the owner and supports staff permissions, reset and disable actions", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.includes("/api/users/") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings({ path: "/settings/team" })

    expect(await screen.findByText("Protected")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Actions for sara" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Permissions…" })
    )
    expect(
      screen.getByRole("form", { name: "Permissions for sara" })
    ).toBeVisible()
    const closeButtons = screen.getAllByRole("button", { name: "Close" })
    await user.click(closeButtons[closeButtons.length - 1])
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: "Permissions for sara" })
      ).not.toBeInTheDocument()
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
    const user = userEvent.setup()
    const { history } = renderSettings({ path: "/settings?section=team" })
    // The saved link reaches /settings/team, which a cashier cannot open,
    // so the first page they can open shows instead.
    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/profile")
    expect(
      screen.queryByText(/only the owner can list or manage staff accounts/i)
    ).toBeNull()
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)

    await user.click(allSettingsLink())
    const list = await settingsList()
    await waitFor(() =>
      expect(sectionLinkNames(list)).toEqual([
        "Profile",
        "Appearance",
        "Printer and scanner",
        "About & checks",
      ])
    )
    expect(within(list).queryByRole("link", { name: "Team" })).toBeNull()
    expect(
      within(list).queryByRole("link", { name: "Shop profile" })
    ).toBeNull()
    expect(within(list).queryByRole("link", { name: "Warranty" })).toBeNull()
    expect(within(list).queryByRole("link", { name: "Features" })).toBeNull()
    expect(
      within(list).queryByRole("link", { name: "Setup checklist" })
    ).toBeNull()
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)
  })

  it("shows an owner-only source-backed readiness walkthrough", async () => {
    mockSettingsApi()
    renderSettings({ path: "/settings/readiness" })

    expect(
      await screen.findByRole("heading", { name: "Setup checklist" })
    ).toBeInTheDocument()
    expect(
      await screen.findByText(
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

describe("Settings visibility and guards", () => {
  it("shows accountants the books sections they can change", async () => {
    authState.role = "accountant"
    mockSettingsApi()
    const user = userEvent.setup()
    const { history } = renderSettings({ path: "/settings" })

    const list = await settingsList()
    await waitFor(() => {
      expect(sectionLinkNames(list)).toEqual([
        "Profile",
        "Appearance",
        "Printer and scanner",
        "Locations",
        "Invoices & quotes",
        "Warranty",
        "About & checks",
      ])
    })
    await user.click(within(list).getByRole("link", { name: "Warranty" }))
    expect(
      await screen.findByRole("heading", { name: "Warranty" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/warranty")
    expect(
      await screen.findByLabelText("Default duration in days")
    ).toBeDisabled()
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
    await openSection(user, "Locations")
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Add location" }).length
      ).toBeGreaterThan(0)
    )
    expect(screen.queryByText(/Cashiers can view locations/i)).toBeNull()
    await openSection(user, "Invoices & quotes")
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
    renderSettings({ path: "/settings" })

    const list = await settingsList()
    // The list renders before the settings answer; wait for the answer.
    await waitFor(() => {
      expect(
        within(list).getByRole("link", { name: "Shop profile" })
      ).toBeVisible()
      expect(within(list).queryByRole("link", { name: "Warranty" })).toBeNull()
    })
  })

  it("moves a hidden warranty link to the first visible page", async () => {
    mockSettingsApi((url) =>
      url.endsWith("/api/settings")
        ? json({
            ...baseSettings,
            capabilities: { ...baseSettings.capabilities, warranties: false },
          })
        : null
    )
    const user = userEvent.setup()
    const { history } = renderSettings({ path: "/settings?section=warranty" })

    // Hidden warranty content never renders; the first visible page does.
    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/profile")
    expect(screen.queryByRole("heading", { name: "Warranty terms" })).toBeNull()
    await user.click(allSettingsLink())
    expect(
      within(await settingsList()).queryByRole("link", { name: "Warranty" })
    ).toBeNull()
  })

  it("moves a role-hidden page link to the first visible page", async () => {
    authState.role = "cashier"
    mockSettingsApi()
    const { history } = renderSettings({ path: "/settings/readiness" })

    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/profile")
    expect(
      screen.queryByRole("heading", { name: "Setup checklist" })
    ).toBeNull()
  })

  it("keeps Help last once catalog and stock steps are observed, whatever the books", async () => {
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
          status: "missing",
          description: "No open period covers today.",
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
    renderSettings({ path: "/settings" })

    const list = await settingsList()
    await waitFor(() => {
      expect(sectionLinkNames(list).slice(-3)).toEqual([
        "Features",
        "Setup checklist",
        "About & checks",
      ])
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
    const { router, history } = renderSettings({ withPalette: true })
    await user.type(await screen.findByLabelText("Shop name"), " (Doha)")
    act(() => requestPaletteOpen())
    await user.click(await screen.findByRole("option", { name: /New invoice/ }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(history.location.pathname).toBe("/settings/shop")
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

  it("asks before leaving a dirty page through All settings and keeps the edit on cancel", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    const { history } = renderSettings()

    const name = await screen.findByLabelText("Shop name")
    await user.type(name, " (Doha)")
    await user.click(allSettingsLink())

    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(history.location.pathname).toBe("/settings/shop")
    expect(
      within(dialog).getByRole("button", { name: "Keep editing" })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(history.location.pathname).toBe("/settings/shop")
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS (Doha)")
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()

    await user.click(allSettingsLink())
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard changes" })
    )
    const list = await settingsList()
    expect(history.location.pathname).toBe("/settings")
    await user.click(within(list).getByRole("link", { name: "Features" }))
    expect(
      await screen.findByRole("heading", { name: "Features", level: 1 })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/capabilities")
  })

  it("asks before moving to another page with a dirty card", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    const { history, router } = renderSettings()

    await user.type(await screen.findByLabelText("Shop name"), " (Doha)")
    await act(async () => {
      void router.navigate({
        to: "/settings/$section",
        params: { section: "capabilities" },
      })
    })
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard changes" })
    )
    expect(
      await screen.findByRole("heading", { name: "Features", level: 1 })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/capabilities")
    // The discarded edit is gone when the shop page opens again.
    await openSection(user, "Shop profile")
    expect(await screen.findByLabelText("Shop name")).toHaveValue("Khanect POS")
  })

  it("asks before leaving with a logo that did not upload", async () => {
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
    const { history } = renderSettings()

    const input = await screen.findByLabelText("Choose an image")
    await user.upload(
      input,
      new File([new Uint8Array([137, 80, 78, 71])], "logo.png", {
        type: "image/png",
      })
    )
    // The mock refuses the upload, so the chosen file stays unsaved.
    expect(
      await screen.findByText("The logo was not changed")
    ).toBeInTheDocument()
    expect(screen.getByAltText("New logo preview")).toBeInTheDocument()

    await user.click(allSettingsLink())
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(history.location.pathname).toBe("/settings/shop")
    expect(
      within(dialog).getByRole("button", { name: "Keep editing" })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Discard changes" })
    )
    expect(await settingsList()).toBeVisible()
    expect(history.location.pathname).toBe("/settings")
    vi.restoreAllMocks()
  })

  it("renders Profile for a cashier when the settings request fails", async () => {
    authState.role = "cashier"
    mockSettingsApi((url) =>
      url.endsWith("/api/settings")
        ? json({ error: { message: "Service unavailable" } }, 500)
        : null
    )
    renderSettings({ path: "/settings/profile" })

    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    expect(
      screen.getByText("Your name, sign-in and the shops you work in.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Settings data is unavailable")).toBeNull()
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
    await openSection(user, "Appearance")
    expect(
      await screen.findByRole("heading", { name: "Appearance" })
    ).toBeInTheDocument()
    await openSection(user, "Printer and scanner")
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
    // The server still sends saved `?section=` links; /settings redirects.
    expect(readinessTarget("/settings?section=team")).toEqual({
      to: "/settings",
      search: { section: "team" },
    })
    expect(readinessTarget("/settings/team")).toEqual({
      to: "/settings/team",
      search: {},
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
    let activeClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const { router, history } = createSettingsRouter({
      initialPath: "/settings/team",
      shell: (outlet) =>
        boundary ? (
          <SessionWorkspaceBoundary>
            {(client) => {
              activeClient = client
              return <ThemeProvider>{outlet}</ThemeProvider>
            }}
          </SessionWorkspaceBoundary>
        ) : (
          <ThemeProvider>
            <QueryClientProvider client={activeClient}>
              {outlet}
            </QueryClientProvider>
          </ThemeProvider>
        ),
      pages: [{ path: "/", text: "Home after settings" }],
    })
    return {
      history,
      router,
      generationClient: () => activeClient,
      /** Another Settings page, as the sidebar or a saved link opens it. */
      openSettingsPage: async (section: SettingsSection) => {
        await act(async () => {
          void router.navigate({
            to: "/settings/$section",
            params: { section },
          })
        })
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
    await openChangeRole(user)
    await user.click(screen.getByRole("radio", { name: "Accountant" }))
    await user.type(screen.getByLabelText("Your current password"), password)
  }
  /** A retained team command keeps the person on the Team page. */
  async function attemptLeavingTeam(
    user: ReturnType<typeof userEvent.setup>,
    mode: "back-link" | "navigation",
    router: ReturnType<typeof renderGuardedSettings>["router"],
    history: ReturnType<typeof renderGuardedSettings>["history"]
  ) {
    const reason = screen.getByText(/Finish this team change, or try it again/)
    expect(reason).toBeVisible()
    expect(reason).toHaveAttribute("id", "settings-team-lock-reason")
    const toastError = vi.spyOn(toast, "error")
    try {
      if (mode === "back-link") {
        await user.click(allSettingsLink())
      } else {
        await act(async () => {
          void router.navigate({
            to: "/settings/$section",
            params: { section: "appearance" },
          })
        })
      }
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Save or cancel your team change before leaving Settings."
        )
      )
    } finally {
      toastError.mockRestore()
    }
    expect(history.location.pathname).toBe("/settings/team")
    expect(reason).toBeVisible()
    expect(
      screen.queryByRole("navigation", { name: "Settings sections" })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  }

  it("guards page changes with retained dirty proposal and explicit Keep or Discard", async () => {
    authState.managed = true
    const state = teamLedger()
    const user = userEvent.setup()
    const { history, openSettingsPage } = renderGuardedSettings()
    await editManagedMember(user)
    const proposal = screen.getByRole("form", {
      name: "Change role for member@example.test",
    })
    await openSettingsPage("system")
    const discard = await screen.findByRole("alertdialog", {
      name: "Discard team changes?",
    })
    expect(history.location.pathname).toBe("/settings/team")
    expect(
      screen.getByRole("radio", { name: "Accountant", hidden: true })
    ).toBeChecked()
    expect(screen.getByLabelText("Your current password")).toHaveValue(
      "initial-step-up"
    )
    expect(state.writes).toEqual([])
    await user.click(
      within(discard).getByRole("button", { name: "Keep editing" })
    )
    expect(
      screen.getByRole("form", {
        name: "Change role for member@example.test",
      })
    ).toBe(proposal)
    // Opening the page already shown is not a departure.
    await openSettingsPage("team")
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(history.location.pathname).toBe("/settings/team")
    expect(
      screen.getByRole("form", {
        name: "Change role for member@example.test",
      })
    ).toBe(proposal)
    await openSettingsPage("system")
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
    expect(history.location.pathname).toBe("/settings/system")
    expect(
      screen.queryByRole("form", {
        name: "Change role for member@example.test",
      })
    ).not.toBeInTheDocument()
    expect(state.writes).toEqual([])
    await openSettingsPage("team")
    await openChangeRole(user)
    expect(
      screen.getByRole("radio", { name: "Cashier", hidden: true })
    ).toBeChecked()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
  })

  it.each(["pending", "unknown"] as const)(
    "%s command blocks page navigation without abandoning the original request",
    async (outcome) => {
      authState.managed = true
      const state = teamLedger()
      const user = userEvent.setup()
      const { history, router, openSettingsPage } = renderGuardedSettings()
      await editManagedMember(user)
      const proposal = screen.getByRole("form", {
        name: "Change role for member@example.test",
      })
      await user.click(screen.getByRole("button", { name: "Change role" }))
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
      expect(history.location.pathname).toBe("/settings/team")
      expect(
        screen.getByRole("form", {
          name: "Change role for member@example.test",
        })
      ).toBe(proposal)
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      for (const section of ["system", "team", "appearance"] as const) {
        await openSettingsPage(section)
        expect(history.location.pathname).toBe("/settings/team")
        expect(
          screen.getByRole("form", {
            name: "Change role for member@example.test",
          })
        ).toBe(proposal)
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
        expect(
          screen.getByRole("radio", { name: "Accountant", hidden: true })
        ).toBeChecked()
        expect(
          screen.getByRole("radio", { name: "Accountant" })
        ).toHaveAttribute("aria-disabled", "true")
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
          status: "active",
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
              status: "active",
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
              status: "active",
              membership_version: 8,
            })
          )
        )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
        )
      ).toBeVisible()
      expect(history.location.pathname).toBe("/settings/team")
    }
  )

  it.each([
    { mode: "back-link" as const, outcome: "pending" as const },
    { mode: "navigation" as const, outcome: "pending" as const },
    { mode: "back-link" as const, outcome: "unknown" as const },
    { mode: "navigation" as const, outcome: "unknown" as const },
  ])(
    "$mode preserves $outcome Team command when leaving the page",
    async ({ mode, outcome }) => {
      authState.managed = true
      const state = teamLedger()
      const user = userEvent.setup()
      const { history, router } = renderGuardedSettings()
      await editManagedMember(user)
      const form = screen.getByRole("form", {
        name: "Change role for member@example.test",
      })
      await user.click(screen.getByRole("button", { name: "Change role" }))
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
      await attemptLeavingTeam(user, mode, router, history)
      expect(history.location.pathname).toBe("/settings/team")
      expect(
        screen.getByRole("form", {
          name: "Change role for member@example.test",
        })
      ).toBe(form)
      expect(
        screen.getByRole("radio", { name: "Accountant", hidden: true })
      ).toBeChecked()
      expect(state.writes).toHaveLength(1)
      expect(state.writes[0]).toMatchObject({
        path: "/api/business/members/member-a",
        business: "business-test",
        body: {
          role: "accountant",
          status: "active",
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
              status: "active",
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
              status: "active",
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
      // Once the change finishes, the person can leave Settings again.
      await user.click(allSettingsLink())
      expect(await settingsList()).toBeVisible()
      expect(history.location.pathname).toBe("/settings")
    }
  )

  it.each(["back-link", "navigation"] as const)(
    "%s stale navigation and Close handlers cannot escape a same-render Team dispatch",
    async (mode) => {
      authState.managed = true
      const state = teamLedger()
      const user = userEvent.setup()
      const { history, router } = renderGuardedSettings()
      await editManagedMember(user)
      const confirmButton = screen.getByRole("button", {
        name: "Change role",
      })
      const localClose = screen.getByRole("button", { name: "Close review" })
      const backLink = allSettingsLink()
      act(() => {
        fireEvent.click(confirmButton)
        fireEvent.click(confirmButton)
        if (mode === "back-link") fireEvent.click(backLink)
        else
          void router.navigate({
            to: "/settings/$section",
            params: { section: "appearance" },
          })
        fireEvent.click(localClose)
      })
      await waitFor(() => expect(state.writes).toHaveLength(1))
      expect(history.location.pathname).toBe("/settings/team")
      expect(
        screen.getByRole("form", {
          name: "Change role for member@example.test",
        })
      ).toBeVisible()
      expect(
        screen.getByRole("radio", { name: "Accountant", hidden: true })
      ).toBeChecked()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("heading", { name: "Appearance" })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("navigation", { name: "Settings sections" })
      ).not.toBeInTheDocument()
      await act(async () =>
        state.gates[0].resolve(
          json({
            ...memberA,
            role: "accountant",
            status: "active",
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
      expect(history.location.pathname).toBe("/settings/team")
    }
  )

  it.each(["back-link", "navigation"] as const)(
    "%s dirty transition waits for Keep or explicit Discard and commits the intended destination",
    async (mode) => {
      authState.managed = true
      const state = teamLedger()
      const user = userEvent.setup()
      const { history, openSettingsPage } = renderGuardedSettings()
      await editManagedMember(user)
      async function requestTransition() {
        if (mode === "back-link") await user.click(allSettingsLink())
        else await openSettingsPage("appearance")
      }
      await requestTransition()
      const discard = await screen.findByRole("alertdialog", {
        name: "Discard team changes?",
      })
      expect(history.location.pathname).toBe("/settings/team")
      expect(
        screen.getByRole("radio", { name: "Accountant", hidden: true })
      ).toBeChecked()
      await user.click(
        within(discard).getByRole("button", { name: "Keep editing" })
      )
      await waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      )
      if (mode === "back-link")
        await waitFor(() => expect(allSettingsLink()).toHaveFocus())
      expect(history.location.pathname).toBe("/settings/team")
      expect(
        screen.getByRole("form", {
          name: "Change role for member@example.test",
        })
      ).toBeVisible()
      expect(state.writes).toEqual([])
      await requestTransition()
      await user.click(
        within(
          await screen.findByRole("alertdialog", {
            name: "Discard team changes?",
          })
        ).getByRole("button", { name: "Discard changes" })
      )
      if (mode === "back-link") {
        expect(await settingsList()).toBeVisible()
        expect(history.location.pathname).toBe("/settings")
        await user.click(
          within(await settingsList()).getByRole("link", { name: "Team" })
        )
      } else {
        expect(
          await screen.findByRole("heading", { name: "Appearance" })
        ).toBeVisible()
        expect(history.location.pathname).toBe("/settings/appearance")
        await openSection(user, "Team")
      }
      expect(
        screen.queryByRole("form", {
          name: "Change role for member@example.test",
        })
      ).not.toBeInTheDocument()
      expect(state.writes).toEqual([])
      await openChangeRole(user)
      expect(
        screen.getByRole("radio", { name: "Cashier", hidden: true })
      ).toBeChecked()
      expect(screen.getByLabelText("Your current password")).toHaveValue("")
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
      await user.click(screen.getByRole("button", { name: "Change role" }))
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
      await user.click(screen.getByRole("button", { name: "Change role" }))
      await waitFor(() => expect(state.writes).toHaveLength(lateIndex + 2))
      const bIndex = lateIndex + 1
      const readsBeforeLate = state.reads.length
      await act(async () =>
        state.gates[lateIndex].resolve(
          late === "success"
            ? json({
                ...memberA,
                role: "accountant",
                status: "active",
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
      expect(history.location.pathname).toBe("/settings/team")
      expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Close review" })
      ).toBeDisabled()
      expect(
        screen.getByRole("radio", { name: "Accountant", hidden: true })
      ).toBeChecked()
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
            status: "active",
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
      expect(history.location.pathname).toBe("/settings/team")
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
    const { router, history } = createSettingsRouter({
      initialPath: "/settings/team",
      shell: (outlet) => (
        <SessionWorkspaceBoundary>
          {(client) => {
            activeClient = client
            return <ThemeProvider>{outlet}</ThemeProvider>
          }}
        </SessionWorkspaceBoundary>
      ),
    })
    render(
      <SidebarProvider>
        <RouterProvider router={router} />
      </SidebarProvider>
    )
    const user = userEvent.setup()
    await openChangeRole(user)
    await user.click(screen.getByRole("radio", { name: "Accountant" }))
    await user.type(
      screen.getByLabelText("Your current password"),
      "retired-step-up"
    )
    const staleConfirm = screen.getByRole("button", { name: "Change role" })
    const staleReload = screen.getByRole("button", {
      name: "Reload team",
      hidden: true,
    })
    const clientA = activeClient
    const readsBefore = requests.length
    act(() => {
      sessionRuntime.adopt({ ...owner, role: "accountant", capabilities: [] })
      fireEvent.click(staleConfirm)
      fireEvent.click(staleReload)
    })
    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    // Team is no longer open to this role, so its first page shows.
    expect(history.location.pathname).toBe("/settings/profile")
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
        name: "Change role for member@example.test",
      })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByDisplayValue("retired-step-up")
    ).not.toBeInTheDocument()
  })
})

/** Opens "Change role…" from the managed member's row menu. */
async function openChangeRole(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", {
      name: "Actions for member@example.test",
    })
  )
  await user.click(
    await screen.findByRole("menuitem", { name: "Change role…" })
  )
}
