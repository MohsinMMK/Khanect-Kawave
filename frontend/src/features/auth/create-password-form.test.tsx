import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { GoogleWindowError } from "@/lib/google-sign-in"

import { CreatePasswordForm } from "./create-password-form"

const refreshSession = vi.hoisted(() => vi.fn(async () => null))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ refreshSession }),
}))

const confirmWithGoogle = vi.hoisted(() =>
  vi.fn(async (_signal?: AbortSignal) => "google-confirmation-1")
)
vi.mock("@/lib/google-sign-in", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-sign-in")>()),
  confirmWithGoogle,
}))

const PASSWORD = "Shop-password-long-2026"

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

type Call = { url: string; body: unknown }

function mockPasswordSet(...responses: Response[]): Call[] {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      calls.push({
        url,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      })
      return responses.shift() ?? json({ signed_out: false })
    })
  )
  return calls
}

function renderForm() {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/create-password",
        component: () => <CreatePasswordForm email="owner@gmail.com" />,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/",
        component: () => <p>Home page</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/login",
        component: () => <p>Sign-in page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/create-password"] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

async function fill(password: string, again = password) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Password"), password)
  await user.type(screen.getByLabelText("Re-enter password"), again)
  return user
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("Create a password after a Google signup", () => {
  it("shows the Google email locked and checks the rule and the match before sending anything", async () => {
    const calls = mockPasswordSet()
    renderForm()
    const email = await screen.findByLabelText("Email")
    expect(email).toHaveValue("owner@gmail.com")
    expect(email).toHaveAttribute("readonly")
    expect(screen.queryByLabelText(/username/i)).not.toBeInTheDocument()
    let user = await fill("short")
    await user.click(screen.getByRole("button", { name: "Create password" }))
    expect(
      screen.getByText("Use 15–256 characters without control characters.")
    ).toBeVisible()
    expect(screen.getByLabelText("Password")).toHaveFocus()

    await user.clear(screen.getByLabelText("Password"))
    await user.clear(screen.getByLabelText("Re-enter password"))
    user = await fill(PASSWORD, `${PASSWORD}x`)
    await user.click(screen.getByRole("button", { name: "Create password" }))
    expect(screen.getByText("The passwords don’t match.")).toBeVisible()
    expect(screen.getByLabelText("Re-enter password")).toHaveFocus()
    expect(calls).toHaveLength(0)
  })

  it("creates the password right after Google and opens the app", async () => {
    const calls = mockPasswordSet(json({ signed_out: false }))
    const router = renderForm()
    const user = await fill(PASSWORD)
    await user.click(screen.getByRole("button", { name: "Create password" }))
    expect(await screen.findByText("Home page")).toBeVisible()
    expect(router.state.location.pathname).toBe("/")
    expect(calls).toEqual([
      { url: "/api/auth/password-set", body: { new_password: PASSWORD } },
    ])
    expect(confirmWithGoogle).not.toHaveBeenCalled()
    expect(refreshSession).toHaveBeenCalled()
  })

  it("asks for Google again once the sign-in is old, keeping the typed password", async () => {
    const calls = mockPasswordSet(
      json(
        {
          error: {
            code: "google_confirmation_required",
            message: "Confirm with Google to create your password.",
          },
        },
        403
      ),
      json({ signed_out: false })
    )
    renderForm()
    const user = await fill(PASSWORD)
    await user.click(screen.getByRole("button", { name: "Create password" }))
    const confirm = await screen.findByRole("button", {
      name: "Confirm with Google and create",
    })
    expect(
      screen.getByText(/Your Google sign-in was a while ago/)
    ).toBeVisible()
    expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD)

    await user.click(confirm)
    expect(await screen.findByText("Home page")).toBeVisible()
    expect(confirmWithGoogle).toHaveBeenCalledOnce()
    expect(calls[1]).toEqual({
      url: "/api/auth/password-set",
      body: {
        new_password: PASSWORD,
        google_confirmation: "google-confirmation-1",
      },
    })
  })

  it("lets the person stop waiting for a Google window they closed", async () => {
    const calls = mockPasswordSet(
      json(
        { error: { code: "google_confirmation_required", message: "x" } },
        403
      )
    )
    // The page cannot see the Google window close; only Cancel ends the wait.
    confirmWithGoogle.mockImplementationOnce(
      (signal?: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal?.addEventListener("abort", () =>
            reject(new GoogleWindowError("closed", "Google check cancelled."))
          )
        })
    )
    const router = renderForm()
    const user = await fill(PASSWORD)
    await user.click(screen.getByRole("button", { name: "Create password" }))
    await user.click(
      await screen.findByRole("button", {
        name: "Confirm with Google and create",
      })
    )
    expect(
      await screen.findByRole("button", { name: "Waiting for Google…" })
    ).toBeDisabled()
    expect(screen.getByLabelText("Password")).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(
      await screen.findByText("Google check cancelled. Try again.")
    ).toBeVisible()
    expect(screen.getByLabelText("Password")).toBeEnabled()
    expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD)
    expect(
      screen.getByRole("button", { name: "Confirm with Google and create" })
    ).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    expect(calls).toHaveLength(1)
    expect(router.state.location.pathname).toBe("/create-password")
  })

  it("sends the person to sign in when the server could not keep them signed in", async () => {
    mockPasswordSet(json({ signed_out: true }))
    const router = renderForm()
    const user = await fill(PASSWORD)
    await user.click(screen.getByRole("button", { name: "Create password" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
  })

  it("opens the app when the account already has a password", async () => {
    const calls = mockPasswordSet(
      json(
        {
          error: {
            code: "conflict",
            message: "This account already has a password. Change it instead.",
          },
        },
        409
      )
    )
    const router = renderForm()
    const user = await fill(PASSWORD)
    await user.click(screen.getByRole("button", { name: "Create password" }))
    expect(await screen.findByText("Home page")).toBeVisible()
    expect(router.state.location.pathname).toBe("/")
    expect(refreshSession).toHaveBeenCalled()
    expect(calls).toHaveLength(1)
    expect(screen.queryByText("Password not created")).toBeNull()
  })
})
