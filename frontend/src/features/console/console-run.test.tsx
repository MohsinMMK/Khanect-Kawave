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

import { ConsoleAnnouncements } from "./console-announcements"
import type {
  ConsoleAnnouncement,
  ConsoleOperator,
  ConsoleSignupView,
  ConsoleTeamMember,
} from "./console-api"
import { ConsoleSignup } from "./console-signup"
import { ConsoleTeam } from "./console-team"

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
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
      return (
        routes[`${method} ${url}`]?.() ??
        json({ error: { code: "not_found", message: "not_found" } }, 404)
      )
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

const VIEWER: ConsoleOperator = { ...OPERATOR, role: "viewer" }

function renderAt(path: string, page: ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path,
        component: () => <>{page}</>,
      }),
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
}

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function signupView(): ConsoleSignupView {
  return {
    settings: {
      signup_open: true,
      google_signup_open: false,
      approval_required: true,
      allowed_countries: ["QA", "SA"],
      blocked_email_domains: ["spam.test"],
      maintenance_starts_at: null,
      maintenance_ends_at: null,
      version: 3,
      updated_at: "2026-10-23T08:00:00Z",
      updated_by_name: "Product Owner",
    },
    server: {
      registration_enabled: true,
      email_configured: true,
      google_configured: false,
    },
    signup_open: true,
    google_signup_open: false,
    in_maintenance: false,
  }
}

describe("Console Sign-up", () => {
  it("shows sign-up as shops see it and saves a change with a reason", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/settings": () => json(signupView()),
      "PUT /api/console/settings": () => json({ version: 4 }),
    })
    renderAt("/console/signup", <ConsoleSignup operator={OPERATOR} />)

    expect(await screen.findByText("2 countries")).toBeInTheDocument()
    expect(screen.getByText("Qatar, Saudi Arabia")).toBeInTheDocument()
    expect(screen.getByText("spam.test")).toBeInTheDocument()
    expect(
      screen.getAllByText("Google sign-in is not set up, so it stays closed.")
    ).toHaveLength(1)

    await user.click(screen.getByRole("button", { name: "Change sign-up" }))
    const dialog = await screen.findByRole("dialog", { name: "Change sign-up" })
    await user.click(
      within(dialog).getByRole("switch", {
        name: "New shops wait for approval",
      })
    )
    expect(
      within(dialog).getByText(
        "New shops will start without anyone checking them."
      )
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    expect(within(dialog).getByText("Say why.")).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText("Reason"), "Opening week")
    await user.click(within(dialog).getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Sign-up changed")
    )
    const saved = calls.find((call) => call.method === "PUT")
    expect(saved?.body).toMatchObject({
      approval_required: false,
      allowed_countries: ["QA", "SA"],
      blocked_email_domains: ["spam.test"],
      expected_version: 3,
      reason: "Opening week",
    })
  })

  it("lets a viewer read sign-up without changing it", async () => {
    mockApi({ "GET /api/console/settings": () => json(signupView()) })
    renderAt("/console/signup", <ConsoleSignup operator={VIEWER} />)

    expect(await screen.findByText("2 countries")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Change sign-up" })
    ).not.toBeInTheDocument()
  })
})

function member(overrides: Partial<ConsoleTeamMember>): ConsoleTeamMember {
  return {
    operator_id: "op-1",
    email: "owner@example.test",
    display_name: "Product Owner",
    role: "super_admin",
    status: "active",
    has_authenticator: true,
    created_at: "2026-10-01T08:00:00Z",
    last_sign_in_at: "2026-10-24T07:00:00Z",
    ...overrides,
  }
}

describe("Console Team", () => {
  it("invites a person and turns another one off, never your own row", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/team": () =>
        json({
          members: [
            member({}),
            member({
              operator_id: "op-2",
              email: "sara@example.test",
              display_name: "Sara Ali",
              role: "support",
              has_authenticator: false,
              last_sign_in_at: null,
            }),
          ],
        }),
      "POST /api/console/team": () => json({ operator_id: "op-3" }),
      "POST /api/console/team/op-2/disable": () => json({ status: "disabled" }),
    })
    renderAt("/console/team", <ConsoleTeam operator={OPERATOR} />)

    const table = await screen.findByRole("table", { name: "Console team" })
    expect(within(table).getByText("You")).toBeInTheDocument()
    expect(within(table).getByText("Support")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Actions for Product Owner" })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Invite person" }))
    const invite = await screen.findByRole("dialog", { name: "Invite person" })
    await user.click(
      within(invite).getByRole("button", { name: "Send invitation" })
    )
    expect(
      within(invite).getByText("Enter an email address.")
    ).toBeInTheDocument()
    expect(within(invite).getByText("Enter a name.")).toBeInTheDocument()
    await user.type(within(invite).getByLabelText("Email"), "omar@example.test")
    await user.type(within(invite).getByLabelText("Name"), "Omar Saeed")
    await user.click(within(invite).getByLabelText("Role"))
    await user.click(await screen.findByRole("option", { name: "Viewer" }))
    await user.type(within(invite).getByLabelText("Reason"), "New hire")
    await user.click(
      within(invite).getByRole("button", { name: "Send invitation" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Invitation sent")
    )
    expect(
      calls.find(
        (call) =>
          call.method === "POST" && call.url.endsWith("/api/console/team")
      )?.body
    ).toMatchObject({
      email: "omar@example.test",
      display_name: "Omar Saeed",
      role: "viewer",
      reason: "New hire",
      idempotency_key: expect.any(String),
    })

    // A member opens in the side peek; its ⋯ menu holds the Console actions.
    await user.click(
      screen.getByRole("button", { name: "Open Sara Ali, sara@example.test" })
    )
    const peek = await screen.findByRole("complementary", {
      name: "Sara Ali, Console team",
    })
    await user.click(
      within(peek).getByRole("button", { name: "Actions for Sara Ali" })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Turn off" }))
    const disable = await screen.findByRole("dialog", {
      name: "Turn off Sara Ali",
    })
    await user.type(within(disable).getByLabelText("Reason"), "Left the team")
    await user.click(within(disable).getByRole("button", { name: "Turn off" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Sara Ali is turned off")
    )
  })

  it("shows a viewer the team without changes", async () => {
    mockApi({ "GET /api/console/team": () => json({ members: [member({})] }) })
    renderAt("/console/team", <ConsoleTeam operator={VIEWER} />)

    expect(
      await screen.findByRole("table", { name: "Console team" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Invite person" })
    ).not.toBeInTheDocument()
  })
})

function announcement(
  overrides: Partial<ConsoleAnnouncement>
): ConsoleAnnouncement {
  return {
    announcement_id: "an-1",
    kind: "maintenance",
    audience: "shops",
    business_ids: ["biz-1", "biz-2"],
    country_code: null,
    title_en: "Short pause tonight",
    body_en: "Changes pause for ten minutes.",
    title_ar: "",
    body_ar: "",
    starts_at: "2026-10-24T08:00:00Z",
    ends_at: null,
    dismissible: true,
    created_by_name: "Product Owner",
    created_at: "2026-10-24T07:00:00Z",
    ended_at: null,
    ended_by_name: null,
    dismissed: 4,
    ...overrides,
  }
}

describe("Console Announcements", () => {
  it("lists announcements, publishes one to every shop and ends one", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/announcements": () =>
        json({ announcements: [announcement({})] }),
      "POST /api/console/announcements": () =>
        json({ announcement_id: "an-2" }),
      "POST /api/console/announcements/an-1/end": () =>
        json({ ended_at: "2026-10-24T09:00:00Z" }),
    })
    renderAt(
      "/console/announcements",
      <ConsoleAnnouncements operator={OPERATOR} />
    )

    const table = await screen.findByRole("table", { name: "Announcements" })
    expect(
      within(table).getByDisplayValue("Short pause tonight")
    ).toBeInTheDocument()
    expect(within(table).getByText("2 shops")).toBeInTheDocument()
    expect(within(table).getByText("Showing")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "New announcement" }))
    const create = await screen.findByRole("dialog", {
      name: "New announcement",
    })
    await user.type(within(create).getByLabelText("Reason"), "Release notes")
    await user.click(within(create).getByRole("button", { name: "Publish" }))
    expect(within(create).getByText("Enter this.")).toBeInTheDocument()
    await user.type(
      within(create).getByLabelText("Title in English"),
      "New reports"
    )
    await user.type(
      within(create).getByLabelText("Message in Arabic"),
      "تقارير جديدة"
    )
    await user.click(within(create).getByRole("button", { name: "Publish" }))
    expect(
      within(create).getByText("Add an Arabic title for the Arabic message.")
    ).toBeInTheDocument()
    await user.type(within(create).getByLabelText("Title in Arabic"), "تقارير")
    await user.click(within(create).getByRole("button", { name: "Publish" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Announcement published")
    )
    expect(
      calls.find(
        (call) =>
          call.method === "POST" &&
          call.url.endsWith("/api/console/announcements")
      )?.body
    ).toMatchObject({
      kind: "news",
      audience: "all",
      business_ids: [],
      title_en: "New reports",
      title_ar: "تقارير",
      body_ar: "تقارير جديدة",
      starts_at: null,
      ends_at: null,
      reason: "Release notes",
    })

    // A notice opens in the side peek, where a Super admin ends it.
    await user.click(
      screen.getByRole("button", { name: "Open Short pause tonight" })
    )
    await user.click(
      await screen.findByRole("button", { name: "End Short pause tonight" })
    )
    const end = await screen.findByRole("dialog", {
      name: "End Short pause tonight",
    })
    await user.type(within(end).getByLabelText("Reason"), "Done early")
    await user.click(
      within(end).getByRole("button", { name: "End announcement" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Short pause tonight ended")
    )
  })

  it("shows a viewer the list without new or end", async () => {
    mockApi({
      "GET /api/console/announcements": () =>
        json({ announcements: [announcement({})] }),
    })
    renderAt(
      "/console/announcements",
      <ConsoleAnnouncements operator={VIEWER} />
    )

    expect(
      await screen.findByDisplayValue("Short pause tonight")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "New announcement" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "End Short pause tonight" })
    ).not.toBeInTheDocument()
  })
})
