import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { OnboardingWizard } from "@/features/onboarding/onboarding-wizard"
import {
  onboardingGate,
  resetOnboardingCompletionForTests,
  shellOnboardingRedirect,
} from "@/features/onboarding/onboarding-access"
import { AuthProvider } from "@/lib/auth"
import { googleNavigation, type GoogleResultCode } from "@/lib/google-sign-in"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import { sessionRuntime } from "@/lib/session-runtime"
import { onboardingSearch } from "@/routes/onboarding"
import type { RouterContext } from "@/routes/__root"

import { LoginForm } from "./login-form"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetOnboardingCompletionForTests()
  sessionRuntime.adopt(null, true)
})

function renderLogin(googleResult?: GoogleResultCode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Outlet />
        </AuthProvider>
      </QueryClientProvider>
    ),
  })
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: () => <LoginForm googleResult={googleResult} />,
  })
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <p>Home</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      loginRoute,
      homeRoute,
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/forgot-password",
        component: () => <p>Recover access</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/onboarding",
        component: () => <p>Onboarding preview</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/login"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("LoginForm", () => {
  it("opens password recovery with keyboard link semantics", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 }))
    )
    renderLogin()
    const recoveryLink = await screen.findByRole("link", {
      name: "Forgot password?",
    })
    expect(recoveryLink).toHaveAttribute("href", "/forgot-password")
    expect(
      screen.queryByRole("button", { name: "Forgot password?" })
    ).not.toBeInTheDocument()
    recoveryLink.focus()
    await userEvent.keyboard("{Enter}")
    expect(await screen.findByText("Recover access")).toBeInTheDocument()
  })
  it.each(["owner", "cashier", "accountant"])(
    "routes authenticated %s appropriately",
    async (role) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.includes("/api/auth/me"))
            return new Response("", { status: 401 })
          return new Response(
            JSON.stringify({ id: "test-user", username: "tester", role }),
            { status: 200 }
          )
        })
      )
      const user = userEvent.setup()
      renderLogin()
      await user.type(
        await screen.findByLabelText("Email or username"),
        "tester"
      )
      await user.type(
        screen.getByLabelText("Password"),
        "Sample-password-2026!"
      )
      await user.click(screen.getByRole("button", { name: "Sign in" }))
      expect(await screen.findByText("Home")).toBeInTheDocument()
    }
  )

  it.each([false, true])(
    "uses the saved managed onboarding state (%s)",
    async (complete) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) =>
          input.includes("/api/auth/me")
            ? new Response("", { status: 401 })
            : new Response(
                JSON.stringify({
                  id: "owner",
                  username: "verified@example.test",
                  role: "owner",
                  identity: {
                    kind: "managed",
                    email: "verified@example.test",
                    email_verified: true,
                    display_name: "Owner",
                  },
                  onboarding: { managed: true, complete },
                }),
                { status: 200 }
              )
        )
      )
      const user = userEvent.setup()
      renderLogin()
      await user.type(
        await screen.findByLabelText("Email or username"),
        "verified@example.test"
      )
      await user.type(
        screen.getByLabelText("Password"),
        "Sample-password-2026!"
      )
      await user.click(screen.getByRole("button", { name: "Sign in" }))
      expect(
        await screen.findByText(complete ? "Home" : "Onboarding preview")
      ).toBeInTheDocument()
    }
  )

  it("validates empty fields", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 }))
    )
    const user = userEvent.setup()
    renderLogin()

    await user.click(await screen.findByRole("button", { name: "Sign in" }))
    expect(
      await screen.findByText("Email or username is required")
    ).toBeInTheDocument()
    expect(screen.getByText("Password is required")).toBeInTheDocument()
  })

  it("shows server error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/auth/me")) {
          return new Response(
            JSON.stringify({
              error: {
                code: "unauthenticated",
                message: "authentication required",
              },
            }),
            { status: 401 }
          )
        }
        return new Response(
          JSON.stringify({
            error: {
              code: "unauthenticated",
              message: "authentication required",
            },
          }),
          { status: 401 }
        )
      })
    )
    const user = userEvent.setup()
    renderLogin()

    await user.type(
      await screen.findByLabelText("Email or username"),
      "cashier"
    )
    await user.type(screen.getByLabelText("Password"), "wrong-password")
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    expect(
      await screen.findByText("Invalid username or password.")
    ).toBeInTheDocument()
  })

  it.each([500, 503])(
    "shows retry guidance for %s sign-in outage",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.includes("/api/auth/me"))
            return new Response("", { status: 401 })
          return new Response("proxy error", { status })
        })
      )
      const user = userEvent.setup()
      renderLogin()
      await user.type(
        await screen.findByLabelText("Email or username"),
        "cashier"
      )
      await user.type(screen.getByLabelText("Password"), "password")
      await user.click(screen.getByRole("button", { name: "Sign in" }))

      expect(await screen.findByText("Service unavailable")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
      expect(
        screen.queryByText("Invalid username or password.")
      ).not.toBeInTheDocument()
    }
  )

  it("asks staff to wait after too many sign-in attempts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/api/auth/me"))
          return new Response("", { status: 401 })
        return new Response(
          JSON.stringify({
            error: {
              code: "rate_limited",
              message:
                "Too many sign-in attempts. Wait a few minutes and try again.",
            },
          }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        )
      })
    )
    const user = userEvent.setup()
    renderLogin()
    await user.type(
      await screen.findByLabelText("Email or username"),
      "cashier"
    )
    await user.type(screen.getByLabelText("Password"), "password")
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    expect(
      await screen.findByText(
        "Too many sign-in attempts. Wait a few minutes and try again."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Service unavailable")).not.toBeInTheDocument()
    expect(
      screen.queryByText(/couldn’t reach the sign-in service/)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })

  it("shows retry guidance when fetch is rejected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/api/auth/me"))
          return new Response("", { status: 401 })
        throw new TypeError("Failed to fetch")
      })
    )
    const user = userEvent.setup()
    renderLogin()
    await user.type(
      await screen.findByLabelText("Email or username"),
      "cashier"
    )
    await user.type(screen.getByLabelText("Password"), "password")
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    expect(await screen.findByText("Service unavailable")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
  })

  it("labels the account field email or username and keeps its help", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 }))
    )
    renderLogin()
    expect(
      await screen.findByLabelText("Email or username")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "About email or username" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument()
  })
})

describe("LoginForm with Google", () => {
  function stubLoginApi(googleSignIn: boolean) {
    const fetch = vi.fn(async (input: string, _init?: RequestInit) => {
      if (input.includes("/api/auth/lifecycle-status"))
        return new Response(
          JSON.stringify({
            registration_enabled: true,
            email_configured: true,
            signup_open: true,
            google_sign_in: googleSignIn,
            google_signup_open: googleSignIn,
          }),
          { status: 200 }
        )
      if (input.includes("/api/auth/google/start"))
        return new Response(
          JSON.stringify({
            authorization_url: "https://accounts.google.test/o/oauth2/auth",
          }),
          { status: 200 }
        )
      return new Response("", { status: 401 })
    })
    vi.stubGlobal("fetch", fetch)
    return fetch
  }

  it("offers Continue with Google when the server has Google sign-in on", async () => {
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = stubLoginApi(true)
    const user = userEvent.setup()
    renderLogin()
    await user.click(
      await screen.findByRole("button", { name: "Continue with Google" })
    )
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://accounts.google.test/o/oauth2/auth"
      )
    )
    const start = fetch.mock.calls.filter(([path]) =>
      path.includes("/api/auth/google/start")
    )
    expect(start).toHaveLength(1)
    expect(start[0][1]).toMatchObject({ method: "POST" })
    expect(JSON.parse(start[0][1]?.body as string)).toEqual({
      purpose: "sign_in",
    })
  })

  it("has no Google button when Google sign-in is off", async () => {
    const fetch = stubLoginApi(false)
    renderLogin()
    await screen.findByLabelText("Email or username")
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([path]) =>
          path.includes("/api/auth/lifecycle-status")
        )
      ).toBe(true)
    )
    expect(
      screen.queryByRole("button", { name: "Continue with Google" })
    ).not.toBeInTheDocument()
  })

  it("shows the Google result the sign-in page came back with", async () => {
    stubLoginApi(true)
    renderLogin("link_required")
    expect(
      await screen.findByText("Sign in with your password first")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "This email already has an account or a sign-up waiting. Finish it with your password or email link, then connect Google in Profile."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })
})

describe("login into shop setup", () => {
  it("replaces sign-in so Back from step 1 returns to the previous page", async () => {
    const owner = {
      id: "owner",
      username: "verified@example.test",
      role: "owner",
      identity: {
        kind: "managed",
        email: "verified@example.test",
        email_verified: true,
        display_name: "Owner",
      },
      current_business: { business_id: "b1", display_name: "New shop" },
      onboarding: { managed: true, complete: false },
    }
    let signedIn = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.includes("/api/auth/login")) {
          signedIn = true
          return new Response(JSON.stringify(owner), { status: 200 })
        }
        if (url.includes("/api/auth/me")) {
          if (!signedIn) {
            return new Response(
              JSON.stringify({
                error: {
                  code: "unauthenticated",
                  message: "authentication required",
                },
              }),
              { status: 401 }
            )
          }
          return new Response(JSON.stringify(owner), { status: 200 })
        }
        if (
          url.includes("/api/business/onboarding") &&
          init?.method !== "PUT"
        ) {
          return new Response(
            JSON.stringify({
              business_id: "b1",
              settings: {
                shop_name: "New shop",
                business_profile: "electronics",
                business_address: null,
                business_phone: null,
                business_email: null,
                document_template_default: "simple",
                document_paper_default: "a4",
                configuration_version: 1,
                onboarding_completed_at: null,
              },
            }),
            { status: 200 }
          )
        }
        return new Response(
          JSON.stringify({ error: { code: "not_found", message: url } }),
          { status: 404 }
        )
      })
    )

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const root = createRootRouteWithContext<RouterContext>()({
      component: () => (
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Outlet />
          </AuthProvider>
        </QueryClientProvider>
      ),
    })
    const readSession = (context: {
      authQueryClient?: QueryClient
      queryClient: QueryClient
    }) =>
      (context.authQueryClient ?? context.queryClient).fetchQuery({
        queryKey: keys.me,
        queryFn: readCurrentSession,
        staleTime: 0,
      })
    const start = createRoute({
      getParentRoute: () => root,
      path: "/start",
      component: () => (
        <div>
          <p>Public page</p>
          <Link to="/login">Go to sign in</Link>
        </div>
      ),
    })
    const login = createRoute({
      getParentRoute: () => root,
      path: "/login",
      beforeLoad: async ({ context }) => {
        const user = await readSession(context)
        if (user) throw redirect({ to: "/" })
      },
      component: LoginForm,
    })
    const home = createRoute({
      getParentRoute: () => root,
      path: "/",
      beforeLoad: async ({ context }) => {
        const user = await readSession(context)
        if (!user) throw redirect({ to: "/login" })
        if (shellOnboardingRedirect(user)) throw redirect({ to: "/onboarding" })
      },
      component: () => <p>Home</p>,
    })
    const onboarding = createRoute({
      getParentRoute: () => root,
      path: "/onboarding",
      validateSearch: onboardingSearch,
      beforeLoad: async ({ context, search }) => {
        const user = await readSession(context)
        const destination = onboardingGate(user, search)
        if (destination) throw redirect({ to: destination })
      },
      component: OnboardingWizard,
    })
    const history = createMemoryHistory({ initialEntries: ["/start"] })
    const router = createRouter({
      routeTree: root.addChildren([start, login, home, onboarding]),
      history,
      context: {
        queryClient,
        authQueryClient: queryClient,
        authUser: null,
      },
    })
    render(<RouterProvider router={router} />)
    const user = userEvent.setup()

    expect(await screen.findByText("Public page")).toBeInTheDocument()
    expect(history.length).toBe(1)
    await user.click(screen.getByRole("link", { name: "Go to sign in" }))
    await user.type(
      await screen.findByLabelText("Email or username"),
      "verified@example.test"
    )
    await user.type(screen.getByLabelText("Password"), "Sample-password-2026!")
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    expect(
      await screen.findByRole("heading", { name: "Shop name" })
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/onboarding")
      expect(router.state.location.search).toEqual({ step: 1 })
      expect(history.length).toBe(2)
    })

    await act(async () => {
      history.back()
    })
    expect(await screen.findByText("Public page")).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe("/start"))
    expect(screen.queryByRole("heading", { name: "Shop name" })).toBeNull()
    expect(screen.queryByText("Home")).toBeNull()
    expect(screen.queryByLabelText("Email or username")).toBeNull()
  })
})
