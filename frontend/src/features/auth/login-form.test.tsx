import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { AuthProvider } from "@/lib/auth"

import { LoginForm } from "./login-form"

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderLogin() {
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
    component: LoginForm,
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
