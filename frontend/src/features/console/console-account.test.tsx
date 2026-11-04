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
import type { ReactNode } from "react"
import { toast } from "@/lib/toast"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"

import type { ConsoleOperator, ConsoleSecurity } from "./console-api"
import { ConsoleProfile } from "./console-profile"
import { ConsoleSecurityPage } from "./console-security"
import { ConsoleSetupFlow } from "./console-setup"
import { ConsoleSignInForm } from "./console-sign-in"

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const noContent = () => new Response(null, { status: 204 })

function refusal(code: string, status: number) {
  return json({ error: { code, message: code } }, status)
}

type Call = { method: string; url: string; body: unknown }

/** Answers by `METHOD /path`; anything else is a 404 and is recorded. */
function mockApi(routes: Record<string, () => Response>): Call[] {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      const method = init?.method ?? "GET"
      calls.push({
        method,
        url,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      })
      return routes[`${method} ${url}`]?.() ?? refusal("not_found", 404)
    })
  )
  return calls
}

const OPERATOR: ConsoleOperator = {
  operator_id: "op-1",
  email: "owner@example.test",
  display_name: "Product Owner",
  role: "super_admin",
  locale: "en",
  time_zone: "Asia/Qatar",
  theme: "system",
  photo_version: null,
  session_expires_at: "2026-10-24T20:00:00Z",
  stepped_up_until: null,
  mail_available: true,
  notifications: {
    new_shop: true,
    long_wait: true,
    failed_email: true,
    daily_summary: false,
  },
}

/** Renders `page` at `path`, beside a Console home and its sign-in. */
function renderAt(path: string, page: ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const routes = ["/console/sign-in", "/console/setup", "/console/profile"]
    .filter((at) => at !== path)
    .map((at) =>
      createRoute({
        getParentRoute: () => root,
        path: at,
        component: () => <p>{`page ${at}`}</p>,
      })
    )
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path,
        component: () => <>{page}</>,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/console",
        component: () => <p>Console home</p>,
      }),
      ...routes,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  return router
}

afterEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("Console sign-in", () => {
  it("asks for the authenticator code after the password, then opens the Console", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "POST /api/console/auth/sign-in": () => {
        const body = calls.at(-1)?.body as { code?: string }
        if (!body.code) return refusal("two_factor_required", 401)
        return body.code === "123456"
          ? noContent()
          : refusal("two_factor_invalid", 401)
      },
    })
    const router = renderAt("/console/sign-in", <ConsoleSignInForm />)

    await user.click(await screen.findByRole("button", { name: "Sign in" }))
    expect(await screen.findByText("Enter your email.")).toBeInTheDocument()
    expect(screen.getByText("Enter your password.")).toBeInTheDocument()
    expect(calls).toHaveLength(0)

    await user.type(screen.getByLabelText("Email"), " owner@example.test ")
    await user.type(screen.getByLabelText("Password"), "a long password")
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    const code = await screen.findByLabelText("6-digit code or recovery code")
    await user.type(code, "000000")
    await user.click(screen.getByRole("button", { name: "Verify" }))
    expect(
      await screen.findByText(
        "That code did not work. Check the time on your phone and try the newest code."
      )
    ).toBeInTheDocument()

    await user.clear(code)
    await user.type(code, "123456")
    await user.click(screen.getByRole("button", { name: "Verify" }))
    expect(await screen.findByText("Console home")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/console")
    expect(calls.at(-1)?.body).toEqual({
      email: "owner@example.test",
      password: "a long password",
      code: "123456",
    })
  })

  it("goes back from the code step to email and password with the Back icon", async () => {
    const user = userEvent.setup()
    mockApi({
      "POST /api/console/auth/sign-in": () =>
        refusal("two_factor_required", 401),
    })
    renderAt("/console/sign-in", <ConsoleSignInForm />)
    await user.type(await screen.findByLabelText("Email"), "a@example.test")
    await user.type(screen.getByLabelText("Password"), "pw")
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await screen.findByLabelText("6-digit code or recovery code")
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Email")).toHaveValue("a@example.test")
    expect(screen.getByLabelText("Password")).toHaveValue("")
  })

  it("reads a wrong email or password the same, and starts again when the password stops working", async () => {
    const user = userEvent.setup()
    let step = 0
    mockApi({
      "POST /api/console/auth/sign-in": () =>
        step++ === 0
          ? refusal("two_factor_required", 401)
          : refusal("unauthenticated", 401),
    })
    renderAt("/console/sign-in", <ConsoleSignInForm />)
    await user.type(await screen.findByLabelText("Email"), "a@example.test")
    await user.type(screen.getByLabelText("Password"), "pw")
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await user.type(
      await screen.findByLabelText("6-digit code or recovery code"),
      "123456"
    )
    await user.click(screen.getByRole("button", { name: "Verify" }))

    const alert = await screen.findByRole("alert")
    expect(
      within(alert).getByText(
        "That email and password don’t match a Console account."
      )
    ).toBeInTheDocument()
    // Back on the first step, with the password cleared.
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(screen.queryByLabelText("6-digit code or recovery code")).toBeNull()
  })
})

describe("Console setup link", () => {
  it("chooses a password, adds the app and shows the recovery codes", async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, "", "/console/setup#t=setup-token")
    const calls = mockApi({
      "POST /api/console/auth/setup/inspect": () =>
        json({
          email: "owner@example.test",
          display_name: "Product Owner",
          password_set: false,
        }),
      "POST /api/console/auth/setup/password": () =>
        json({
          secret: "JBSWY3DPEHPK3PXP",
          otpauth_uri: "otpauth://totp/Khanect:owner?secret=JBSWY3DPEHPK3PXP",
        }),
      "POST /api/console/auth/setup/finish": () =>
        json({ recovery_codes: ["aaaa-bbbb", "cccc-dddd"] }),
    })
    const progress = vi.fn()
    renderAt("/console/setup", <ConsoleSetupFlow onProgress={progress} />)

    expect(
      await screen.findByText("Product Owner · owner@example.test")
    ).toBeInTheDocument()
    // The token left the address bar as soon as it was read.
    expect(window.location.hash).toBe("")

    await user.type(screen.getByLabelText("New password"), "short")
    await user.type(screen.getByLabelText("Confirm new password"), "other")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByText("The passwords don’t match.")
    ).toBeInTheDocument()
    expect(
      calls.some((call) => call.url === "/api/console/auth/setup/password")
    ).toBe(false)

    const chosen = "correct horse battery staple"
    await user.clear(screen.getByLabelText("New password"))
    await user.type(screen.getByLabelText("New password"), chosen)
    await user.clear(screen.getByLabelText("Confirm new password"))
    await user.type(screen.getByLabelText("Confirm new password"), chosen)
    await user.click(screen.getByRole("button", { name: "Continue" }))

    // Six digit boxes: the first carries the label and typing moves along.
    await user.type(
      await screen.findByRole("textbox", { name: "6-digit code" }),
      "123456"
    )
    await user.click(screen.getByRole("button", { name: "Finish setup" }))
    expect(await screen.findByText("aaaa-bbbb")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute(
      "href",
      "/console/sign-in"
    )
    expect(calls.map((call) => call.body)).toEqual([
      { token: "setup-token" },
      { token: "setup-token", password: chosen },
      { token: "setup-token", code: "123456" },
    ]) // The page draws one dot per stage: password, authenticator, recovery codes.
    expect(progress.mock.calls.map(([stage]) => stage)).toEqual([null, 0, 1, 2])
  })

  it("asks for the existing password after an authenticator reset", async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, "", "/console/setup#t=reset-token")
    const calls = mockApi({
      "POST /api/console/auth/setup/inspect": () =>
        json({
          email: "owner@example.test",
          display_name: "Product Owner",
          password_set: true,
        }),
      "POST /api/console/auth/setup/password": () =>
        refusal("current_password_wrong", 422),
    })
    renderAt("/console/setup", <ConsoleSetupFlow />)
    await user.type(await screen.findByLabelText("Current password"), "not it")
    expect(screen.queryByLabelText("Confirm new password")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByText(
        "Your current password is not right. Check it and try again."
      )
    ).toBeInTheDocument()
    expect(calls.at(-1)?.body).toEqual({
      token: "reset-token",
      current_password: "not it",
    })
  })

  it("says the link has ended, with or without a token", async () => {
    window.history.replaceState(null, "", "/console/setup#t=used-token")
    mockApi({
      "POST /api/console/auth/setup/inspect": () =>
        refusal("console_link_invalid", 404),
    })
    renderAt("/console/setup", <ConsoleSetupFlow />)
    expect(
      await screen.findByText("This link has expired or was already used")
    ).toBeInTheDocument()
  })
})

describe("Console Profile", () => {
  it("saves a new name on Enter and keeps the email read-only", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "PATCH /api/console/account/profile": noContent,
    })
    renderAt("/console/profile", <ConsoleProfile operator={OPERATOR} />)
    const name = await screen.findByLabelText("Name")
    await user.clear(name)
    await user.type(name, "  Mohsin  {Enter}")
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
        display_name: "Mohsin",
      })
    )
    expect(screen.getByDisplayValue("owner@example.test")).toHaveAttribute(
      "readonly"
    )
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument()
  })

  it("sends the change link with the password and says where to look", async () => {
    const user = userEvent.setup()
    // The server answers 204 No Content once the link is on its way.
    const calls = mockApi({
      "POST /api/console/account/email": noContent,
    })
    renderAt("/console/profile", <ConsoleProfile operator={OPERATOR} />)
    await user.click(await screen.findByRole("button", { name: "Change" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Change your email",
    })
    await user.type(
      within(dialog).getByLabelText("New email"),
      " new@example.test "
    )
    await user.type(
      within(dialog).getByLabelText("Current password"),
      "correct horse"
    )
    await user.click(within(dialog).getByRole("button", { name: "Send link" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Check new@example.test for the link"
      )
    )
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      new_email: "new@example.test",
      current_password: "correct horse",
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("hides Change when Console email cannot send", async () => {
    mockApi({})
    renderAt(
      "/console/profile",
      <ConsoleProfile operator={{ ...OPERATOR, mail_available: false }} />
    )
    expect(await screen.findByLabelText("Name")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull()
  })
})

const SECURITY: ConsoleSecurity = {
  password_set_at: "2026-10-20T08:00:00Z",
  authenticator: {
    enabled_at: "2026-10-20T08:00:00Z",
    recovery_codes_left: 8,
    locked_until: null,
    replacing: false,
  },
  sessions: [
    {
      session_id: "s-1",
      device_name: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      client_ip: "203.0.113.5",
      created_at: "2026-10-24T08:00:00Z",
      last_seen_at: "2026-10-24T09:00:00Z",
      expires_at: "2026-10-24T20:00:00Z",
      current: true,
    },
  ],
  history: [
    {
      action: "sign_in.failed",
      occurred_at: "2026-10-24T07:55:00Z",
      device_name: null,
      client_ip: "198.51.100.7",
    },
    {
      action: "sign_in",
      occurred_at: "2026-10-24T08:00:00Z",
      device_name: null,
      client_ip: "203.0.113.5",
    },
  ],
  stepped_up_until: null,
}

describe("Console Security", () => {
  it("shows the app, sessions and sign-ins, and asks a fresh code before new recovery codes", async () => {
    const user = userEvent.setup()
    let fresh = false
    const calls = mockApi({
      "GET /api/console/account/security": () => json(SECURITY),
      "POST /api/console/auth/step-up": () => {
        fresh = true
        return json({ stepped_up_until: "2026-10-24T09:10:00Z" })
      },
      "POST /api/console/account/recovery-codes": () =>
        fresh
          ? json({ recovery_codes: ["eeee-ffff"] })
          : refusal("step_up_required", 403),
    })
    renderAt("/console/security", <ConsoleSecurityPage operator={OPERATOR} />)

    expect(await screen.findByText(/8 recovery codes left/)).toBeInTheDocument()
    const history = screen.getByRole("list", { name: "Recent sign-ins" })
    expect(within(history).getByText("Sign-in refused")).toBeInTheDocument()
    expect(within(history).getByText(/198\.51\.100\.7/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "New recovery codes" }))
    const dialog = await screen.findByRole("dialog", { name: "Enter a code" })
    await user.type(
      within(dialog).getByLabelText("6-digit code or recovery code"),
      "123456"
    )
    await user.click(within(dialog).getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("eeee-ffff")).toBeInTheDocument()
    expect(
      calls.filter((call) => call.url === "/api/console/account/recovery-codes")
    ).toHaveLength(2)
    expect(toast.error).not.toHaveBeenCalled()
  })
})
