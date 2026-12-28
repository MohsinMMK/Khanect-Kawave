import { toast } from "@/lib/toast"
import { businessTypesFixture } from "@/test/shop-settings-fixtures"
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

const authState = {
  role: "owner" as Role,
  managed: false,
  runtime: false,
  capabilities: undefined as string[] | undefined,
}

vi.mock("@/lib/auth", () => {
  const currentUser = () =>
    authState.runtime
      ? sessionRuntime.getSnapshot().user
      : {
          id: "u-owner",
          username: "owner",
          role: authState.role,
          ...(authState.capabilities
            ? { capabilities: authState.capabilities }
            : {}),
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
  // Segmented controls measure their chosen segment; jsdom has no observer.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  authState.role = "owner"
  authState.managed = false
  authState.runtime = false
  authState.capabilities = undefined
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const baseSettings: ShopSettings = {
  shop_name: "Khanect POS",
  country_code: "QA",
  time_zone: "Asia/Qatar",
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
  business_types: businessTypesFixture,
  capabilities: {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
    table_service: false,
    rooms: false,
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
                features={baseSettings.capabilities}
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
  // The page name only; a row may also show its current value (Preferences).
  return within(list)
    .getAllByRole("link")
    .map(
      (link) =>
        link.querySelector('[data-slot="item-title"]')?.textContent ??
        link.textContent
    )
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
  it("lists the pages, opens one, returns with All settings and redirects saved links", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    const { history, unmount: unmountList } = renderSettings({
      path: "/settings",
    })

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
    // You, Shop, Customise, Data, then Help, even while setup is unfinished.
    await waitFor(() => {
      expect(sectionLinkNames(list)).toEqual([
        "Profile",
        "Preferences",
        "Notifications",
        "Sign-in & security",
        "General",
        "Locations",
        "Team",
        "Roles & permissions",
        "Invoices & quotes",
        "Printers & scanners",
        "Features",
        "Sidebar",
        "Custom fields",
        "Tags",
        "AI",
        "Agents",
        "Warranty",
        "Quick keys",
        "Integrations",
        "Activity log",
        "Trash",
        "Setup checklist",
        "About & checks",
      ])
    })
    const you = within(list)
      .getByRole("heading", { name: "You" })
      .closest("section")
    if (!you) throw new Error("The You group is unavailable.")
    expect(sectionLinkNames(you)).toEqual([
      "Profile",
      "Preferences",
      "Notifications",
      "Sign-in & security",
    ])
    expect(within(list).getByRole("link", { name: "Team" })).toHaveAttribute(
      "href",
      "/settings/team"
    )
    expect(
      within(list).getByRole("link", { name: "Invoices & quotes" })
    ).toHaveAttribute("href", "/settings/documents")
    expect(history.location.pathname).toBe("/settings")

    await user.click(within(list).getByRole("link", { name: "Preferences" }))
    expect(
      await screen.findByRole("heading", { name: "Preferences" })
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
    unmountList()

    // Saved ?section= links reach the page; unknown names reach the list.
    const team = renderSettings({ path: "/settings?section=team" })
    expect(await screen.findByText("sara")).toBeInTheDocument()
    expect(team.history.location.pathname).toBe("/settings/team")
    expect(team.history.location.search).toBe("")
    team.unmount()

    for (const path of ["/settings/bogus", "/settings?section=bogus"]) {
      const { history, unmount } = renderSettings({ path })
      expect(await settingsList()).toBeVisible()
      expect(history.location.pathname).toBe("/settings")
      unmount()
    }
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
                code?: string
                name?: string
                is_active?: boolean
                is_current?: boolean
              })
            : {}
        locations = locations.map((row) => ({
          ...row,
          code: row.id === id && body.code ? body.code : row.code,
          name: row.id === id && body.name ? body.name : row.name,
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
  it("saves a compatible general-retail profile and then follows newer saved features", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    const { queryClient } = renderSettings({ path: "/settings/capabilities" })

    expect(
      await screen.findByRole("heading", { name: "Features", level: 1 })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Edit capabilities" })
    ).toBeNull()
    await user.click(
      await screen.findByRole("radio", { name: /general retail/i })
    )
    // Without device tracking, trade-ins and warranties stay off.
    expect(screen.getByRole("switch", { name: /trade-ins/i })).not.toBeChecked()
    expect(
      screen.getByRole("switch", { name: /warranties/i })
    ).not.toBeChecked()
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
          table_service: false,
          rooms: false,
        },
      })
    )
    // A clean page hides the save bar.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save features" })).toBeNull()
    )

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

  it("applies, persists and resets appearance choices", async () => {
    mockSettingsApi()
    const user = userEvent.setup()
    renderSettings({ path: "/settings/appearance" })

    expect(
      await screen.findByRole("heading", { name: "Preferences" })
    ).toBeInTheDocument()
    // The page's own header: a 24px title and one line (owner decision,
    // 12 Dec 2026).
    expect(
      screen
        .getByRole("heading", { name: "Preferences" })
        .closest("[data-slot=settings-section-header]")
    ).toHaveTextContent("Only changes this browser for you.")
    expect(
      screen.getByRole("button", { name: "Reset defaults" })
    ).toBeDisabled()

    await user.click(screen.getByRole("radio", { name: /Dark/i }))
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ theme: "dark", language: "en" })

    const compact = screen.getByRole("radio", { name: "Compact" })
    expect(compact).not.toBeChecked()
    await user.click(compact)
    expect(compact).toBeChecked()
    expect(document.documentElement.dataset.density).toBe("compact")
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ density: "compact" })

    // An accent swaps the primary family through the root's data-accent.
    expect(screen.getByRole("radio", { name: "Cyan" })).toBeChecked()
    await user.click(screen.getByRole("radio", { name: "Violet" }))
    expect(document.documentElement.dataset.accent).toBe("violet")
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ accent: "violet" })

    // Text size has two steps: the 10px floor leaves no room for Small.
    await user.click(screen.getByRole("button", { name: "Large" }))
    expect(document.documentElement.dataset.textSize).toBe("larger")

    // Reset puts the page choices back but keeps the language.
    await user.click(screen.getByRole("button", { name: "Reset defaults" }))
    expect(screen.getByRole("radio", { name: /System/i })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(compact).not.toBeChecked()
    expect(document.documentElement.dataset.accent).toBe("cyan")
    expect(
      JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}")
    ).toMatchObject({
      theme: "system",
      accent: "cyan",
      density: "comfortable",
      textSize: "default",
      language: "en",
    })

    // Arrow keys move between theme choices.
    await user.click(screen.getByRole("radio", { name: /^Light/i }))
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("radio", { name: /Dark/i })).toBeChecked()
    expect(document.documentElement).toHaveClass("dark")
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("radio", { name: /System/i })).toBeChecked()
  })

  it("resets the sidebar's hidden rows from Sidebar and keeps pins", async () => {
    mockSettingsApi()
    const memoryKey = "kawave.nav-memory:u-owner:default"
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({
        pinned: [{ href: "/invoices", label: "Invoices", kind: "page" }],
        recent: [],
        hiddenRows: ["page:/quotes", "group:recent"],
        hiddenSell: ["cat-old"],
        closedGroups: ["recent"],
      })
    )
    const user = userEvent.setup()
    renderSettings({ path: "/settings/sidebar" })

    await user.click(
      await screen.findByRole("button", { name: "Reset sidebar" })
    )
    const saved = JSON.parse(
      window.localStorage.getItem(memoryKey) ?? "{}"
    ) as {
      pinned: unknown[]
      hiddenRows: string[]
      hiddenSell: string[]
      closedGroups: string[]
    }
    expect(saved.hiddenRows).toEqual([])
    expect(saved.hiddenSell).toEqual([])
    expect(saved.closedGroups).toEqual([])
    expect(saved.pinned).toHaveLength(1)
  })

  it("fails closed on a malformed settings response but keeps personal pages when the request fails", async () => {
    mockSettingsApi((url) => (url.endsWith("/api/settings") ? json([]) : null))
    const { unmount } = renderSettings()

    expect(
      await screen.findByText("Settings data is unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Some shop settings did not load/i)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    unmount()

    // Profile, Appearance and Printer do not depend on shop settings.
    authState.role = "cashier"
    mockSettingsApi((url) =>
      url.endsWith("/api/settings")
        ? json({ error: { message: "Service unavailable" } }, 500)
        : null
    )
    const user = userEvent.setup()
    renderSettings({ path: "/settings/profile" })

    expect(
      await screen.findByRole("heading", { name: "Profile" })
    ).toBeVisible()
    expect(screen.queryByText("Settings data is unavailable")).toBeNull()
    await openSection(user, "Preferences")
    expect(
      await screen.findByRole("heading", { name: "Preferences" })
    ).toBeInTheDocument()
    await openSection(user, "Printers & scanners")
    expect(
      await screen.findByRole("heading", { name: "Printers & scanners" })
    ).toBeInTheDocument()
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
      await screen.findByRole("heading", { name: "General", level: 1 })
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

    // Four staff fit at a glance, so search and filters stay out of the way.
    expect(screen.queryByRole("searchbox", { name: "Search staff" })).toBeNull()

    await openSection(user, "About & checks")
    expect(
      await screen.findByRole("heading", { name: "About & checks" })
    ).toBeVisible()
    expect(await screen.findByText("Tax")).toBeInTheDocument()
    expect(screen.queryByText("sara")).not.toBeInTheDocument()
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
      screen.getByRole("heading", { name: "General", level: 1 })
    ).toBeVisible()
    expect(allSettingsLink()).toBeInTheDocument()
    await openSection(user, "Team")
    await screen.findByText("No one here yet.")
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

  it("renames a location and changes its code in place", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (
        url.includes("/api/inventory/locations/") &&
        init?.method === "PATCH"
      ) {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings({ path: "/settings/locations" })

    await user.click(
      await screen.findByRole("button", { name: "Actions for Main shop" })
    )
    // The main location can't be deactivated; the menu item says why.
    expect(
      await screen.findByRole("menuitem", { name: /^Deactivate/ })
    ).toHaveAccessibleDescription("Make another location main first.")
    await user.click(screen.getByRole("menuitem", { name: "Edit" }))
    expect(screen.getByRole("button", { name: "Done" })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    const name = screen.getByRole("textbox", { name: "Location name" })
    await waitFor(() => expect(name).toHaveFocus())
    expect(name).toHaveValue("Main shop")

    await user.clear(name)
    await user.keyboard("{Enter}")
    expect(screen.getByText("Location name is required.")).toBeVisible()
    await user.type(name, "  West Bay  {Enter}")
    await waitFor(() => expect(patches).toEqual([{ name: "West Bay" }]))
    await waitFor(() => expect(name).toHaveValue("West Bay"))

    let code = screen.getByRole("textbox", { name: "Location code" })
    expect(code).toHaveValue("MAIN")
    await user.clear(code)
    // The same code in small letters is no change: no request is sent.
    await user.type(code, "main{Enter}")
    await waitFor(() => expect(code).toHaveValue("MAIN"))
    expect(patches).toEqual([{ name: "West Bay" }])
    code = screen.getByRole("textbox", { name: "Location code" })
    await user.clear(code)
    await user.type(code, "x{Enter}")
    expect(
      screen.getByText("Use 2 to 24 letters, numbers, or hyphens.")
    ).toBeVisible()
    await user.clear(code)
    await user.type(code, "west-bay{Enter}")
    await waitFor(() =>
      expect(patches).toEqual([{ name: "West Bay" }, { code: "WEST-BAY" }])
    )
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
      await screen.findByRole("button", { name: "Actions for Doha counter" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Make main location" })
    )

    await waitFor(() =>
      expect(queryClient.getQueryState(keys.reports.stock)?.isInvalidated).toBe(
        true
      )
    )
  })

  it("checks the shop name inline and leaves the card clean after the server trims it", async () => {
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
    // 41 Arabic presentation letters encode as 123 UTF-8 bytes.
    await user.type(name, "ﻡ".repeat(41))
    expect(
      screen.getByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(name).toHaveFocus()
    expect(patches).toEqual([])

    await user.clear(name)
    await user.type(name, " Doha ")
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(
      await screen.findByText(/Shop profile saved. New invoices, quotes/)
    ).toBeInTheDocument()
    expect(patches).toHaveLength(1)
    // The draft adopts the canonical trimmed value, so the card is clean
    // without waiting for the refetch.
    expect(screen.getByLabelText("Shop name")).toHaveValue("Doha")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  it("blocks invalid warranty days and saves a clean normalized duration", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings({ path: "/settings/warranty" })

    const days = await screen.findByLabelText("Default duration (days)")
    expect(screen.queryByRole("button", { name: "Edit policy" })).toBeNull()
    await user.clear(days)
    await user.type(days, "-1")
    expect(
      screen.getByText("Warranty duration must be a whole number of days.")
    ).toBeInTheDocument()

    await user.clear(days)
    await user.type(days, "060")
    await user.click(screen.getByRole("button", { name: "Save terms" }))

    await waitFor(() =>
      expect(patches).toContainEqual({ warranty_duration_days: 60 })
    )
    expect(
      await screen.findByText(/Warranty terms saved. New sales will use/)
    ).toBeInTheDocument()
    // The draft adopts the canonical numeric value ("60", not "060").
    expect(screen.getByLabelText("Default duration (days)")).toHaveValue("60")
    // A clean page hides the save bar.
    expect(screen.queryByRole("button", { name: "Save terms" })).toBeNull()
  })

  it("clears the default warranty days by sending null", async () => {
    const patches: unknown[] = []
    mockSettingsApi((url, init) => {
      if (url.endsWith("/api/settings") && init?.method === "PATCH") {
        patches.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
      }
      return null
    })
    const user = userEvent.setup()
    renderSettings({ path: "/settings/warranty" })

    const days = await screen.findByLabelText("Default duration (days)")
    expect(days).toHaveValue("30")
    await user.clear(days)
    await user.click(screen.getByRole("button", { name: "Save terms" }))

    await waitFor(() =>
      expect(patches).toContainEqual({ warranty_duration_days: null })
    )
    expect(
      await screen.findByText(/Warranty terms saved. New sales will use/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Default duration (days)")).toHaveValue("")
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
        "Sales, purchases, payments and reports. No settings or team."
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
        job: "accountant",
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
        "Sells, takes payments and sends quotes. No costs or books."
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
          job: "accountant",
        },
        {
          username: "second_cashier",
          password: "fictional-password-2026",
          role: "cashier",
          job: "cashier",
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
        "Preferences",
        "Notifications",
        "Sign-in & security",
        "Printers & scanners",
        "Sidebar",
        "About & checks",
      ])
    )
    expect(within(list).queryByRole("link", { name: "Team" })).toBeNull()
    expect(within(list).queryByRole("link", { name: "General" })).toBeNull()
    expect(within(list).queryByRole("link", { name: "Warranty" })).toBeNull()
    expect(within(list).queryByRole("link", { name: "Features" })).toBeNull()
    expect(
      within(list).queryByRole("link", { name: "Setup checklist" })
    ).toBeNull()
    expect(urls.some((url) => url.endsWith("/api/users"))).toBe(false)
  })
})

describe("Settings visibility and guards", () => {
  it("lists locations without Add location when stock changes are turned off", async () => {
    authState.role = "accountant"
    authState.capabilities = ["catalog_write"]
    mockSettingsApi()
    renderSettings({ path: "/settings/locations" })
    expect(
      await screen.findByRole("heading", { name: "Locations" })
    ).toBeVisible()
    expect(await screen.findAllByText("Main shop")).not.toHaveLength(0)
    expect(screen.queryByRole("button", { name: "Add location" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Actions for Main shop" })
    ).toBeNull()
  })

  it("shows accountants the books sections they can change", async () => {
    authState.role = "accountant"
    mockSettingsApi()
    const user = userEvent.setup()
    const { history } = renderSettings({ path: "/settings" })

    const list = await settingsList()
    await waitFor(() => {
      expect(sectionLinkNames(list)).toEqual([
        "Profile",
        "Preferences",
        "Notifications",
        "Sign-in & security",
        "Locations",
        "Invoices & quotes",
        "Printers & scanners",
        "Sidebar",
        "Warranty",
        "Activity log",
        "About & checks",
      ])
    })
    await user.click(within(list).getByRole("link", { name: "Warranty" }))
    expect(
      await screen.findByRole("heading", { name: "Warranty" })
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/warranty")
    expect(
      await screen.findByLabelText("Default duration (days)")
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

  it("asks before leaving a dirty page by link, palette or route, keeps the edit on cancel and drops it on discard", async () => {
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

    const name = await screen.findByLabelText("Shop name")
    await user.type(name, " (Doha)")
    await user.click(allSettingsLink())

    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(history.location.pathname).toBe("/settings/shop")
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(history.location.pathname).toBe("/settings/shop")
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS (Doha)")
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()

    // The command palette is guarded before Settings unmounts.
    act(() => requestPaletteOpen())
    await user.click(await screen.findByRole("option", { name: /New invoice/ }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Keep editing" })
    )
    expect(history.location.pathname).toBe("/settings/shop")
    expect(screen.getByLabelText("Shop name")).toHaveValue("Khanect POS (Doha)")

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
    await openSection(user, "General")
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
    history: ReturnType<typeof renderGuardedSettings>["history"]
  ) {
    const reason = screen.getByText(/Finish this team change, or try it again/)
    expect(reason).toBeVisible()
    expect(reason).toHaveAttribute("id", "settings-team-lock-reason")
    const toastError = vi.spyOn(toast, "error")
    try {
      await user.click(allSettingsLink())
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

  it("guards page changes and All settings with retained dirty proposal and explicit Keep or Discard", async () => {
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
    // All settings asks the same way and returns focus on Keep.
    await user.click(allSettingsLink())
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard team changes?",
        })
      ).getByRole("button", { name: "Keep editing" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    await waitFor(() => expect(allSettingsLink()).toHaveFocus())
    expect(history.location.pathname).toBe("/settings/team")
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

  it("an unknown-outcome command blocks page navigation without abandoning the original request", async () => {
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
    await act(async () =>
      state.gates[0].reject(new TypeError("lost after dispatch"))
    )
    await screen.findByText(/Trying again sends the same change once/)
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
      expect(screen.getByRole("radio", { name: "Accountant" })).toHaveAttribute(
        "aria-disabled",
        "true"
      )
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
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
    expect(
      await screen.findByText(
        "Access updated. That person is logged out everywhere."
      )
    ).toBeVisible()
    expect(history.location.pathname).toBe("/settings/team")
  })

  it("All settings keeps a pending Team command on the page until it finishes", async () => {
    authState.managed = true
    const state = teamLedger()
    const user = userEvent.setup()
    const { history } = renderGuardedSettings()
    await editManagedMember(user)
    const form = screen.getByRole("form", {
      name: "Change role for member@example.test",
    })
    await user.click(screen.getByRole("button", { name: "Change role" }))
    await waitFor(() => expect(state.writes).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    await attemptLeavingTeam(user, history)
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
  })

  it("stale All settings and Close clicks cannot escape a same-render Team dispatch", async () => {
    authState.managed = true
    const state = teamLedger()
    const user = userEvent.setup()
    const { history } = renderGuardedSettings()
    await editManagedMember(user)
    const confirmButton = screen.getByRole("button", {
      name: "Change role",
    })
    const localClose = screen.getByRole("button", { name: "Cancel" })
    const backLink = allSettingsLink()
    act(() => {
      fireEvent.click(confirmButton)
      fireEvent.click(confirmButton)
      fireEvent.click(backLink)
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
      screen.queryByRole("heading", { name: "Preferences" })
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
  })

  it("retires business-A unknown command despite local guards and ignores its late success while B remains pending", async () => {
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
        json({
          ...memberA,
          role: "accountant",
          status: "active",
          membership_version: 8,
        })
      )
    )
    expect(history.location.pathname).toBe("/settings/team")
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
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
  })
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
    // Reload team sits in the header's More menu, under the review sheet.
    fireEvent.click(screen.getByRole("button", { name: "More", hidden: true }))
    const staleReload = await screen.findByRole("menuitem", {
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
