import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test"

import { businessTypesFixture } from "@/test/shop-settings-fixtures"
import { ThemeProvider } from "@/components/theme-provider"
import { loadMessages } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import type { AuthUser } from "@/lib/types"
import type { RouterContext } from "@/routes/__root"
import { onboardingSearch, Route as OnboardingRoute } from "@/routes/onboarding"

import {
  markOnboardingCompletedInTab,
  resetOnboardingCompletionForTests,
  settleOnboardingCompletion,
} from "./onboarding-access"
import { OnboardingWizard } from "./onboarding-wizard"

const authState = vi.hoisted(() => ({
  role: "owner" as "owner" | "accountant" | "cashier",
  managed: true,
  complete: false,
  displayName: "Al Noor" as string | null,
  identity: undefined as
    | undefined
    | { kind: "managed"; email: string; display_name: string | null },
  refreshSession: vi.fn(async () => null),
  logout: vi.fn(async () => undefined),
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: {
      id: "u1",
      username: "owner@example.test",
      role: authState.role,
      current_business: {
        business_id: "b1",
        display_name: authState.displayName,
      },
      identity: authState.identity,
      onboarding: {
        managed: authState.managed,
        complete: authState.complete,
      },
    },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    refreshSession: () => authState.refreshSession(),
    logout: () => authState.logout(),
  }),
}))

afterEach(() => {
  authState.role = "owner"
  authState.managed = true
  authState.complete = false
  authState.displayName = "Al Noor"
  authState.identity = undefined
  authState.refreshSession.mockClear()
  authState.logout.mockClear()
  resetOnboardingCompletionForTests()
  sessionRuntime.adopt(null, true)
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

type Settings = {
  shop_name: string
  business_profile: "electronics" | "general_retail" | "restaurant"
  capabilities: {
    device_identity: boolean
    trade_ins: boolean
    warranties: boolean
    immediate_services: boolean
    delivery: boolean
    table_service: boolean
  }
  business_address: string | null
  business_phone: string | null
  business_email: string | null
  document_template_default: "simple" | "detailed"
  document_paper_default: "a4" | "a5" | "thermal"
  configuration_version: number
  onboarding_completed_at: string | null
}

const ELECTRONICS_FEATURES = {
  device_identity: true,
  trade_ins: true,
  warranties: true,
  immediate_services: true,
  delivery: false,
  table_service: false,
  rooms: false,
}
const GENERAL_RETAIL_FEATURES = {
  device_identity: false,
  trade_ins: false,
  warranties: false,
  immediate_services: true,
  delivery: false,
  table_service: false,
  rooms: false,
}

// The shop types and features use the Settings words, as on the page.
beforeAll(() => loadMessages("settings", "en"))

function configuration(settings: Partial<Settings> = {}) {
  return {
    business_id: "b1",
    business_types: businessTypesFixture,
    settings: {
      shop_name: "Khanect shop",
      business_profile: "electronics" as const,
      capabilities: ELECTRONICS_FEATURES,
      business_address: null,
      business_phone: null,
      business_email: null,
      document_template_default: "simple" as const,
      document_paper_default: "a4" as const,
      configuration_version: 3,
      onboarding_completed_at: null,
      ...settings,
    },
  }
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status })
}

function requestUrl(input: RequestInfo) {
  return typeof input === "string" ? input : input.url
}

function settingsOf(body: unknown) {
  if (!body || typeof body !== "object" || !("settings" in body))
    throw new Error("Expected settings on the saved request.")
  const settings = body.settings
  if (!settings || typeof settings !== "object")
    throw new Error("Expected settings on the saved request.")
  return settings
}

function sessionPayload(complete: boolean) {
  return {
    id: "u1",
    username: "owner@example.test",
    role: "owner",
    current_business: { business_id: "b1", display_name: "Al Noor" },
    onboarding: { managed: true, complete },
  }
}

function installFetch(
  settings?: Partial<Settings>,
  options?: { sessionComplete?: boolean }
) {
  let current = configuration(settings)
  const calls: { method: string; path: string; body: unknown }[] = []
  let conflicts = 0
  let sessionComplete = options?.sessionComplete ?? false
  let sessionGate: Promise<void> | null = null
  const scripted: Array<() => Response | Promise<Response>> = []
  const profileScripted: Array<() => Response> = []
  const fetch = vi.fn(async (input: RequestInfo, init?: RequestInit) => {
    const path = requestUrl(input)
    const method = init?.method ?? "GET"
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as { settings?: Partial<Settings> })
        : null
    calls.push({ method, path, body })
    if (path.includes("/api/auth/me")) {
      if (sessionGate) await sessionGate
      if (sessionComplete) authState.complete = true
      return json(sessionPayload(sessionComplete))
    }
    if (method === "PATCH" && path.endsWith("/api/auth/profile"))
      return (
        profileScripted.shift()?.() ?? json(sessionPayload(sessionComplete))
      )
    if (method === "GET") return json(current)
    if (path.endsWith("/complete") || method === "PUT") {
      const script = scripted.shift()
      if (script) return script()
      if (conflicts > 0) {
        conflicts -= 1
        return json(
          { error: { code: "version_conflict", message: "changed" } },
          409
        )
      }
      if (path.endsWith("/complete")) sessionComplete = true
      current = {
        ...current,
        settings: {
          ...current.settings,
          ...body?.settings,
          configuration_version: current.settings.configuration_version + 1,
        },
      }
      return json(current)
    }
    return json({ error: { code: "not_found", message: path } }, 404)
  })
  vi.stubGlobal("fetch", fetch)
  return {
    calls,
    conflictOnce() {
      conflicts += 1
    },
    failNext(respond: () => Response | Promise<Response>) {
      scripted.push(respond)
    },
    failNextProfile(respond: () => Response) {
      profileScripted.push(respond)
    },
    /** Holds the next session read. The initial route guard can finish first. */
    holdNextSession() {
      let release: () => void = () => undefined
      sessionGate = new Promise((resolve) => {
        release = () => {
          sessionGate = null
          resolve()
        }
      })
      return release
    },
    update(next: Partial<Settings>) {
      current = {
        ...current,
        settings: { ...current.settings, ...next },
      }
    },
  }
}

function savedBodies(calls: { method: string; path: string; body: unknown }[]) {
  return calls.filter((call) => call.method !== "GET")
}

function renderWizard(
  search = "",
  options?: {
    guard?: boolean
    authClient?: QueryClient
    workspace?: QueryClient
    page?: boolean
  }
) {
  const workspace =
    options?.workspace ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  const authClient = options?.authClient ?? workspace
  const root = createRootRouteWithContext<RouterContext>()({
    component: () => (
      <QueryClientProvider client={workspace}>
        {options?.page ? (
          <ThemeProvider>
            <Outlet />
          </ThemeProvider>
        ) : (
          <Outlet />
        )}
      </QueryClientProvider>
    ),
  })
  const page = OnboardingRoute.options.component
  const onboarding = createRoute({
    getParentRoute: () => root,
    path: "/onboarding",
    validateSearch: onboardingSearch,
    beforeLoad: options?.guard ? OnboardingRoute.options.beforeLoad : undefined,
    component: options?.page ? (page ?? (() => null)) : OnboardingWizard,
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <p>Home</p>,
  })
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    component: () => <p>Login</p>,
  })
  const yourShops = createRoute({
    getParentRoute: () => root,
    path: "/your-shops",
    component: () => <p>Shops list</p>,
  })
  const history = createMemoryHistory({
    initialEntries: [`/onboarding${search}`],
  })
  const router = createRouter({
    routeTree: root.addChildren([onboarding, home, login, yourShops]),
    history,
    context: {
      queryClient: workspace,
      authQueryClient: authClient,
      authUser: null,
    },
  })
  render(<RouterProvider router={router} />)
  return { router, history, workspace, authClient }
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRouteWithContext<RouterContext>()({
    component: () => (
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <Outlet />
        </ThemeProvider>
      </QueryClientProvider>
    ),
  })
  const page = OnboardingRoute.options.component
  const onboarding = createRoute({
    getParentRoute: () => root,
    path: "/onboarding",
    validateSearch: onboardingSearch,
    component: page ?? (() => null),
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <p>Home</p>,
  })
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    component: () => <p>Login</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([onboarding, home, login]),
    history: createMemoryHistory({ initialEntries: ["/onboarding"] }),
    context: {
      queryClient: client,
      authQueryClient: client,
      authUser: null,
    },
  })
  render(<RouterProvider router={router} />)
}

function commandOf(body: unknown) {
  if (!body || typeof body !== "object" || !("idempotency_key" in body))
    throw new Error("Expected an onboarding command.")
  return body as {
    idempotency_key: string
    expected_version: number
    settings: unknown
  }
}

const NAME_REFUSED = "Use a shorter name."

describe("OnboardingWizard", () => {
  it("keeps the step in the url, replacing a missing or unmet step and pushing Continue and Back", async () => {
    installFetch()
    const user = userEvent.setup()
    const { router, history } = renderWizard()
    expect(
      await screen.findByRole("heading", { name: "Your shop" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ step: 1 })
    )
    expect(history.length).toBe(1)

    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: /^Electronics/ })).toBeChecked()
    expect(router.state.location.search).toEqual({ step: 2 })
    expect(history.length).toBe(2)

    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ step: 3 })
    expect(history.length).toBe(3)

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ step: 2 })
    expect(history.length).toBe(4)

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "Your shop" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ step: 1 })
    expect(history.length).toBe(5)
    cleanup()

    // A deep link past an unmet step, or to Done before this visit
    // completes, is replaced by the step that is due.
    const deepLinks: [Partial<Settings> | undefined, string, number, string][] =
      [
        [
          {
            shop_name: "Already named",
            business_profile: "pending" as "electronics",
          },
          "?step=4",
          2,
          "What is your business?",
        ],
        [undefined, "?step=5", 4, "Invoice style"],
      ]
    for (const [settings, search, due, heading] of deepLinks) {
      const api = installFetch(settings)
      const deep = renderWizard(search)
      expect(
        await screen.findByRole("heading", { name: heading })
      ).toBeInTheDocument()
      await waitFor(() =>
        expect(deep.router.state.location.search).toEqual({ step: due })
      )
      expect(deep.history.length).toBe(1)
      expect(savedBodies(api.calls)).toEqual([])
      cleanup()
    }
  })

  it("asks for your name, saves it before the shop and rereads the session", async () => {
    authState.identity = {
      kind: "managed",
      email: "owner@example.test",
      display_name: null,
    }
    // Signed in already, so rereading the session keeps the wizard as it is.
    sessionRuntime.adopt(sessionPayload(false) as AuthUser, true)
    const api = installFetch()
    renderWizard()
    const user = userEvent.setup()
    await screen.findByRole("textbox", { name: "Shop name" })
    expect(screen.queryByText("Enter your name.")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.click(screen.getByRole("textbox", { name: "Your name" }))
    await user.tab()
    expect(screen.getByText("Enter your name.")).toBeInTheDocument()
    // A shop starts in Qatar; the currency follows the country.
    expect(screen.getByRole("combobox", { name: "Country" })).toHaveValue(
      "Qatar"
    )
    expect(screen.getByLabelText("Currency")).toHaveDisplayValue(
      /^Qatari riyal \(QAR\)$/i
    )
    expect(screen.queryByLabelText("Time zone")).not.toBeInTheDocument()

    await user.type(
      screen.getByRole("textbox", { name: "Your name" }),
      "Mariam Owner"
    )
    const sessionReads = () =>
      api.calls.filter((call) => call.path.includes("/api/auth/me")).length
    const readsBefore = sessionReads()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    const saves = savedBodies(api.calls)
    expect(saves.map((call) => `${call.method} ${call.path}`)).toEqual([
      "PATCH /api/auth/profile",
      "PUT /api/business/onboarding",
    ])
    expect(saves[0].body).toEqual({ display_name: "Mariam Owner" })
    expect(settingsOf(saves[1].body)).toEqual({
      shop_name: "Al Noor",
      country_code: "QA",
      time_zone: "Asia/Qatar",
    })
    // The shell shows the new name: the session is read again.
    await waitFor(() => expect(sessionReads()).toBeGreaterThan(readsBefore))
  })

  it("leads Back from the first step to Your shops for a managed sign-in only", async () => {
    installFetch()
    renderWizard()
    await screen.findByRole("heading", { name: "Your shop" })
    expect(screen.queryByRole("button", { name: "Your shops" })).toBeNull()
    cleanup()

    authState.identity = {
      kind: "managed",
      email: "owner@example.test",
      display_name: "Mariam Owner",
    }
    sessionRuntime.adopt(sessionPayload(false) as AuthUser, true)
    const api = installFetch()
    const { router } = renderWizard()
    await userEvent.click(
      await screen.findByRole("button", { name: "Your shops" })
    )
    expect(await screen.findByText("Shops list")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/your-shops")
    expect(savedBodies(api.calls)).toEqual([])
  })

  it("shows a refused name under Your name and never treats it as a shop conflict", async () => {
    authState.identity = {
      kind: "managed",
      email: "owner@example.test",
      display_name: null,
    }
    // Signed in already, so rereading the session keeps the wizard as it is.
    sessionRuntime.adopt(sessionPayload(false) as AuthUser, true)
    const api = installFetch()
    api.failNextProfile(() =>
      json(
        {
          error: {
            code: "validation_failed",
            message: "Check the details.",
            field_errors: { display_name: NAME_REFUSED },
          },
        },
        400
      )
    )
    api.failNextProfile(() =>
      json({ error: { code: "version_conflict", message: "changed" } }, 409)
    )
    renderWizard()
    const user = userEvent.setup()
    await user.type(
      await screen.findByRole("textbox", { name: "Your name" }),
      "Mariam Owner"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText(NAME_REFUSED)).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Your name" })).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(screen.queryByText("Could not save")).not.toBeInTheDocument()
    const sent = () =>
      savedBodies(api.calls).map((call) => `${call.method} ${call.path}`)
    expect(sent()).toEqual(["PATCH /api/auth/profile"])

    // A 409 from the profile is not the shop's saved-version conflict.
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("Could not save")).toBeInTheDocument()
    expect(screen.queryByText("Saved details changed")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reload latest" })
    ).not.toBeInTheDocument()
    expect(sent()).toEqual([
      "PATCH /api/auth/profile",
      "PATCH /api/auth/profile",
    ])

    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    expect(sent()).toEqual([
      "PATCH /api/auth/profile",
      "PATCH /api/auth/profile",
      "PATCH /api/auth/profile",
      "PUT /api/business/onboarding",
    ])
    expect(commandOf(savedBodies(api.calls)[3]?.body)).toMatchObject({
      expected_version: 3,
      settings: { shop_name: "Al Noor" },
    })
  })

  it("skips contact details without saving them, and skips a saved contact on its own", async () => {
    const user = userEvent.setup()
    const empty = installFetch()
    renderWizard("?step=3")
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Skip for now" }))
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(savedBodies(empty.calls)).toEqual([])
    cleanup()

    const saved = installFetch({ business_phone: "555" })
    const { router } = renderWizard("?step=3")
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(savedBodies(saved.calls)).toEqual([])
    expect(router.state.location.search).toEqual({ step: 4 })
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Shop phone (optional)")).toHaveValue("555")
  })

  it("sends complete only from the documents step and only that step's fields", async () => {
    const api = installFetch()
    const { router } = renderWizard()
    const user = userEvent.setup()
    const shop = await screen.findByRole("textbox", { name: "Shop name" })
    await user.clear(shop)
    await user.type(shop, "Al Noor Electronics")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /^General retail/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Shop phone (optional)"), "5550100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "Simple receipt" })).toBeChecked()
    expect(screen.getByRole("radio", { name: "A4" })).toBeChecked()
    await user.click(screen.getByRole("radio", { name: "A5" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    // Completing refreshes the session. This harness starts signed out, so the
    // new session reloads the wizard once before the Done step settles.
    await waitFor(() =>
      expect(
        api.calls.filter(
          (call) =>
            call.method === "GET" && call.path === "/api/business/onboarding"
        )
      ).toHaveLength(2)
    )
    expect(
      await screen.findByRole("region", { name: "Next steps" })
    ).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Done" })).toBeInTheDocument()
    const writes = savedBodies(api.calls)
    expect(writes.map((call) => [call.method, call.path])).toEqual([
      ["PUT", "/api/business/onboarding"],
      ["PUT", "/api/business/onboarding"],
      ["PUT", "/api/business/onboarding"],
      ["POST", "/api/business/onboarding/complete"],
    ])
    expect(writes[0]?.body).toMatchObject({
      expected_version: 3,
      settings: { shop_name: "Al Noor Electronics" },
    })
    expect(settingsOf(writes[0]?.body)).toEqual({
      shop_name: "Al Noor Electronics",
      country_code: "QA",
      time_zone: "Asia/Qatar",
    })
    expect(writes[1]?.body).toMatchObject({
      expected_version: 4,
      settings: {
        business_profile: "general_retail",
        capabilities: GENERAL_RETAIL_FEATURES,
      },
    })
    expect(Object.keys(settingsOf(writes[1]?.body))).toEqual([
      "business_profile",
      "capabilities",
    ])
    expect(writes[2]?.body).toMatchObject({
      expected_version: 5,
      settings: {
        business_address: "",
        business_phone: "5550100",
        business_email: "",
      },
    })
    expect(Object.keys(settingsOf(writes[2]?.body)).sort()).toEqual([
      "business_address",
      "business_email",
      "business_phone",
    ])
    // Only finishing carries the starter parts; this type has none.
    expect(writes.map((call) => call.body)).toEqual([
      expect.not.objectContaining({ starter: expect.anything() }),
      expect.not.objectContaining({ starter: expect.anything() }),
      expect.not.objectContaining({ starter: expect.anything() }),
      expect.objectContaining({ starter: [] }),
    ])
    expect(writes[3]?.body).toMatchObject({
      expected_version: 6,
      settings: {
        document_template_default: "simple",
        document_paper_default: "a5",
      },
    })
    expect(Object.keys(settingsOf(writes[3]?.body)).sort()).toEqual([
      "document_paper_default",
      "document_template_default",
    ])
    expect(
      writes.every(
        (call) =>
          typeof (call.body as { idempotency_key: string }).idempotency_key ===
          "string"
      )
    ).toBe(true)
    await user.click(screen.getByRole("link", { name: "Go to Home" }))
    expect(await screen.findByText("Home")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/")
  })

  it("offers what the shop type starts with, remembers a refused part and sends only the kept parts at the end", async () => {
    installFetch()
    renderWizard("?step=2")
    const user = userEvent.setup()
    // Each type offers its own start; general retail has none.
    expect(
      await screen.findByRole("switch", { name: "Categories" })
    ).toBeChecked()
    expect(screen.getByText("Phones, Accessories")).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /^General retail/ }))
    expect(screen.queryByText("Ready to start")).toBeNull()
    expect(
      screen.getByRole("switch", { name: "Track phones by IMEI" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /^Restaurant/ }))
    expect(screen.getByText("1 to 8")).toBeInTheDocument()
    // A switch the type fixes is not offered.
    expect(
      screen.queryByRole("switch", { name: "Track phones by IMEI" })
    ).toBeNull()
    await user.click(screen.getByRole("switch", { name: "Categories" }))
    // Without table service there are no tables to add.
    const tableService = screen.getByRole("switch", {
      name: "Tables and kitchen tickets",
    })
    await user.click(tableService)
    expect(screen.queryByRole("switch", { name: "Tables" })).toBeNull()
    await user.click(tableService)
    expect(screen.getByRole("switch", { name: "Tables" })).toBeChecked()
    cleanup()

    // After a refresh on the last step, the refused part stays refused.
    const api = installFetch({
      shop_name: "Al Noor Grill",
      business_profile: "restaurant",
      capabilities: { ...GENERAL_RETAIL_FEATURES, table_service: true },
    })
    renderWizard("?step=4")
    await screen.findByRole("heading", { name: "Invoice style" })
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByRole("heading", { name: "Done" })
    const [complete] = savedBodies(api.calls)
    expect(complete?.path).toBe("/api/business/onboarding/complete")
    expect(complete?.body).toMatchObject({ starter: ["tables"] })
    expect(window.sessionStorage).toHaveLength(0)
  })

  it("asks a hotel what a night costs, in its own currency, and sends it at the end", async () => {
    const hotel = {
      shop_name: "Al Noor Rooms",
      business_profile: "hotel",
      capabilities: { ...GENERAL_RETAIL_FEATURES, rooms: true },
      base_currency: "KWD",
      money_scale: 3,
    } as unknown as Partial<Settings>
    installFetch(hotel)
    renderWizard("?step=2")
    const user = userEvent.setup()
    const price = await screen.findByLabelText(
      "Price per night in KWD (optional)"
    )
    const next = screen.getByRole("button", { name: "Continue" })
    expect(next).toBeEnabled()
    await user.type(price, "0")
    expect(
      screen.getByText("Enter a price above 0, with up to 3 decimals.")
    ).toBeInTheDocument()
    expect(next).toBeDisabled()
    // Without rooms to add there is nothing to ask.
    const rooms = screen.getByRole("switch", { name: "Rooms" })
    await user.click(rooms)
    expect(screen.queryByLabelText(/^Price per night/)).toBeNull()
    expect(next).toBeEnabled()
    await user.click(rooms)
    await user.clear(screen.getByLabelText(/^Price per night/))
    await user.type(screen.getByLabelText(/^Price per night/), "35.125")
    expect(next).toBeEnabled()
    cleanup()

    // A refresh keeps it, and finishing sends it.
    const api = installFetch(hotel)
    renderWizard("?step=4")
    await screen.findByRole("heading", { name: "Invoice style" })
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByRole("heading", { name: "Done" })
    expect(savedBodies(api.calls)[0]?.body).toMatchObject({
      starter: ["sections", "rooms"],
      starter_room_price: "35.125",
    })
  })

  it("chooses the country from the list, asks for a zone only where there are several, and saves both", async () => {
    const api = installFetch({ shop_name: "Al Noor" })
    renderWizard()
    const user = userEvent.setup()
    const country = await screen.findByRole("combobox", { name: "Country" })
    await user.clear(country)
    await user.type(country, "united st")
    await user.click(
      await screen.findByRole("option", { name: /^United States\s*USD$/ })
    )
    expect(country).toHaveValue("United States")
    expect(screen.getByLabelText("Currency")).toHaveDisplayValue(/\(USD\)$/)
    const zone = screen.getByRole("combobox", { name: "Time zone" })
    if (!/America\//.test(Intl.DateTimeFormat().resolvedOptions().timeZone)) {
      // A device outside the US has no zone to offer, so one must be chosen.
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    }
    await user.click(zone)
    await user.click(
      await screen.findByRole("option", { name: /^Chicago \(UTC−[56]\)$/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    expect(settingsOf(savedBodies(api.calls)[0]?.body)).toEqual({
      shop_name: "Al Noor",
      country_code: "US",
      time_zone: "America/Chicago",
    })
  })

  it("keeps the proposed shop name when the saved version conflicts", async () => {
    const api = installFetch()
    api.conflictOnce()
    renderWizard()
    const user = userEvent.setup()
    const input = await screen.findByRole("textbox", { name: "Shop name" })
    await user.clear(input)
    await user.type(input, "Proposed Shop")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("button", {
        name: "Reload latest",
      })
    ).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Shop name" })).toHaveValue(
      "Proposed Shop"
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    api.update({ shop_name: "Server Shop", configuration_version: 9 })
    await user.click(screen.getByRole("button", { name: "Reload latest" }))
    expect(
      await screen.findByText("Currently saved: Server Shop")
    ).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Shop name" })).toHaveValue(
      "Proposed Shop"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    const puts = savedBodies(api.calls).filter((call) => call.method === "PUT")
    expect(puts).toHaveLength(2)
    expect(puts[1]?.body).toMatchObject({
      expected_version: 9,
      settings: { shop_name: "Proposed Shop" },
    })
  })

  it("retries an unconfirmed save with the same command, and applies the recovered save to its step only", async () => {
    const api = installFetch()
    // Saved, but the answer is empty, unreadable or not JSON; then a
    // rejection; then the recovered save, which also carries other fields.
    api.failNext(() => new Response(null, { status: 200 }))
    api.failNext(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error("body read failed"))
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
    )
    api.failNext(
      () =>
        new Response("not-json", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
    api.failNext(() =>
      json({ error: { code: "validation_failed", message: "no" } }, 400)
    )
    api.failNext(() =>
      json({
        ...configuration(),
        settings: {
          ...configuration().settings,
          shop_name: "Overwritten",
          business_profile: "general_retail",
          capabilities: GENERAL_RETAIL_FEATURES,
          configuration_version: 4,
        },
      })
    )
    const { router } = renderWizard("?step=2")
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("radio", { name: /^General retail/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("button", { name: "Retry saving setup" })
    ).toBeInTheDocument()
    await waitFor(() => expect(savedBodies(api.calls)).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(router.state.location.search).toEqual({ step: 2 })
    for (const sent of [2, 3, 4]) {
      await user.click(
        screen.getByRole("button", { name: "Retry saving setup" })
      )
      await waitFor(() => expect(savedBodies(api.calls)).toHaveLength(sent))
      expect(
        screen.getByRole("button", { name: "Retry saving setup" })
      ).toBeEnabled()
    }
    await user.click(screen.getByRole("button", { name: "Retry saving setup" }))
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    const puts = savedBodies(api.calls)
    expect(puts).toHaveLength(5)
    for (const put of puts)
      expect(commandOf(put.body)).toEqual(commandOf(puts[0]?.body))
    expect(commandOf(puts[0]?.body).settings).toEqual({
      business_profile: "general_retail",
      capabilities: GENERAL_RETAIL_FEATURES,
    })
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("radio", { name: /^General retail/ })).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("textbox", { name: "Shop name" })).toHaveValue(
      "Al Noor"
    )
  })

  it("releases a definite validation failure so the corrected save uses a new key", async () => {
    const api = installFetch()
    api.failNext(() =>
      json({ error: { code: "validation_failed", message: "no" } }, 400)
    )
    renderWizard()
    const user = userEvent.setup()
    const shop = await screen.findByRole("textbox", { name: "Shop name" })
    await user.clear(shop)
    await user.type(shop, "Valid Shop")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("Could not save")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Retry saving setup" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What is your business?" })
    ).toBeInTheDocument()
    const puts = savedBodies(api.calls)
    expect(commandOf(puts[0]?.body).idempotency_key).not.toBe(
      commandOf(puts[1]?.body).idempotency_key
    )
  })

  it("blocks Back and Skip while a conflict on that step is unresolved", async () => {
    const api = installFetch()
    api.conflictOnce()
    const { router } = renderWizard("?step=3")
    const user = userEvent.setup()
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Shop phone (optional)"), "5550100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("button", { name: "Reload latest" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(router.state.location.search).toEqual({ step: 3 })
    expect(savedBodies(api.calls)).toHaveLength(1)
    expect(screen.getByLabelText("Shop phone (optional)")).toHaveValue(
      "5550100"
    )
  })

  it("shows Done only after the auth client session refresh, and sends a completed owner Home", async () => {
    const api = installFetch()
    const authClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const workspace = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { router } = renderWizard("?step=4", {
      guard: true,
      page: true,
      authClient,
      workspace,
    })
    const user = userEvent.setup()
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    const release = api.holdNextSession()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => {
      expect(
        api.calls.filter((call) => call.path.includes("/api/auth/me")).length
      ).toBeGreaterThan(1)
    })
    expect(
      screen.queryByRole("heading", { name: "Done" })
    ).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/onboarding")
    release()
    expect(
      await screen.findByRole("heading", { name: "Done" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Go to Home" })).toBeInTheDocument()
    expect(screen.queryByText("Existing installation")).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/onboarding")
    expect(router.state.location.search).toEqual({ step: 5 })
    expect(authClient.getQueryData(keys.me)).toMatchObject({
      onboarding: { complete: true },
    })
    expect(workspace.getQueryData(keys.me)).toBeUndefined()
    expect(authState.refreshSession).not.toHaveBeenCalled()
    await user.click(screen.getByRole("link", { name: "Go to Home" }))
    expect(await screen.findByText("Home")).toBeInTheDocument()
    await router.navigate({ to: "/onboarding", search: { step: 5 } })
    expect(await screen.findByText("Home")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Done" })
    ).not.toBeInTheDocument()
    cleanup()

    // A fresh visit from a completed owner goes Home before Done.
    installFetch(undefined, { sessionComplete: true })
    renderWizard("", { guard: true, page: true })
    expect(await screen.findByText("Home")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Done" })
    ).not.toBeInTheDocument()
  })

  it("does not show Done for another business after this tab completed setup", async () => {
    const other = {
      id: "u2",
      username: "other",
      role: "owner" as const,
      current_business: { business_id: "b2", display_name: "Other" },
      onboarding: { managed: true, complete: true },
    }
    sessionRuntime.adopt(other, true)
    markOnboardingCompletedInTab(other)
    settleOnboardingCompletion()
    sessionRuntime.adopt(
      {
        id: "u1",
        username: "owner@example.test",
        role: "owner",
        current_business: { business_id: "b1", display_name: "Al Noor" },
        onboarding: { managed: true, complete: false },
      },
      true
    )
    installFetch()
    renderWizard("?step=5")
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Done" })
    ).not.toBeInTheDocument()
  })

  it("shows a locked shop location as a refusal, not a changed version", async () => {
    authState.identity = {
      kind: "managed",
      email: "owner@example.test",
      display_name: null,
    }
    sessionRuntime.adopt(sessionPayload(false) as AuthUser, true)
    const api = installFetch()
    api.failNext(() =>
      json(
        {
          error: {
            code: "currency_locked",
            message:
              "The country, time zone and currency cannot change after the first sale or purchase.",
          },
        },
        409
      )
    )
    renderWizard()
    const user = userEvent.setup()
    await user.type(
      await screen.findByRole("textbox", { name: "Your name" }),
      "Mariam Owner"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("Could not save")).toBeInTheDocument()
    expect(
      screen.getByText(/cannot change after the first sale or purchase/)
    ).toBeInTheDocument()
    expect(screen.queryByText("Saved details changed")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reload latest" })
    ).not.toBeInTheDocument()
  })

  it("removes the workspace escape until setup is complete and keeps it for a legacy owner", async () => {
    installFetch()
    renderPage()
    expect(
      await screen.findByRole("heading", { name: "Set up your shop" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Open workspace" })
    ).not.toBeInTheDocument()
    // Signing out stays possible while setup is the only page.
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }))
    expect(authState.logout).toHaveBeenCalledTimes(1)
    expect(await screen.findByText("Login")).toBeInTheDocument()
    cleanup()

    authState.managed = false
    renderPage()
    expect(
      await screen.findByRole("heading", { name: "Make Kawave yours" })
    ).toBeInTheDocument()
    expect(screen.getByText("Existing installation")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Open workspace" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Set up your shop" })
    ).not.toBeInTheDocument()
  })

  it("pictures the app with the shop name as it is typed, and counts the steps, without saving", async () => {
    const { calls } = installFetch()
    const user = userEvent.setup()
    renderPage()
    const shopName = await screen.findByLabelText("Shop name")
    const progress = await screen.findByRole("progressbar", {
      name: "Setup progress",
    })
    expect(progress).toHaveAttribute("aria-valuetext", "Step 1 of 5")
    // The picture shows from the lg breakpoint, so query it hidden or not.
    const picture = screen.getByRole("figure", {
      name: "Example of Kawave with your shop's name",
      hidden: true,
    })
    expect(await within(picture).findByText("Al Noor")).toBeInTheDocument()

    await user.clear(shopName)
    expect(await within(picture).findByText("Your shop")).toBeInTheDocument()
    await user.type(shopName, "Souq Mobiles")
    expect(await within(picture).findByText("Souq Mobiles")).toBeInTheDocument()
    expect(savedBodies(calls)).toHaveLength(0)

    await user.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByRole("heading", { name: "What is your business?" })
    expect(
      screen.getByRole("progressbar", { name: "Setup progress" })
    ).toHaveAttribute("aria-valuetext", "Step 2 of 5")
  })
})
