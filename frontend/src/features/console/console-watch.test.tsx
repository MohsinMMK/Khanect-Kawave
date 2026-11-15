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

import { ConsoleActivity } from "./console-activity"
import { ConsoleEmail } from "./console-email"
import { validateActivitySearch } from "./console-route-search"
import type {
  ConsoleActivityEntry,
  ConsoleActivityFilter,
  ConsoleEmailView,
  ConsoleOperator,
  ConsoleSupportRequest,
  ConsoleSystemView,
  ConsoleOverview as Overview,
} from "./console-api"
import { ConsoleOverview } from "./console-overview"
import { ConsoleProfile } from "./console-profile"
import { ConsoleSignIns } from "./console-sign-ins"
import { ConsoleSupport } from "./console-support"
import { ConsoleSystem } from "./console-system"

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}))

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

type Call = { method: string; url: string; body: unknown }

/** Answers by `METHOD /path?query`; anything else is a 404 and is recorded. */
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

/** Renders `page` at `path` beside the Console pages it links to. */
function renderAt(path: string, page: ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const [pathname] = path.split("?")
  const others = [
    "/console",
    "/console/sign-ins",
    "/console/plans",
    "/console/activity",
    "/console/sign-in",
    "/console/email",
    "/console/system",
    "/console/biz-1",
  ]
    .filter((at) => at !== pathname)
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
        path: pathname,
        component: () => <>{page}</>,
      }),
      ...others,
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
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function entry(overrides: Partial<ConsoleActivityEntry>): ConsoleActivityEntry {
  return {
    audit_id: "a-1",
    occurred_at: "2026-10-24T08:00:00Z",
    actor_kind: "operator",
    actor_id: "op-1",
    actor_name: "Product Owner",
    action: "shop.approve",
    target_kind: "business",
    target_id: "biz-1",
    target_name: null,
    business_id: "biz-1",
    shop_name: "Corner Café",
    reason: "Checked the licence",
    before: null,
    after: null,
    device_name: null,
    client_ip: null,
    ...overrides,
  }
}

function overview(days: number): Overview {
  return {
    attention: {
      waiting: 2,
      oldest_waiting_at: "2026-10-20T08:00:00Z",
      failed_creation: 0,
      emails_failed_week: 1,
      people_locked: 1,
      invitations_expiring: 0,
      shops_at_member_limit: 0,
      stalled: 0,
      support_open: 0,
    },
    shops: {
      waiting: 2,
      setup: 3,
      approved: 12,
      declined: 1,
      suspended: 0,
      failed: 0,
    },
    people: {
      active_day: 4,
      active_week: 9,
      active_month: 20,
      signed_in_now: 3,
    },
    signups: { this_week: 5, last_week: 2 },
    trend: Array.from({ length: days }, (_, index) => ({
      day: `2026-${index < 24 ? "10" : "09"}-${String((index % 24) + 1).padStart(2, "0")}`,
      signups: index === 0 ? 4 : 1,
      active_shops: index === 1 ? null : 6,
    })),
    recent: [entry({})],
    system: { backup: "late", credentials_due: 0 },
  }
}

/** The value beside a fact's label in a record section. */
function factValue(label: string) {
  return screen.getByText(label).closest("dt")!.nextElementSibling
}

describe("Console Overview", () => {
  it("lists what needs someone with links, the counts and the trend as a table", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/overview?days=30": () => json(overview(30)),
      "GET /api/console/overview?days=90": () => json(overview(90)),
    })
    renderAt("/console/overview", <ConsoleOverview operator={OPERATOR} />)

    const waiting = await screen.findByRole("link", {
      name: /2 shops waiting for approval/,
    })
    expect(waiting).toHaveAttribute("href", "/console?view=waiting")
    expect(
      screen.getByRole("link", { name: /1 person locked out/ })
    ).toHaveAttribute("href", "/console/sign-ins")
    expect(
      screen.getByRole("link", { name: /1 email failed this week/ })
    ).toHaveAttribute("href", "/console/email")
    expect(
      screen.getByRole("link", { name: /last backup needs a look/ })
    ).toHaveAttribute("href", "/console/system")
    expect(screen.queryByText(/keys? ends? soon/)).not.toBeInTheDocument()
    expect(screen.queryByText(/couldn’t be created/)).not.toBeInTheDocument()

    expect(factValue("Approved")).toHaveTextContent("12")
    expect(factValue("Signed in now")).toHaveTextContent("3")

    const activeTable = screen.getByRole("table", {
      name: "Active shops per day",
    })
    expect(within(activeTable).getAllByRole("row")).toHaveLength(31)
    expect(within(activeTable).getByText("Not counted yet")).toBeInTheDocument()

    expect(screen.getByText("Shop approved")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "See all activity" })
    ).toHaveAttribute("href", "/console/activity")

    await user.click(screen.getByRole("button", { name: "Last 90 days" }))
    await waitFor(() =>
      expect(
        within(
          screen.getByRole("table", { name: "Sign-ups per day" })
        ).getAllByRole("row")
      ).toHaveLength(91)
    )
    expect(calls.map((call) => call.url)).toContain(
      "/api/console/overview?days=90"
    )
  })
})

describe("Console Activity log", () => {
  it("keeps only known filters from the URL", () => {
    expect(
      validateActivitySearch({
        kind: "shops",
        from: "2026-10-01",
        to: "not a date",
        shop: "biz-1",
        extra: "dropped",
      })
    ).toEqual({
      operator: undefined,
      shop: "biz-1",
      person: undefined,
      kind: "shops",
      from: "2026-10-01",
      to: undefined,
    })
    expect(validateActivitySearch({ kind: "everything" }).kind).toBeUndefined()
  })

  it("shows a shop's entries, names its chip and reads the next page", async () => {
    const user = userEvent.setup()
    const onFilterChange = vi.fn()
    const filter: ConsoleActivityFilter = { shop: "biz-1" }
    mockApi({
      "GET /api/console/operators": () =>
        json({
          operators: [
            {
              operator_id: "op-1",
              display_name: "Product Owner",
              email: "owner@example.test",
            },
          ],
        }),
      "GET /api/console/activity?shop=biz-1&limit=50": () =>
        json({
          entries: [
            entry({}),
            entry({
              audit_id: "a-2",
              action: "person.unlock",
              target_kind: "identity",
              target_id: "id-9",
              target_name: "Sara Ali",
              actor_kind: "system",
              actor_id: null,
              actor_name: null,
              reason: null,
            }),
          ],
          next_cursor: "c-2",
        }),
      "GET /api/console/activity?shop=biz-1&cursor=c-2&limit=50": () =>
        json({
          entries: [entry({ audit_id: "a-3", action: "shop.future_thing" })],
          next_cursor: null,
        }),
    })
    renderAt(
      "/console/activity?shop=biz-1",
      <ConsoleActivity
        operator={OPERATOR}
        filter={filter}
        onFilterChange={onFilterChange}
      />
    )

    const table = await screen.findByRole("table", {
      name: "Console activity, newest first",
    })
    // The frame shows at once; the first page's rows follow.
    expect(
      await within(table).findByDisplayValue("Shop approved")
    ).toBeInTheDocument()
    expect(
      within(table).getByText("Sara Ali · Corner Café")
    ).toBeInTheDocument()
    expect(within(table).getByText("Kawave")).toBeInTheDocument()

    // The next 50 come with Load more, below the rows already read.
    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByDisplayValue("Shop future thing")
    ).toBeInTheDocument()
    expect(screen.getByDisplayValue("Shop approved")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()

    await user.click(
      screen.getByRole("button", { name: "Clear Shop filter: Corner Café" })
    )
    expect(onFilterChange).toHaveBeenCalledWith({ shop: undefined })
  })

  it("saves the filtered log as CSV and says when it cannot", async () => {
    const user = userEvent.setup()
    const saved: { name: string; blob: Blob }[] = []
    let lastBlob: Blob | null = null
    Object.assign(URL, {
      createObjectURL: vi.fn((blob: Blob) => {
        lastBlob = blob
        return "blob:csv"
      }),
      revokeObjectURL: vi.fn(),
    })
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        if (lastBlob) saved.push({ name: this.download, blob: lastBlob })
      })
    let exports = 0
    mockApi({
      "GET /api/console/operators": () => json({ operators: [] }),
      "GET /api/console/activity?shop=biz-1&limit=50": () =>
        json({ entries: [entry({})], next_cursor: null }),
      "GET /api/console/activity/export?shop=biz-1": () => {
        exports += 1
        return exports === 1
          ? json(
              { error: { code: "internal", message: "Something went wrong." } },
              500
            )
          : new Response("when,action\n2026-10-17,Shop approved\n", {
              headers: { "Content-Type": "text/csv; charset=utf-8" },
            })
      },
    })
    renderAt(
      "/console/activity?shop=biz-1",
      <ConsoleActivity
        operator={OPERATOR}
        filter={{ shop: "biz-1" }}
        onFilterChange={vi.fn()}
      />
    )
    await screen.findByRole("table", { name: "Console activity, newest first" })

    async function download() {
      await user.click(
        screen.getByRole("button", { name: "Activity log actions" })
      )
      // Download opens CSV, Excel and PDF beside it.
      const menu = await screen.findByRole("menuitem", { name: "Download" })
      menu.focus()
      await user.keyboard("{ArrowRight}")
      await user.click(await screen.findByRole("menuitem", { name: "CSV" }))
    }
    await download()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The download could not be prepared. Try again."
      )
    )
    // The page stays put rather than leaving for the file.
    expect(
      screen.getByRole("table", { name: "Console activity, newest first" })
    ).toBeInTheDocument()

    await download()
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].name).toMatch(/^console-activity-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(await saved[0].blob.text()).toContain("2026-10-17,Shop approved")
    click.mockRestore()
  })
})

describe("Console Sign-ins", () => {
  it("unlocks a person and signs a shop out, each with a reason", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/sign-ins": () =>
        json({
          console_failed_day: 2,
          locked: [
            {
              identity_id: "id-9",
              email: "sara@example.test",
              display_name: "Sara Ali",
              code_locked_until: null,
              sign_in_blocked_until: "2026-10-24T09:00:00Z",
              shops: ["Corner Café"],
            },
          ],
          signed_in: [
            {
              business_id: "biz-1",
              shop_name: "Corner Café",
              internal: false,
              people: 2,
              sessions: 3,
            },
          ],
        }),
      "POST /api/console/people/id-9/unlock": () => json({ unlocked: true }),
      "POST /api/console/shops/biz-1/sign-out": () =>
        json({ sessions_ended: 3 }),
    })
    renderAt("/console/sign-ins", <ConsoleSignIns operator={OPERATOR} />)

    // A locked person opens in the side peek, where Unlock asks why.
    await user.click(
      await screen.findByRole("button", {
        name: "Open Sara Ali, sara@example.test",
      })
    )
    await user.click(
      await screen.findByRole("button", { name: "Unlock Sara Ali" })
    )
    const unlock = screen.getByRole("dialog", {
      name: "Unlock Sara Ali’s sign-in?",
    })
    await user.click(within(unlock).getByRole("button", { name: "Unlock" }))
    expect(within(unlock).getByText("Say why.")).toBeInTheDocument()
    await user.type(within(unlock).getByRole("textbox"), "Called the shop")
    await user.click(within(unlock).getByRole("button", { name: "Unlock" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Sara Ali can sign in again.")
    )
    const unlockCall = calls.find((call) =>
      call.url.endsWith("/people/id-9/unlock")
    )
    expect(unlockCall?.body).toMatchObject({ reason: "Called the shop" })

    await user.click(screen.getByRole("button", { name: "Open Corner Café" }))
    await user.click(
      await screen.findByRole("button", {
        name: "Sign everyone out of Corner Café",
      })
    )
    const signOut = await screen.findByRole("dialog")
    expect(signOut).toHaveTextContent("the owners")
    await user.type(within(signOut).getByRole("textbox"), "Lost tablet")
    await user.click(
      within(signOut).getByRole("button", { name: /Sign everyone out/ })
    )
    await waitFor(() =>
      expect(
        calls.some((call) => call.url.endsWith("/shops/biz-1/sign-out"))
      ).toBe(true)
    )
    expect(toast.success).toHaveBeenCalledWith(
      "3 sessions in Corner Café ended."
    )
  })
})

describe("Console Profile emails", () => {
  it("saves one email choice at a time", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "PATCH /api/console/account/notifications": () =>
        json({ ...OPERATOR.notifications, daily_summary: true }),
    })
    renderAt("/console/profile", <ConsoleProfile operator={OPERATOR} />)

    const summary = await screen.findByRole("switch", {
      name: "Morning summary",
    })
    expect(summary).not.toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Emails fail to send" })
    ).toBeChecked()
    await user.click(summary)
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Email choices saved.")
    )
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
      daily_summary: true,
    })
  })
})

function emailView(
  overrides: Partial<ConsoleEmailView> = {}
): ConsoleEmailView {
  return {
    mail: "resend",
    quota: { used: 12, limit: 100 },
    staff: { used: 3, limit: 40 },
    shop_share: 10,
    pending: 1,
    oldest_pending_at: "2026-10-24T07:00:00Z",
    by_purpose: [
      { purpose: "staff_invitation", sent: 4, waiting: 1, failed: 1 },
    ],
    staff_shops: [{ business_id: "biz-1", shop_name: "Corner Café", used: 3 }],
    failed: [
      {
        id: "mail-1",
        purpose: "staff_invitation",
        recipient: "sara@example.test",
        status: "dead",
        attempts: 5,
        last_error: "mailbox_full",
        created_at: "2026-10-23T09:00:00Z",
        business_id: "biz-1",
        shop_name: "Corner Café",
      },
    ],
    ...overrides,
  }
}

describe("Console Email", () => {
  it("shows the day's budgets, the emails not sent and sends a test", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/email": () => json(emailView()),
      "POST /api/console/email/test": () =>
        json({ sent_to: "owner@example.test" }),
    })
    renderAt("/console/email", <ConsoleEmail operator={OPERATOR} />)

    expect(await screen.findByText("12 of 100")).toBeInTheDocument()
    expect(screen.getByText("Up to 10 for each shop")).toBeInTheDocument()
    const notSent = screen.getByRole("table", {
      name: "Emails that couldn’t be sent this week",
    })
    expect(
      within(notSent).getByDisplayValue("sara@example.test")
    ).toBeInTheDocument()
    // A failed email opens in the side peek, which links to its shop.
    await user.click(
      within(notSent).getByRole("button", { name: "Open sara@example.test" })
    )
    expect(
      await screen.findByRole("link", { name: "Open Corner Café" })
    ).toHaveAttribute("href", "/console/biz-1")

    await user.click(screen.getByRole("button", { name: "Send test email" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Test email sent to owner@example.test."
      )
    )
    const sent = calls.find((call) => call.method === "POST")
    expect(sent?.body).toEqual({ idempotency_key: expect.any(String) })
  })

  it("can't send a test while mail is off and says why", async () => {
    mockApi({
      "GET /api/console/email": () =>
        json(emailView({ mail: "off", failed: [], staff_shops: [] })),
    })
    renderAt("/console/email", <ConsoleEmail operator={OPERATOR} />)

    expect(await screen.findByText(/No email is sent/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Send test email" })
    ).toBeDisabled()
    expect(
      screen.getByText("Every email this week was sent.")
    ).toBeInTheDocument()
  })
})

function systemView(): ConsoleSystemView {
  return {
    release: {
      name: "khanect-20261024",
      commit: "0123456789abcdef0123456789abcdef01234567",
    },
    data: { control_applied: 18, control_latest: 18, shop_latest: 74 },
    database_bytes: 12_400_000,
    jobs: {
      email_pending: 0,
      email_oldest_pending_at: null,
      totals_last_day: "2026-10-23",
    },
    services: {
      mail: "resend",
      google_sign_in: true,
      registration_open: false,
      approver_email: true,
      document_renderer: true,
    },
    backup: {
      state: "late",
      finished_at: "2026-10-22T01:00:00Z",
      size_bytes: 52_000_000,
    },
    credentials: [
      {
        key: "deploy_token",
        expires_on: "2026-11-30",
        days_left: 37,
        level: "soon",
      },
    ],
  }
}

describe("Console Support", () => {
  function request(
    overrides: Partial<ConsoleSupportRequest>
  ): ConsoleSupportRequest {
    return {
      request_id: "r-1",
      topic: "problem",
      message: "The receipt printer stops after one sale.",
      page: "",
      created_at: "2026-10-24T07:00:00Z",
      done_at: null,
      done_by_name: null,
      business_id: "biz-1",
      shop_name: "Corner Café",
      sender_name: "Sara",
      sender_email: "sara@example.test",
      ...overrides,
    }
  }

  it("lists open requests, marks one done once and shows the done ones", async () => {
    const user = userEvent.setup()
    let done = false
    const calls = mockApi({
      "GET /api/console/support?show=open": () =>
        json({ requests: done ? [] : [request({})] }),
      "GET /api/console/support?show=done": () =>
        json({
          requests: [
            request({
              done_at: "2026-10-24T08:00:00Z",
              done_by_name: "Product Owner",
            }),
          ],
        }),
      "POST /api/console/support/r-1/done": () => {
        done = true
        return json({ done: true })
      },
    })
    renderAt("/console/support", <ConsoleSupport operator={OPERATOR} />)
    const table = await screen.findByRole("table", { name: "Open" })
    expect(within(table).getByDisplayValue("Sara")).toBeInTheDocument()
    expect(within(table).getByText("Corner Café")).toBeInTheDocument()
    expect(
      within(table).getByText("Something isn’t working")
    ).toBeInTheDocument()
    // A request opens in the side peek, where it is marked done.
    await user.click(
      within(table).getByRole("button", { name: "Open Sara, Corner Café" })
    )
    const peek = await screen.findByRole("complementary", {
      name: "Sara, Support requests",
    })
    expect(
      within(peek).getByRole("link", { name: "Open Corner Café" })
    ).toHaveAttribute("href", "/console/biz-1")
    await user.click(
      within(peek).getByRole("button", {
        name: "Mark the request from Sara done",
      })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Marked done.")
    )
    expect(
      calls.find((call) => call.url === "/api/console/support/r-1/done")?.body
    ).toEqual({ idempotency_key: expect.any(String) })
    expect(await screen.findByText("No open requests")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Done" }))
    expect(
      (await screen.findAllByText("Done by Product Owner")).length
    ).toBeGreaterThan(0)
  })
})

describe("Console System", () => {
  it("shows the release, data versions, backup and keys", async () => {
    mockApi({ "GET /api/console/system": () => json(systemView()) })
    renderAt("/console/system", <ConsoleSystem operator={OPERATOR} />)

    expect(await screen.findByText("khanect-20261024")).toBeInTheDocument()
    expect(screen.getByText("0123456")).toBeInTheDocument()
    expect(screen.getByText("18 of 18")).toBeInTheDocument()
    expect(screen.getByText("12.4 MB")).toBeInTheDocument()
    expect(screen.getByText("Late")).toBeInTheDocument()
    expect(screen.getByText("52 MB")).toBeInTheDocument()
    expect(screen.getByText("Release key")).toBeInTheDocument()
    expect(screen.getByText("37 days left")).toBeInTheDocument()
    expect(factValue("New shops can register")).toHaveTextContent("Off")
  })
})
