import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { Role } from "@/lib/types"

import { ProfileSection } from "./settings-profile"

const refreshSession = vi.fn(async () => null)
const authState: {
  role: Role
  managed: boolean
  capabilities?: string[]
} = { role: "cashier", managed: true }

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
      id: "u-1",
      username: "sara",
      role: authState.role,
      ...(authState.capabilities
        ? { capabilities: authState.capabilities }
        : {}),
      ...(authState.managed
        ? {
            identity: {
              kind: "managed",
              email: "sara@example.test",
              email_verified: true,
              display_name: "Sara",
            },
            current_business: {
              business_id: "b-1",
              display_name: "Doha Phones",
            },
            business_context: { membership_version: 3 },
          }
        : {}),
    },
    isLoading: false,
    isError: false,
    refreshSession,
    switchBusiness: vi.fn(async () => undefined),
    switchError: null,
    logout: vi.fn(),
  }),
}))

type Call = { method: string; url: string; body: unknown }

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const sessions = [
  {
    session_id: "s-here",
    business_id: "b-1",
    created_at: "2026-10-01T08:00:00Z",
    expires_at: "2026-11-01T08:00:00Z",
    last_seen_at: "2026-10-12T08:00:00Z",
    current: true,
  },
  {
    session_id: "s-phone",
    business_id: "b-1",
    created_at: "2026-10-03T11:05:00Z",
    expires_at: "2026-11-03T11:05:00Z",
    last_seen_at: "2026-10-11T08:00:00Z",
    current: false,
  },
  {
    session_id: "s-laptop",
    business_id: "b-1",
    created_at: "2026-10-05T06:30:00Z",
    expires_at: "2026-11-05T06:30:00Z",
    last_seen_at: "2026-10-10T08:00:00Z",
    current: false,
  },
]

function mockProfileApi(
  override?: (call: Call) => Response | null | undefined
): Call[] {
  const calls: Call[] = []
  let live = [...sessions]
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      const method = (init?.method ?? "GET").toUpperCase()
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : null
      const call = { method, url, body }
      calls.push(call)
      const custom = override?.(call)
      if (custom) return custom
      if (url.endsWith("/api/auth/sessions") && method === "GET")
        return json({ sessions: live })
      const session = /\/api\/auth\/sessions\/([^/]+)$/.exec(url)
      if (session && method === "DELETE") {
        live = live.filter((item) => item.session_id !== session[1])
        return new Response(null, { status: 204 })
      }
      if (url.endsWith("/api/auth/businesses"))
        return json({
          businesses: [
            {
              business_id: "b-1",
              display_name: "Doha Phones",
              role: "cashier",
            },
          ],
        })
      if (url.endsWith("/api/auth/profile") && method === "PATCH")
        return json({
          id: "u-1",
          username: "sara",
          role: authState.role,
          identity: {
            kind: "managed",
            email: "sara@example.test",
            email_verified: true,
            display_name: "Sara Khan",
          },
        })
      if (url.endsWith("/api/auth/password-change") && method === "POST")
        return json({ signed_out: true })
      return json({ error: { code: "not_found", message: "Not found" } }, 404)
    })
  )
  return calls
}

function renderProfile() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const routeTree = rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/settings/profile",
      component: ProfileSection,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/login",
      component: () => <p>Sign-in page</p>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <p>Home page</p>,
    }),
  ])
  const history = createMemoryHistory({
    initialEntries: ["/settings/profile"],
  })
  const router = createRouter({ routeTree, history })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { history }
}

beforeEach(() => {
  authState.role = "cashier"
  authState.managed = true
  authState.capabilities = undefined
  refreshSession.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Settings › Profile", () => {
  it("saves a managed name through PATCH and reads the session again", async () => {
    const calls = mockProfileApi()
    const user = userEvent.setup()
    renderProfile()

    const name = await screen.findByLabelText("Name")
    expect(name).toHaveValue("Sara")
    expect(screen.getByText("sara@example.test")).toBeVisible()
    expect(screen.getByText("Verified")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    await user.clear(name)
    await user.type(name, "  Sara Khan ")
    expect(screen.getByText("1 unsaved change")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(
        calls.find(
          (call) => call.method === "PATCH" && call.url.endsWith("/profile")
        )?.body
      ).toEqual({ display_name: "Sara Khan" })
    )
    await waitFor(() => expect(refreshSession).toHaveBeenCalled())
    expect(screen.getByLabelText("Name")).toHaveValue("Sara Khan")
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    )
  })

  it("blocks an empty name before sending", async () => {
    const calls = mockProfileApi()
    const user = userEvent.setup()
    renderProfile()

    await user.clear(await screen.findByLabelText("Name"))
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(calls.some((call) => call.method === "PATCH")).toBe(false)
  })

  it("shows a single-shop account's username read-only", async () => {
    authState.managed = false
    authState.role = "owner"
    const calls = mockProfileApi()
    renderProfile()

    expect(await screen.findByText("Username")).toBeVisible()
    expect(screen.getByText("sara")).toBeVisible()
    expect(screen.queryByLabelText("Name")).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByText("Email")).toBeNull()
    expect(screen.queryByText("Leave this shop")).toBeNull()
    expect(
      calls.some((call) => call.url.endsWith("/api/auth/businesses"))
    ).toBe(false)
  })

  it("lists signed-in devices and signs out every other one", async () => {
    const calls = mockProfileApi()
    const user = userEvent.setup()
    renderProfile()

    const list = await screen.findByRole("list", { name: "Signed-in devices" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(3)
    expect(within(list).getByText("This device")).toBeVisible()
    // Qatar time: 11:05 UTC is 14:05 in Doha.
    expect(within(list).getByText(/Signed in 3 Oct 2026, 14:05/)).toBeVisible()
    expect(
      within(list).getAllByRole("button", { name: /^Sign out the device/ })
    ).toHaveLength(2)

    await user.click(
      screen.getByRole("button", { name: "Sign out other devices" })
    )

    await waitFor(() =>
      expect(
        calls
          .filter((call) => call.method === "DELETE")
          .map((call) => call.url.split("/").pop())
      ).toEqual(["s-phone", "s-laptop"])
    )
    expect(await screen.findByText("No other signed-in devices.")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Sign out other devices" })
    ).toBeNull()
    expect(calls.some((call) => call.url.endsWith("/s-here"))).toBe(false)
  })

  it("checks the new password and goes to sign-in after a change", async () => {
    const calls = mockProfileApi()
    const success = vi.spyOn(toast, "success")
    const user = userEvent.setup()
    const { history } = renderProfile()

    await user.click(
      await screen.findByRole("button", { name: "Change password" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Change password",
    })
    expect(
      within(dialog).getByText(/signs you out on every device/i)
    ).toBeVisible()
    await user.type(within(dialog).getByLabelText("Current password"), "old")
    await user.type(within(dialog).getByLabelText("New password"), "short")
    await user.type(
      within(dialog).getByLabelText("Confirm new password"),
      "different"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Change password" })
    )
    expect(within(dialog).getByLabelText("New password")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(
      within(dialog).getByLabelText("New password")
    ).toHaveAccessibleDescription(/Use 15 to 256 characters\./)
    expect(within(dialog).getByText("The passwords don’t match.")).toBeVisible()
    expect(calls.some((call) => call.url.endsWith("/password-change"))).toBe(
      false
    )

    const next = "correct horse battery staple"
    await user.clear(within(dialog).getByLabelText("New password"))
    await user.type(within(dialog).getByLabelText("New password"), next)
    await user.clear(within(dialog).getByLabelText("Confirm new password"))
    await user.type(within(dialog).getByLabelText("Confirm new password"), next)
    await user.click(
      within(dialog).getByRole("button", { name: "Change password" })
    )

    expect(await screen.findByText("Sign-in page")).toBeVisible()
    expect(history.location.pathname).toBe("/login")
    expect(
      calls.find((call) => call.url.endsWith("/password-change"))?.body
    ).toEqual({ current_password: "old", new_password: next })
    expect(success).toHaveBeenCalledWith(
      "Password changed. Sign in with your new password."
    )
    expect(refreshSession).toHaveBeenCalled()
  })

  it("keeps the dialog open when the current password is wrong", async () => {
    mockProfileApi((call) =>
      call.url.endsWith("/password-change")
        ? json(
            {
              error: { code: "unauthorized", message: "Sign in to continue." },
            },
            401
          )
        : null
    )
    const user = userEvent.setup()
    const { history } = renderProfile()

    await user.click(
      await screen.findByRole("button", { name: "Change password" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Change password",
    })
    const next = "correct horse battery staple"
    await user.type(within(dialog).getByLabelText("Current password"), "nope")
    await user.type(within(dialog).getByLabelText("New password"), next)
    await user.type(within(dialog).getByLabelText("Confirm new password"), next)
    await user.click(
      within(dialog).getByRole("button", { name: "Change password" })
    )

    await waitFor(() =>
      expect(within(dialog).getByLabelText("Current password")).toHaveValue("")
    )
    expect(within(dialog).getByLabelText("Current password")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(history.location.pathname).toBe("/settings/profile")
  })

  it("lists the person's effective permissions", async () => {
    authState.capabilities = ["sale_return", "price_override"]
    mockProfileApi()
    const user = userEvent.setup()
    renderProfile()

    await user.click(
      await screen.findByRole("button", { name: "What you can do" })
    )
    const sheet = await screen.findByRole("dialog", { name: "What you can do" })
    expect(within(sheet).getByText("As Cashier in Doha Phones.")).toBeVisible()
    const allowed = sheet.querySelectorAll('[data-allowed="true"]')
    expect(
      Array.from(allowed, (item) => item.getAttribute("data-permission"))
    ).toEqual(["price_override", "sale_return"])
    const returns = sheet.querySelector('[data-permission="sale_return"]')
    expect(returns).toHaveTextContent(/Allowed/)
    const stock = sheet.querySelector('[data-permission="stock_manage"]')
    expect(stock).toHaveAttribute("data-allowed", "false")
    expect(stock).toHaveTextContent(/Not allowed/)
  })
})
