import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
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
}))

vi.mock("@/lib/auth", () => ({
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
    logout: vi.fn(),
    refreshSession: () => authState.refreshSession(),
  }),
}))

afterEach(() => {
  authState.role = "owner"
  authState.managed = true
  authState.complete = false
  authState.displayName = "Al Noor"
  authState.identity = undefined
  authState.refreshSession.mockClear()
  resetOnboardingCompletionForTests()
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
})

type Settings = {
  shop_name: string
  business_profile: "electronics" | "general_retail"
  business_address: string | null
  business_phone: string | null
  business_email: string | null
  document_template_default: "simple" | "detailed"
  document_paper_default: "a4" | "a5" | "thermal"
  configuration_version: number
  onboarding_completed_at: string | null
}

function configuration(settings: Partial<Settings> = {}) {
  return {
    business_id: "b1",
    settings: {
      shop_name: "Khanect shop",
      business_profile: "electronics" as const,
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
      return json(sessionPayload(sessionComplete))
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
        business_id: "b1",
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
  const history = createMemoryHistory({
    initialEntries: [`/onboarding${search}`],
  })
  const router = createRouter({
    routeTree: root.addChildren([onboarding, home, login]),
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

describe("OnboardingWizard", () => {
  it("keeps the step in the url when moving back", async () => {
    installFetch()
    const { router } = renderWizard("?step=2")
    expect(
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    expect(screen.getByText("Step 2 of 5")).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "Electronics" })).toBeChecked()
    await userEvent.setup().click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "Your shop" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ step: 1 })
  })

  it("normalises a missing step with replace, then pushes Continue and Back", async () => {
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
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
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
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ step: 2 })
    expect(history.length).toBe(4)

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "Your shop" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ step: 1 })
    expect(history.length).toBe(5)
  })

  it("replaces a deep link when step 2 is unmet", async () => {
    installFetch({
      shop_name: "Already named",
      business_profile: "pending" as "electronics",
    })
    const { router, history } = renderWizard("?step=4")
    expect(
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ step: 2 })
    )
    expect(history.length).toBe(1)
  })

  it("prefills the signup name and rejects a name over 120 bytes", async () => {
    installFetch()
    renderWizard()
    const input = await screen.findByRole("textbox", { name: "Shop name" })
    expect(input).toHaveValue("Al Noor")
    fireEvent.change(input, { target: { value: "a".repeat(121) } })
    expect(
      await screen.findByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    fireEvent.change(input, { target: { value: "   " } })
    expect(
      await screen.findByText("Shop name is required.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
  })

  it("asks for your name and location, and saves your name before the shop", async () => {
    authState.identity = {
      kind: "managed",
      email: "owner@example.test",
      display_name: null,
    }
    const api = installFetch()
    renderWizard()
    const user = userEvent.setup()
    await screen.findByRole("textbox", { name: "Shop name" })
    expect(screen.queryByText("Enter your name.")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.click(screen.getByRole("textbox", { name: "Your name" }))
    await user.tab()
    expect(screen.getByText("Enter your name.")).toBeInTheDocument()
    expect(screen.getByLabelText("Location")).toHaveTextContent("Qatar")
    expect(
      screen.getByText("Only Qatar for now.", { exact: false })
    ).toBeInTheDocument()
    // The currency is read-only text set by the location, not a field.
    expect(screen.getByText("Qatari Riyal (QAR)")).toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: "Currency" })
    ).not.toBeInTheDocument()

    await user.type(
      screen.getByRole("textbox", { name: "Your name" }),
      "Mariam Owner"
    )
    // Qatar is the only location setup offers until other currencies come.
    await user.click(screen.getByLabelText("Location"))
    const qatar = await screen.findByRole("option", { name: "Qatar" })
    expect(
      screen.queryByRole("option", { name: "India" })
    ).not.toBeInTheDocument()
    await user.click(qatar)
    expect(screen.getByText("Qatari Riyal (QAR)")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    const saves = savedBodies(api.calls)
    expect(saves.map((call) => `${call.method} ${call.path}`)).toEqual([
      "PATCH /api/auth/profile",
      "PUT /api/business/onboarding",
    ])
    expect(saves[0].body).toEqual({ display_name: "Mariam Owner" })
    expect(settingsOf(saves[1].body)).toEqual({ shop_name: "Al Noor" })
  })

  it("keeps a custom shop name instead of the signup name", async () => {
    installFetch({ shop_name: "Already named" })
    renderWizard()
    expect(
      await screen.findByRole("textbox", { name: "Shop name" })
    ).toHaveValue("Already named")
  })

  it("skips contact details without saving them", async () => {
    const api = installFetch()
    renderWizard("?step=3")
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Skip for now" }))
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(savedBodies(api.calls)).toEqual([])
  })

  it("skips a saved contact automatically and still opens it with Back", async () => {
    const api = installFetch({ business_phone: "555" })
    const { router } = renderWizard("?step=3")
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(savedBodies(api.calls)).toEqual([])
    expect(router.state.location.search).toEqual({ step: 4 })
    await userEvent.setup().click(screen.getByRole("button", { name: "Back" }))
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
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "General retail" }))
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
      await screen.findByText(/Home shows what is left before you can sell/)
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
    expect(Object.keys(settingsOf(writes[0]?.body))).toEqual(["shop_name"])
    expect(writes[1]?.body).toMatchObject({
      expected_version: 4,
      settings: { business_profile: "general_retail" },
    })
    expect(Object.keys(settingsOf(writes[1]?.body))).toEqual([
      "business_profile",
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
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    const puts = savedBodies(api.calls).filter((call) => call.method === "PUT")
    expect(puts).toHaveLength(2)
    expect(puts[1]?.body).toMatchObject({
      expected_version: 9,
      settings: { shop_name: "Proposed Shop" },
    })
  })

  function commandOf(body: unknown) {
    if (!body || typeof body !== "object" || !("idempotency_key" in body))
      throw new Error("Expected an onboarding command.")
    return body as {
      idempotency_key: string
      expected_version: number
      settings: unknown
    }
  }

  it("retries an empty 200 with the same command and keeps that command after a later rejection", async () => {
    const api = installFetch()
    api.failNext(() => new Response(null, { status: 200 }))
    api.failNext(() =>
      json({ error: { code: "validation_failed", message: "no" } }, 400)
    )
    const { router } = renderWizard("?step=2")
    const user = userEvent.setup()
    expect(
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "General retail" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("button", { name: "Retry" })
    ).toBeInTheDocument()
    await waitFor(() => expect(savedBodies(api.calls)).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(router.state.location.search).toEqual({ step: 2 })
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(savedBodies(api.calls)).toHaveLength(2))
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    const puts = savedBodies(api.calls).filter((call) => call.method === "PUT")
    expect(puts).toHaveLength(3)
    expect(commandOf(puts[1]?.body)).toEqual(commandOf(puts[0]?.body))
    expect(commandOf(puts[2]?.body)).toEqual(commandOf(puts[0]?.body))
    expect(commandOf(puts[0]?.body).settings).toEqual({
      business_profile: "general_retail",
    })
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("textbox", { name: "Shop name" })).toHaveValue(
      "Al Noor"
    )
  })

  it("applies a recovered profile save to the profile step only", async () => {
    const api = installFetch()
    api.failNext(() => new Response(null, { status: 200 }))
    api.failNext(() =>
      json({
        business_id: "b1",
        settings: {
          ...configuration().settings,
          shop_name: "Overwritten",
          business_profile: "general_retail",
          configuration_version: 4,
        },
      })
    )
    renderWizard("?step=2")
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("radio", { name: "General retail" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("button", { name: "Retry" }))
    expect(
      await screen.findByRole("heading", { name: "Contact details" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("radio", { name: "General retail" })).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("textbox", { name: "Shop name" })).toHaveValue(
      "Al Noor"
    )
    const puts = savedBodies(api.calls)
    expect(commandOf(puts[1]?.body).idempotency_key).toBe(
      commandOf(puts[0]?.body).idempotency_key
    )
  })

  it("retains the same command when the success body cannot be read", async () => {
    const api = installFetch()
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
    renderWizard()
    const user = userEvent.setup()
    const shop = await screen.findByRole("textbox", { name: "Shop name" })
    await user.clear(shop)
    await user.type(shop, "Readable later")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("button", { name: "Retry" }))
    await waitFor(() => expect(savedBodies(api.calls)).toHaveLength(2))
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(
      await screen.findByRole("heading", { name: "What you sell" })
    ).toBeInTheDocument()
    const puts = savedBodies(api.calls)
    expect(puts).toHaveLength(3)
    expect(commandOf(puts[1]?.body)).toEqual(commandOf(puts[0]?.body))
    expect(commandOf(puts[2]?.body)).toEqual(commandOf(puts[0]?.body))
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
      screen.queryByRole("button", { name: "Retry" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "What you sell" })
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

  it("shows Done only after the auth client session refresh, and redirects a fresh completed visit", async () => {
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

  it("redirects a fresh visit from a completed owner before Done", async () => {
    installFetch(undefined, { sessionComplete: true })
    renderWizard("", { guard: true, page: true })
    expect(await screen.findByText("Home")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Done" })
    ).not.toBeInTheDocument()
  })

  it("does not open Done from a deep link before this visit completes", async () => {
    const api = installFetch()
    const { router } = renderWizard("?step=5")
    expect(
      await screen.findByRole("heading", { name: "Invoice style" })
    ).toBeInTheDocument()
    expect(savedBodies(api.calls)).toEqual([])
    expect(router.state.location.search).toEqual({ step: 4 })
  })

  it("removes the workspace escape until setup is complete and keeps it for a legacy owner", async () => {
    installFetch()
    renderPage()
    expect(
      await screen.findByRole("heading", { name: "Set up your shop" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("One decision at a time. You can change these later.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Open workspace" })
    ).not.toBeInTheDocument()
  })

  it("keeps the existing installation notice for a legacy owner", async () => {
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
})
