import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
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
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { AppearanceProvider } from "@/lib/appearance-context"
import type { Role } from "@/lib/types"

import { ProfileSection } from "./settings-profile"
import { SecuritySection } from "./settings-security"

const refreshSession = vi.fn(async () => null)
const authState: {
  role: Role
  managed: boolean
  capabilities?: string[]
  signIn?: { password: boolean; google: boolean }
} = { role: "cashier", managed: true }

const confirmWithGoogle = vi.hoisted(() =>
  vi.fn(async (_signal?: AbortSignal) => "google-confirmation-1")
)
vi.mock("@/lib/google-sign-in", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-sign-in")>()),
  confirmWithGoogle,
}))

vi.mock("@/lib/auth", () => {
  const currentUser = () => ({
    id: "u-1",
    username: "sara",
    role: authState.role,
    ...(authState.capabilities ? { capabilities: authState.capabilities } : {}),
    ...(authState.managed
      ? {
          identity: {
            kind: "managed",
            email: "sara@example.test",
            email_verified: true,
            display_name: "Sara",
            ...(authState.signIn ? { sign_in: authState.signIn } : {}),
          },
          current_business: {
            business_id: "b-1",
            display_name: "Doha Phones",
          },
          business_context: { membership_version: 3 },
        }
      : {}),
  })
  return {
    useAuth: () => ({
      user: currentUser(),
      isLoading: false,
      isError: false,
      refreshSession,
      switchBusiness: vi.fn(async () => undefined),
      switchError: null,
      logout: vi.fn(),
    }),
    useOptionalAuthUser: () => currentUser(),
  }
})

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
    user_agent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    current: true,
  },
  {
    session_id: "s-phone",
    business_id: "b-1",
    created_at: "2026-10-03T11:05:00Z",
    expires_at: "2026-11-03T11:05:00Z",
    last_seen_at: "2026-10-11T08:00:00Z",
    user_agent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    current: false,
  },
  {
    session_id: "s-laptop",
    business_id: "b-1",
    created_at: "2026-10-05T06:30:00Z",
    expires_at: "2026-11-05T06:30:00Z",
    last_seen_at: "2026-10-10T08:00:00Z",
    user_agent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
    current: false,
  },
]

function mockProfileApi(
  override?: (call: Call) => Response | Promise<Response> | null | undefined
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
      if (url.endsWith("/api/auth/sessions/sign-out-others")) {
        const others = live.filter((item) => !item.current).length
        live = live.filter((item) => item.current)
        return json({ signed_out: others })
      }
      const session = /\/api\/auth\/sessions\/([^/]+)$/.exec(url)
      if (session && method === "DELETE") {
        live = live.filter((item) => item.session_id !== session[1])
        return new Response(null, { status: 204 })
      }
      if (url.endsWith("/api/staff/avatars")) return json({ avatars: [] })
      if (url.endsWith("/api/auth/two-factor") && method === "GET")
        return json({ enabled: false, recovery_codes_left: 0 })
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

function renderSettings(path: "/settings/profile" | "/settings/security") {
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
      path: "/settings/security",
      component: SecuritySection,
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
    initialEntries: [path],
  })
  const router = createRouter({ routeTree, history })
  render(
    <AppearanceProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppearanceProvider>
  )
  return { history }
}

const renderProfile = () => renderSettings("/settings/profile")
const renderSecurity = () => renderSettings("/settings/security")

beforeEach(() => {
  authState.role = "cashier"
  authState.managed = true
  authState.capabilities = undefined
  authState.signIn = undefined
  refreshSession.mockClear()
  confirmWithGoogle.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Settings › Profile", () => {
  it("blocks an empty name, then saves a managed name through PATCH and reads the session again", async () => {
    const calls = mockProfileApi()
    const user = userEvent.setup()
    renderProfile()

    const first = await screen.findByLabelText("First name")
    const last = screen.getByLabelText("Last name")
    expect(first).toHaveValue("Sara")
    expect(last).toHaveValue("")
    expect(screen.getByLabelText("Email")).toHaveValue("sara@example.test")
    expect(screen.getByText("Verified")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    await user.clear(first)
    // An empty name is blocked before sending.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(calls.some((call) => call.method === "PATCH")).toBe(false)
    await user.type(first, "  Sara")
    await user.type(last, "Khan ")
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
    expect(screen.getByLabelText("First name")).toHaveValue("Sara")
    expect(screen.getByLabelText("Last name")).toHaveValue("Khan")
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    )
  })

  it("shows a single-shop account's username read-only", async () => {
    authState.managed = false
    authState.role = "owner"
    const calls = mockProfileApi()
    renderProfile()

    const username = await screen.findByLabelText("Username")
    expect(username).toHaveValue("sara")
    expect(username).toHaveAttribute("readonly")
    expect(screen.queryByLabelText("First name")).toBeNull()
    expect(screen.queryByLabelText("Email")).toBeNull()
    expect(screen.queryByText("Leave this shop")).toBeNull()
    expect(
      calls.some((call) => call.url.endsWith("/api/auth/businesses"))
    ).toBe(false)
  })

  it("lists signed-in devices by name and signs out every other one", async () => {
    const calls = mockProfileApi()
    const user = userEvent.setup()
    renderSecurity()

    const list = await screen.findByRole("list", { name: "Active sessions" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(3)
    expect(within(list).getByText("Mac · Chrome")).toBeVisible()
    expect(within(list).getByText("iPhone · Safari")).toBeVisible()
    expect(within(list).getByText("Windows PC · Edge")).toBeVisible()
    expect(within(list).getByText(/This device/)).toBeVisible()
    // Qatar time: 11:05 UTC is 14:05 in Doha.
    expect(within(list).getByText(/Signed in 3 Oct 2026, 14:05/)).toBeVisible()
    expect(
      within(list).getAllByRole("button", { name: /^Sign out .*, signed in/ })
    ).toHaveLength(2)

    await user.click(
      screen.getByRole("button", { name: "Sign out all other devices" })
    )
    // The change waits for a confirmation.
    expect(calls.some((call) => call.url.endsWith("/sign-out-others"))).toBe(
      false
    )
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Sign out all other devices",
      })
    )

    // One request signs out every other session on the server.
    await waitFor(() =>
      expect(
        calls.filter((call) => call.url.endsWith("/sign-out-others"))
      ).toHaveLength(1)
    )
    expect(calls.some((call) => call.method === "DELETE")).toBe(false)
    expect(await screen.findByText("No other signed-in devices.")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Sign out all other devices" })
    ).toBeNull()
    expect(calls.some((call) => call.url.endsWith("/s-here"))).toBe(false)
  })

  it("checks the new password, keeps the form on a wrong current password and goes to sign-in after a change", async () => {
    let refuseNext = true
    const calls = mockProfileApi((call) => {
      if (!call.url.endsWith("/password-change") || !refuseNext) return null
      refuseNext = false
      return json(
        { error: { code: "unauthorized", message: "Sign in to continue." } },
        401
      )
    })
    const success = vi.spyOn(toast, "success")
    const user = userEvent.setup()
    const { history } = renderSecurity()

    const dialog = await screen.findByRole("form", { name: "Change password" })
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
      within(dialog).getByRole("button", { name: "Update password" })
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
      within(dialog).getByRole("button", { name: "Update password" })
    )

    // A wrong current password keeps the form and clears that field.
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Current password")).toHaveValue("")
    )
    expect(within(dialog).getByLabelText("Current password")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(history.location.pathname).toBe("/settings/security")
    await user.type(within(dialog).getByLabelText("Current password"), "old")
    await user.click(
      within(dialog).getByRole("button", { name: "Update password" })
    )

    expect(await screen.findByText("Sign-in page")).toBeVisible()
    expect(history.location.pathname).toBe("/login")
    expect(
      calls.filter((call) => call.url.endsWith("/password-change")).at(-1)?.body
    ).toEqual({ current_password: "old", new_password: next })
    // The sign-in page says so itself (`/login?notice=password_changed`).
    expect(history.location.search).toContain("notice=password_changed")
    expect(success).not.toHaveBeenCalledWith(
      "Password changed. Sign in with your new password."
    )
    expect(refreshSession).toHaveBeenCalled()
  })

  it("shows the name and email fields with labels only and no role row", async () => {
    mockProfileApi()
    renderProfile()

    const first = await screen.findByLabelText("First name")
    expect(first).not.toHaveAccessibleDescription()
    expect(screen.getByLabelText("Last name")).not.toHaveAccessibleDescription()
    expect(screen.getByLabelText("Email")).not.toHaveAccessibleDescription()
    expect(screen.queryByText("Role in this shop")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "What you can do" })
    ).not.toBeInTheDocument()
  })
})

function lifecycleStatus(googleSignIn: boolean) {
  return (call: Call) =>
    call.url.endsWith("/api/auth/lifecycle-status")
      ? json({
          registration_enabled: true,
          email_configured: true,
          signup_open: true,
          google_sign_in: googleSignIn,
          google_signup_open: googleSignIn,
        })
      : null
}

describe("Settings › Security › Google", () => {
  it("shows the Google row only when Google is connected or offered", async () => {
    const calls = mockProfileApi(lifecycleStatus(false))
    renderSecurity()
    await screen.findByRole("form", { name: "Change password" })
    await waitFor(() =>
      expect(
        calls.some((call) => call.url.endsWith("/api/auth/lifecycle-status"))
      ).toBe(true)
    )
    expect(
      screen.queryByRole("button", { name: "Connect Google" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Google", { exact: true })).toBeNull()
    expect(screen.queryByText("Sign in with Google")).toBeNull()
    cleanup()

    mockProfileApi(lifecycleStatus(true))
    renderSecurity()
    expect(
      await screen.findByRole("button", { name: "Connect Google" })
    ).toBeVisible()
    expect(
      screen.getByRole("heading", { name: "Sign in with Google" })
    ).toBeVisible()
    expect(screen.queryByText("Connected", { exact: true })).toBeNull()
  })

  it("disconnects Google behind the password, keeps the dialog on a wrong one and goes to sign-in", async () => {
    authState.signIn = { password: true, google: true }
    let refuseNext = true
    const calls = mockProfileApi((call) => {
      if (
        !call.url.endsWith("/api/auth/google/unlink") ||
        call.method !== "POST"
      )
        return null
      if (refuseNext) {
        refuseNext = false
        return json(
          { error: { code: "unauthorized", message: "Sign in again." } },
          401
        )
      }
      return json({ signed_out: true })
    })
    const success = vi.spyOn(toast, "success")
    const user = userEvent.setup()
    const { history } = renderSecurity()

    expect(await screen.findByText("Connected", { exact: true })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Connect Google" })
    ).not.toBeInTheDocument()
    // Connected: the row does not need the lifecycle status.
    expect(
      calls.some((call) => call.url.endsWith("/api/auth/lifecycle-status"))
    ).toBe(false)
    await user.click(screen.getByRole("button", { name: "Disconnect" }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Disconnect Google?",
    })
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }))
    expect(
      within(dialog).getByLabelText("Current password")
    ).toHaveAccessibleDescription("Enter your current password.")
    expect(calls.some((call) => call.url.endsWith("/google/unlink"))).toBe(
      false
    )

    await user.type(within(dialog).getByLabelText("Current password"), "nope")
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }))
    expect(
      await within(dialog).findByText("Google not disconnected")
    ).toBeVisible()
    expect(within(dialog).getByLabelText("Current password")).toHaveValue("")
    expect(history.location.pathname).toBe("/settings/security")

    await user.type(
      within(dialog).getByLabelText("Current password"),
      "Current-password-2026!"
    )
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }))

    expect(await screen.findByText("Sign-in page")).toBeVisible()
    expect(history.location.pathname).toBe("/login")
    expect(
      calls
        .filter((call) => call.url.endsWith("/api/auth/google/unlink"))
        .at(-1)?.body
    ).toEqual({ current_password: "Current-password-2026!" })
    expect(success).toHaveBeenCalledWith(
      "Google disconnected. Sign in with your password."
    )
    expect(refreshSession).toHaveBeenCalled()
  })
})

describe("Settings › Security › Two-factor", () => {
  it("is offered when Google is connected too", async () => {
    authState.signIn = { password: true, google: true }
    mockProfileApi()
    renderSecurity()
    expect(
      await screen.findByRole("switch", {
        name: "Ask for a code when I sign in",
      })
    ).toBeVisible()
  })

  it("asks for the password before it shows the setup code", async () => {
    const calls = mockProfileApi((call) => {
      if (!call.url.endsWith("/api/auth/two-factor/setup")) return null
      const given = (call.body as { current_password: string }).current_password
      return given === "Right-password-2026!"
        ? json({ secret: "ABCDEFGH", otpauth_uri: "otpauth://totp/x" })
        : json({ error: { code: "unauthenticated", message: "No." } }, 401)
    })
    const user = userEvent.setup()
    renderSecurity()
    await user.click(
      await screen.findByRole("switch", {
        name: "Ask for a code when I sign in",
      })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Turn on two-factor sign-in",
    })
    const password = within(dialog).getByLabelText("Your current password")
    await user.type(password, "Wrong-password-2026!{Enter}")
    expect(
      await within(dialog).findByText(
        "Your current password is not right. Check it and try again."
      )
    ).toBeVisible()
    expect(password).toHaveValue("")
    await user.type(password, "Right-password-2026!{Enter}")
    expect(await within(dialog).findByText("ABCDEFGH")).toBeVisible()
    expect(
      calls.filter((call) => call.url.endsWith("/two-factor/setup"))
    ).toHaveLength(2)
  })

  it("keeps Turn off open while the code is checked and says when wrong codes paused it", async () => {
    let answer: (response: Response) => void = () => undefined
    const calls = mockProfileApi((call) => {
      if (call.url.endsWith("/api/auth/two-factor") && call.method === "GET")
        return json({ enabled: true, recovery_codes_left: 8 })
      if (call.url.endsWith("/api/auth/two-factor/disable"))
        return new Promise<Response>((resolve) => {
          answer = resolve
        })
      return null
    })
    const user = userEvent.setup()
    renderSecurity()

    await user.click(
      await screen.findByRole("switch", {
        name: "Ask for a code when I sign in",
      })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Turn off two-factor sign-in",
    })
    await user.type(
      within(dialog).getByLabelText("6-digit code or recovery code"),
      "123456"
    )
    await user.click(within(dialog).getByRole("button", { name: "Turn off" }))
    await waitFor(() =>
      expect(
        calls.some((call) => call.url.endsWith("/api/auth/two-factor/disable"))
      ).toBe(true)
    )
    // While the code is checked the dialog cannot be dismissed.
    expect(
      within(dialog).queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(dialog).toBeInTheDocument()

    answer(
      json({ error: { code: "two_factor_locked", message: "Locked." } }, 429)
    )
    expect(
      await within(dialog).findByText(
        "Too many wrong codes. Wait 15 minutes and try again."
      )
    ).toBeVisible()
    expect(
      within(dialog).getByRole("button", { name: "Close" })
    ).toBeInTheDocument()
  })
})

describe("Settings › Profile › Leave asks for the password", () => {
  async function openLeaveDialog() {
    const user = userEvent.setup()
    const view = renderProfile()
    await user.click(
      await screen.findByRole("button", { name: "Leave this shop" })
    )
    const dialog = await screen.findByRole("alertdialog", {
      name: "Leave Doha Phones?",
    })
    return { user, dialog, ...view }
  }

  // A Google-only person never reaches this dialog: the app sends them to
  // `/create-password` first, and the server refuses `password_required`.
  it("asks a person with a password and a Google link for the password, never Google", async () => {
    authState.signIn = { password: true, google: true }
    const calls = mockProfileApi((call) =>
      call.url.endsWith("/api/business/leave") && call.method === "POST"
        ? json({ status: "revoked", membership_version: 4 })
        : null
    )
    const { user, dialog, history } = await openLeaveDialog()
    expect(within(dialog).getByLabelText("Current password")).toBeVisible()
    expect(within(dialog).queryByText("Confirm with Google")).toBeNull()
    await user.type(
      within(dialog).getByLabelText("Current password"),
      "Current-password-2026!"
    )
    await user.click(within(dialog).getByRole("button", { name: "Leave shop" }))

    expect(await screen.findByText("Home page")).toBeVisible()
    expect(history.location.pathname).toBe("/")
    expect(confirmWithGoogle).not.toHaveBeenCalled()
    const leave = calls.find((call) => call.url.endsWith("/api/business/leave"))
    expect(leave?.body).toMatchObject({
      expected_membership_version: 3,
      current_password: "Current-password-2026!",
    })
    expect(leave?.body).not.toHaveProperty("google_confirmation")
  })
})

describe("Settings › Profile › Shops", () => {
  it("marks a paused shop in the list", async () => {
    mockProfileApi((call) =>
      call.url.endsWith("/api/auth/businesses")
        ? json({
            businesses: [
              {
                business_id: "b-1",
                display_name: "Doha Phones",
                role: "cashier",
              },
              {
                business_id: "b-2",
                display_name: "Wakra Phones",
                role: "cashier",
                suspended: true,
              },
            ],
          })
        : null
    )
    renderProfile()

    const list = await screen.findByRole("list", { name: "Shops" })
    expect(await within(list).findByText("Cashier · Paused")).toBeVisible()
    expect(within(list).getAllByText("Cashier · Paused")).toHaveLength(1)
    expect(within(list).getByText("Cashier")).toBeVisible()
  })
})
