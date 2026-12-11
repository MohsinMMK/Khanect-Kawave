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
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { OnboardingWizard } from "@/features/onboarding/onboarding-wizard"
import {
  onboardingGate,
  resetOnboardingCompletionForTests,
  shellOnboardingRedirect,
} from "@/features/onboarding/onboarding-access"
import { ThemeProvider } from "@/components/theme-provider"
import { AuthProvider } from "@/lib/auth"
import { googleNavigation, type GoogleResultCode } from "@/lib/google-sign-in"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import { sessionRuntime } from "@/lib/session-runtime"
import { onboardingSearch } from "@/routes/onboarding"
import type { RouterContext } from "@/routes/__root"

import { LoginForm } from "./login-form"
import { parseLoginNotice, type LoginNotice } from "./login-notice"
import { YourShopsPage } from "./your-shops"

function resetCase() {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetOnboardingCompletionForTests()
  sessionRuntime.adopt(null, true)
}

/** Clears one rendered case so the next case in the same test starts fresh. */
function resetRenderedCase() {
  cleanup()
  resetCase()
}

afterEach(resetCase)

/** Stubs fetch with no current session and `signIn` answering every other call. */
function stubSignIn(signIn: () => Response | Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      input.includes("/api/auth/me")
        ? new Response("", { status: 401 })
        : signIn()
    )
  )
}

async function signIn(username: string, password: string) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Email or username"), username)
  await user.type(screen.getByLabelText("Password"), password)
  await user.click(screen.getByRole("button", { name: "Sign in" }))
}

function renderLogin(googleResult?: GoogleResultCode, notice?: LoginNotice) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ThemeProvider>
            <Outlet />
          </ThemeProvider>
        </AuthProvider>
      </QueryClientProvider>
    ),
  })
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: () => <LoginForm googleResult={googleResult} notice={notice} />,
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
        path: "/choose-shop",
        component: () => <YourShopsPage arriving />,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/forgot-password",
        component: () => <p>Recover access</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/sell",
        component: () => <p>Sell page</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/tables",
        component: () => <p>Tables page</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/kitchen",
        component: () => <p>Kitchen tickets</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/onboarding",
        component: () => <p>Onboarding preview</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/login"] }),
  })
  return { router, ...render(<RouterProvider router={router} />) }
}

describe("LoginForm", () => {
  it("routes each signed-in role and saved managed onboarding state to its destination", async () => {
    const cases = [
      ...(
        [
          ["owner", "owner", "Home"],
          ["accountant", "manager", "Home"],
          ["accountant", "accountant", "Home"],
          ["cashier", "cashier", "Sell page"],
          ["cashier", "waiter", "Tables page"],
          ["cashier", "kitchen", "Kitchen tickets"],
        ] as const
      ).map(([role, job, destination]) => ({
        username: "tester",
        account: { id: "test-user", username: "tester", role, job },
        destination,
      })),
      ...[false, true].map((complete) => ({
        username: "verified@example.test",
        account: {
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
        },
        destination: complete ? "Home" : "Onboarding preview",
      })),
    ]
    for (const { username, account, destination } of cases) {
      stubSignIn(() => new Response(JSON.stringify(account), { status: 200 }))
      renderLogin()
      await signIn(username, "Sample-password-2026!")
      expect(await screen.findByText(destination)).toBeInTheDocument()
      resetRenderedCase()
    }
  })

  it("requires both fields, shows the server error envelope and opens password recovery", async () => {
    const envelope = () =>
      new Response(
        JSON.stringify({
          error: {
            code: "unauthenticated",
            message: "authentication required",
          },
        }),
        { status: 401 }
      )
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => envelope())
    )
    const user = userEvent.setup()
    renderLogin()

    await user.click(await screen.findByRole("button", { name: "Sign in" }))
    expect(
      await screen.findByText("Email or username is required")
    ).toBeInTheDocument()
    expect(screen.getByText("Password is required")).toBeInTheDocument()

    await signIn("cashier", "wrong-password")
    expect(
      await screen.findByText("Invalid username or password.")
    ).toBeInTheDocument()

    // Password recovery is a real link that opens from the keyboard.
    const recoveryLink = screen.getByRole("link", {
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

  it("shows retry guidance for an outage or a busy sign-in and asks staff to wait after too many attempts", async () => {
    const outages: Array<() => Response> = [
      () => new Response("proxy error", { status: 500 }),
      () => new Response("proxy error", { status: 503 }),
      () => {
        throw new TypeError("Failed to fetch")
      },
    ]
    for (const outage of outages) {
      stubSignIn(outage)
      renderLogin()
      await signIn("cashier", "password")
      expect(await screen.findByText("Service unavailable")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
      expect(
        screen.queryByText("Invalid username or password.")
      ).not.toBeInTheDocument()
      resetRenderedCase()
    }

    // A full sign-in pool says so and offers a retry, never a wrong password.
    stubSignIn(
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: "pool_saturated",
              message: "The system is busy. Try again in a moment.",
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        )
    )
    renderLogin()
    await signIn("cashier", "password")
    expect(
      await screen.findByText("Sign-in is busy. Try again in a moment.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(
      screen.queryByText("Invalid username or password.")
    ).not.toBeInTheDocument()
    resetRenderedCase()

    // Too many attempts asks staff to wait instead of offering a retry.
    stubSignIn(
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: "rate_limited",
              message:
                "Too many sign-in attempts. Wait a few minutes and try again.",
            },
          }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        )
    )
    renderLogin()
    await signIn("cashier", "password")

    expect(
      await screen.findByText(
        "Too many tries. Wait a few minutes and try again."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Invalid username or password.")
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Service unavailable")).not.toBeInTheDocument()
    expect(
      screen.queryByText(/couldn’t reach the sign-in service/)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })

  it("says a paused shop is paused, with no retry", async () => {
    stubSignIn(
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: "shop_suspended",
              message: "This shop is paused. Contact Kawave.",
            },
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        )
    )
    renderLogin()
    await signIn("cashier", "password")
    expect(await screen.findByText("Shop paused")).toBeInTheDocument()
    expect(
      screen.getByText("This shop is paused. Contact Kawave.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("keeps the code step open and asks for a wait once wrong codes lock two-factor", async () => {
    const answers = [
      { code: "two_factor_required", status: 401 },
      { code: "two_factor_locked", status: 429 },
    ]
    // Only sign-in calls take an answer; the session and lifecycle checks
    // see no session.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (!input.includes("/api/auth/login"))
          return new Response("", { status: 401 })
        const answer = answers.shift() ?? { code: "unexpected", status: 500 }
        return new Response(
          JSON.stringify({ error: { code: answer.code, message: "Refused." } }),
          {
            status: answer.status,
            headers: { "Content-Type": "application/json" },
          }
        )
      })
    )
    renderLogin()
    await signIn("owner@example.com", "password")

    const user = userEvent.setup()
    // The code step opens with its field focused.
    const codeField = await screen.findByLabelText("Authenticator code")
    expect(codeField).toHaveFocus()
    await user.type(codeField, "123456")
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }))

    expect(
      await screen.findByText(
        "Too many wrong codes. Wait 15 minutes and try again."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Authenticator code")).toBeInTheDocument()
    expect(screen.queryByText("Sign-in paused")).not.toBeInTheDocument()

    // Back is the icon in the card's top row and returns to email and password.
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Email or username")).toHaveValue(
      "owner@example.com"
    )
    expect(screen.queryByLabelText("Authenticator code")).toBeNull()
  })
})

function managedAccount(businessId: string) {
  return {
    id: "owner",
    username: "owner@example.test",
    role: "owner",
    identity: {
      kind: "managed",
      email: "owner@example.test",
      email_verified: true,
      display_name: "Owner",
    },
    current_business: { business_id: businessId, display_name: businessId },
    onboarding: { managed: true, complete: true },
  }
}

/** Stubs the sign-in API by path; anything unlisted answers 401. */
function stubAccountApi(routes: Record<string, () => unknown>) {
  const fetch = vi.fn(async (input: string, _init?: RequestInit) => {
    const path = Object.keys(routes).find((route) => input.endsWith(route))
    return path
      ? new Response(JSON.stringify(routes[path]()), { status: 200 })
      : new Response("", { status: 401 })
  })
  vi.stubGlobal("fetch", fetch)
  return fetch
}

const calledPaths = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map(([input]) => new URL(String(input), "http://x").pathname)

describe("LoginForm shop choice", () => {
  it("asks which shop to open when the person belongs to several, and switches to the one chosen", async () => {
    const fetch = stubAccountApi({
      "/api/auth/login": () => managedAccount("shop-a"),
      "/api/auth/businesses": () => ({
        businesses: [
          { business_id: "shop-a", display_name: "Corner Shop", role: "admin" },
          {
            business_id: "shop-b",
            display_name: "Mall Kiosk",
            role: "cashier",
          },
        ],
      }),
      "/api/auth/switch": () => managedAccount("shop-b"),
    })
    const { router } = renderLogin()
    await signIn("owner@example.test", "Sample-password-2026!")
    // The chooser is its own page and reads the list itself, so it survives
    // the remount every new session causes.
    expect(await screen.findByText("Cashier")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/choose-shop")
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /Mall Kiosk/ }))
    expect(await screen.findByText("Home")).toBeInTheDocument()
    expect(calledPaths(fetch)).toContain("/api/auth/switch")
  })

  it("opens the only shop straight away", async () => {
    const fetch = stubAccountApi({
      "/api/auth/login": () => managedAccount("shop-a"),
      "/api/auth/businesses": () => ({
        businesses: [
          { business_id: "shop-a", display_name: "Corner Shop", role: "admin" },
        ],
      }),
    })
    renderLogin()
    await signIn("owner@example.test", "Sample-password-2026!")
    expect(await screen.findByText("Home")).toBeInTheDocument()
    expect(calledPaths(fetch)).not.toContain("/api/auth/switch")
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

  it("offers Continue with Google only when the server has it on and shows the Google result the page came back with", async () => {
    const offFetch = stubLoginApi(false)
    renderLogin()
    await screen.findByLabelText("Email or username")
    await waitFor(() =>
      expect(
        offFetch.mock.calls.some(([path]) =>
          path.includes("/api/auth/lifecycle-status")
        )
      ).toBe(true)
    )
    expect(
      screen.queryByRole("button", { name: "Continue with Google" })
    ).not.toBeInTheDocument()

    resetRenderedCase()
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

    // The page shows the Google result it came back with.
    resetRenderedCase()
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

    // A paused or closed only shop says so instead of blaming Google.
    resetRenderedCase()
    stubLoginApi(true)
    renderLogin("shop_suspended")
    expect(await screen.findByText("Shop paused")).toBeInTheDocument()
    expect(
      screen.getByText("This shop is paused. Contact Kawave.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/reach Google/)).not.toBeInTheDocument()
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
                capabilities: {
                  device_identity: true,
                  trade_ins: true,
                  warranties: true,
                  immediate_services: true,
                  delivery: false,
                },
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
            <ThemeProvider>
              <Outlet />
            </ThemeProvider>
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
    // A managed sign-in passes the chooser, which opens the only shop.
    const chooser = createRoute({
      getParentRoute: () => root,
      path: "/choose-shop",
      component: () => <YourShopsPage arriving />,
    })
    const history = createMemoryHistory({ initialEntries: ["/start"] })
    const router = createRouter({
      routeTree: root.addChildren([start, login, home, onboarding, chooser]),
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
      await screen.findByRole("heading", { name: "Your shop" })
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
    expect(screen.queryByRole("heading", { name: "Your shop" })).toBeNull()
    expect(screen.queryByText("Home")).toBeNull()
    expect(screen.queryByLabelText("Email or username")).toBeNull()
  })
})

describe("LoginForm notice", () => {
  it("says the password changed until the person tries to sign in", async () => {
    expect(parseLoginNotice("password_changed")).toBe("password_changed")
    expect(parseLoginNotice("made_up")).toBeUndefined()
    expect(parseLoginNotice(undefined)).toBeUndefined()

    stubSignIn(() => new Response("", { status: 401 }))
    renderLogin(undefined, "password_changed")
    expect(await screen.findByText("Password changed")).toBeVisible()
    expect(
      screen.getByText("Sign in again with your new password.")
    ).toBeVisible()

    await signIn("verified@example.test", "Wrong-password-2026!")
    expect(await screen.findByText("Sign-in failed")).toBeVisible()
    expect(screen.queryByText("Password changed")).toBeNull()
  })
})
