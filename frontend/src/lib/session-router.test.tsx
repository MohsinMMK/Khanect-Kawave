import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRouter } from "@tanstack/react-router"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { WorkspaceRouter } from "@/components/workspace-router"
import { AppDirectionProvider } from "./direction-context"
import { AuthProvider } from "./auth"
import { keys } from "./query-keys"
import { sessionRuntime } from "./session-runtime"
import { SessionWorkspaceBoundary } from "./session-workspace"
import type { AuthUser } from "./types"
import { routeTree } from "@/routeTree.gen"
import { Route as MoneyRoute } from "@/routes/_app/money"
import { Route as LoginRoute } from "@/routes/login"

const staff: AuthUser = {
  id: "old-staff",
  username: "gate_staff",
  role: "cashier",
}
const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status })
function deferredResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}
const originalMoneyComponent = MoneyRoute.options.component
const clients: QueryClient[] = []
afterEach(async () => {
  cleanup()
  for (const client of clients.splice(0)) {
    await client.cancelQueries()
    client.clear()
  }
  MoneyRoute.update({ component: originalMoneyComponent })
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it("re-reads retired Me through real logout, auth query and login guard without adopting old staff", async () => {
  sessionRuntime.adopt(staff, true)
  const retiredReads: ReturnType<typeof deferredResponse>[] = []
  const finishLogout = deferredResponse()
  let deferMe = false
  const observedAuthority: (string | null)[] = []
  const unsubscribe = sessionRuntime.subscribe(() => {
    observedAuthority.push(sessionRuntime.getSnapshot().user?.id ?? null)
  })
  const fetchMock = vi.fn((path: string): Promise<Response> => {
    if (path === "/api/auth/me") {
      if (!deferMe) return Promise.resolve(json(staff))
      const response = deferredResponse()
      retiredReads.push(response)
      return response.promise
    }
    if (path === "/api/auth/logout") return finishLogout.promise
    if (path === "/api/settings") return Promise.resolve(json({}))
    if (path === "/api/pos/bootstrap")
      return Promise.resolve(
        json({
          settings: {},
          open_periods: [],
          parties: [],
          variants: [],
          services: [],
          cash_sessions: [],
          warranty_policies: [],
          products: [],
        })
      )
    throw new Error(`Unexpected fixture request: ${path}`)
  })
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("scrollTo", vi.fn())
  const authClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(authClient)
  MoneyRoute.update({
    component: () => (
      <>
        <h1>Money session fixture</h1>
        <SidebarTrigger aria-label="Private sidebar" />
      </>
    ),
  })
  const loginGuard = vi.spyOn(LoginRoute.options, "beforeLoad")
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/money"] }),
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
    context: {
      queryClient: authClient,
      authQueryClient: authClient,
      authUser: null,
    },
  })
  render(
    <QueryClientProvider client={authClient}>
      <ThemeProvider>
        <AppDirectionProvider>
          <AuthProvider>
            <SessionWorkspaceBoundary>
              {(client) => (
                <WorkspaceRouter
                  client={client}
                  authClient={authClient}
                  router={router}
                />
              )}
            </SessionWorkspaceBoundary>
          </AuthProvider>
        </AppDirectionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
  try {
    await screen.findByRole("heading", { name: "Money session fixture" })
    await waitFor(() =>
      expect(authClient.isFetching({ queryKey: keys.me })).toBe(0)
    )
    const user = userEvent.setup()
    const initialEpoch = sessionRuntime.getSnapshot().epoch
    deferMe = true
    await user.click(
      await screen.findByRole("button", { name: "Account menu for gate_staff" })
    )
    await user.click(await screen.findByRole("button", { name: "Sign out" }))
    await waitFor(() => expect(retiredReads).toHaveLength(1))
    expect(sessionRuntime.getSnapshot().epoch).toBe(initialEpoch + 1)
    expect(sessionRuntime.getSnapshot().user).toBeNull()
    await act(async () =>
      finishLogout.resolve(new Response(null, { status: 204 }))
    )
    await waitFor(() =>
      expect(sessionRuntime.getSnapshot().epoch).toBe(initialEpoch + 2)
    )
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
    await waitFor(() => expect(loginGuard).toHaveBeenCalled())
    expect(retiredReads).toHaveLength(1)
    observedAuthority.length = 0
    await act(async () => retiredReads[0].resolve(json(staff)))
    await waitFor(() => expect(retiredReads).toHaveLength(2))
    expect(observedAuthority).not.toContain(staff.id)
    expect(sessionRuntime.getSnapshot().user).toBeNull()
    expect(
      screen.queryByRole("heading", { name: "Sign in to Kawave" })
    ).not.toBeInTheDocument()
    await act(async () => retiredReads[1].resolve(json({}, 401)))
    expect(
      await screen.findByRole("heading", { name: "Sign in to Kawave" })
    ).toBeInTheDocument()
    expect(await screen.findByLabelText("Email or username")).toBeVisible()
    expect(screen.queryByText("Something went wrong!")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Private sidebar")).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/login")
    expect(authClient.getQueryData(keys.me)).toBeNull()
    expect(observedAuthority).not.toContain(staff.id)
    expect(sessionRuntime.getSnapshot().phase).toBe("signed_out")
  } finally {
    unsubscribe()
  }
})

/** Renders the real route tree at `path` with `/api/auth/me` answering `me`. */
function renderStartRoute(path: string, me: Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn((request: string): Promise<Response> => {
      if (request === "/api/auth/me") return Promise.resolve(me.clone())
      if (request === "/api/settings") return Promise.resolve(json({}))
      if (request === "/api/pos/bootstrap")
        return Promise.resolve(
          json({
            settings: {},
            open_periods: [],
            parties: [],
            variants: [],
            services: [],
            cash_sessions: [],
            warranty_policies: [],
            products: [],
          })
        )
      return Promise.resolve(
        json({ error: { code: "not_found", message: "Fixture" } }, 404)
      )
    })
  )
  vi.stubGlobal("scrollTo", vi.fn())
  const authClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(authClient)
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
    context: {
      queryClient: authClient,
      authQueryClient: authClient,
      authUser: null,
    },
  })
  render(
    <QueryClientProvider client={authClient}>
      <ThemeProvider>
        <AppDirectionProvider>
          <AuthProvider>
            <SessionWorkspaceBoundary>
              {(client) => (
                <WorkspaceRouter
                  client={client}
                  authClient={authClient}
                  router={router}
                />
              )}
            </SessionWorkspaceBoundary>
          </AuthProvider>
        </AppDirectionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
  return router
}

it("shows signed-out visitors the landing page at / inside one main landmark", async () => {
  renderStartRoute("/", json({}, 401))
  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "Run your phone shop from one screen.",
    })
  ).toBeInTheDocument()
  expect(screen.getAllByRole("main")).toHaveLength(1)
  expect(screen.getByRole("main")).toHaveAttribute("id", "main")
  expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute(
    "href",
    "/login"
  )
  expect(screen.queryByLabelText("Private sidebar")).not.toBeInTheDocument()
})

it("keeps signed-in staff on Home at / with the staff shell", async () => {
  renderStartRoute("/", json(staff))
  expect(
    await screen.findByRole("button", { name: "Account menu for gate_staff" })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole("heading", {
      name: "Run your phone shop from one screen.",
    })
  ).not.toBeInTheDocument()
})

it("sends an unfinished managed owner from / to onboarding", async () => {
  const router = renderStartRoute(
    "/",
    json({
      ...staff,
      role: "owner",
      onboarding: { complete: false, managed: true },
    })
  )
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/onboarding")
  )
  expect(
    screen.queryByRole("heading", {
      name: "Run your phone shop from one screen.",
    })
  ).not.toBeInTheDocument()
})
