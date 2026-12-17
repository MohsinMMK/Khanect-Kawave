import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  isNotFound,
  isRedirect,
  Outlet,
  RouterProvider,
  useNavigate,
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
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { openToolbarSearch } from "@/test/toolbar-search"
import { Route as ConsoleRoute } from "@/routes/console"
import { translate } from "@/lib/i18n/i18n"
import { useBatchedSearchPatch } from "@/lib/route-search"
import { ApiRequestError } from "@/lib/http"

import {
  isWaitingForApproval,
  type ConsoleOperator,
  type ConsoleShop,
  type ConsoleShopDetail,
} from "./console-api"
import {
  formatRelativeTime,
  lastActiveLabel,
  type ConsoleWords,
} from "./console-format"
import { ConsoleHome } from "./console-home"
import { ConsolePageFrame } from "./console-page-frame"
import { ConsolePlans } from "./console-plans"
import { validateConsoleSearch, type ConsoleSearch } from "./console-register"
import { ConsoleShopDetailPage } from "./console-shop-detail"

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => "loading"),
    dismiss: vi.fn(),
  },
}))

const NOW = new Date("2026-10-17T12:00:00Z").getTime()

const SUPER_ADMIN: ConsoleOperator = {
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

const EN: ConsoleWords = {
  language: "en",
  t: (key, values) => translate("en", key, values),
}

function shop(overrides: Partial<ConsoleShop> = {}): ConsoleShop {
  return {
    business_id: "b-1",
    shop_name: "Corner Mobiles",
    status: "ready",
    access_status: "pending",
    setup_finished: true,
    owner_email: "sara@example.test",
    owner_name: "Sara Ali",
    members_active: 1,
    members_total: 2,
    created_at: "2026-10-10T08:00:00Z",
    requested_at: "2026-10-17T10:00:00Z",
    approved_at: null,
    approved_via: null,
    last_seen_at: "2026-10-17T11:00:00Z",
    declined_at: null,
    decline_reason: null,
    rerequest_count: 0,
    info_requested_at: null,
    suspended_at: null,
    suspended_reason: null,
    closed_at: null,
    internal: false,
    last_error: "",
    setup_nudged_at: null,
    last_export_at: null,
    ...overrides,
  }
}

const SHOPS: ConsoleShop[] = [
  shop(),
  shop({
    business_id: "b-2",
    shop_name: "Old Town Phones",
    access_status: "approved",
    owner_email: "omar@example.test",
    owner_name: "Omar",
    members_active: 3,
    members_total: 3,
    approved_at: "2026-10-12T08:00:00Z",
    approved_via: "link",
    last_seen_at: null,
  }),
  shop({
    business_id: "b-3",
    shop_name: "Half Done",
    setup_finished: false,
    status: "provisioning",
    requested_at: null,
    owner_email: "lina@example.test",
    owner_name: "Lina",
  }),
]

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
        json({ error: { code: "not_found", message: "Not found." } }, 404)
      )
    })
  )
  return calls
}

function renderConsole(
  path: string,
  client = new QueryClient(),
  { frame = false }: { frame?: boolean } = {}
) {
  const root = createRootRoute({
    component: () =>
      frame ? (
        <ConsolePageFrame>
          <Outlet />
        </ConsolePageFrame>
      ) : (
        <Outlet />
      ),
  })
  const detailRoute = createRoute({
    getParentRoute: () => root,
    path: "/console/$businessId",
    component: function Detail() {
      return (
        <ConsoleShopDetailPage
          businessId={detailRoute.useParams().businessId}
        />
      )
    },
  })
  const homeRoute = createRoute({
    getParentRoute: () => root,
    path: "/console",
    validateSearch: validateConsoleSearch,
    component: function Home() {
      const search = homeRoute.useSearch()
      const navigate = useNavigate()
      const writeSearch = useBatchedSearchPatch<ConsoleSearch>(
        (patch) =>
          void navigate({
            to: "/console",
            search: ((previous: ConsoleSearch) => ({
              ...previous,
              ...patch,
            })) as never,
            replace: true,
          })
      )
      // No `onSearchPush`: the memory history has no window history for
      // the full page's Back to return through, so Back closes in place.
      return <ConsoleHome search={search} onSearchChange={writeSearch} />
    },
  })
  const plansRoute = createRoute({
    getParentRoute: () => root,
    path: "/console/plans",
    component: () => <ConsolePlans operator={SUPER_ADMIN} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([homeRoute, plansRoute, detailRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={client}>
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
  document.documentElement.dir = "ltr"
  document.documentElement.lang = "en"
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe("console formatting", () => {
  it("says how long ago in plain words and which shops wait", () => {
    expect(formatRelativeTime("2026-10-17T11:59:40Z", NOW, EN)).toBe("just now")
    expect(formatRelativeTime("2026-10-17T11:55:00Z", NOW, EN)).toBe(
      "5 minutes ago"
    )
    expect(formatRelativeTime("2026-10-17T10:00:00Z", NOW, EN)).toBe(
      "2 hours ago"
    )
    expect(formatRelativeTime("2026-10-16T11:00:00Z", NOW, EN)).toBe(
      "yesterday"
    )
    expect(formatRelativeTime("2026-08-01T11:00:00Z", NOW, EN)).toBe(
      "on 1 Aug 2026"
    )
    expect(lastActiveLabel(null, NOW, EN)).toBe("Not opened yet")
    // Only shops that finished setup and are not approved wait.
    expect(
      SHOPS.filter(isWaitingForApproval).map((s) => s.business_id)
    ).toEqual(["b-1"])
  })
})

describe("ConsoleHome", () => {
  it("lists every shop with where each stands and finds them by owner or email", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
    })
    const router = renderConsole("/console")

    expect(
      await screen.findByRole("heading", { level: 1, name: "Shops" })
    ).toBeInTheDocument()
    const table = await screen.findByRole("table", { name: "All shops" })
    expect(
      within(table).getByRole("button", {
        name: "Open Corner Mobiles, Sara Ali",
      })
    ).toBeInTheDocument()
    expect(
      within(table).getByRole("button", { name: "Open Old Town Phones, Omar" })
    ).toBeInTheDocument()
    expect(
      within(table).getByRole("button", { name: "Open Half Done, Lina" })
    ).toBeInTheDocument()
    expect(
      within(table).getByDisplayValue("Corner Mobiles")
    ).toBeInTheDocument()
    expect(within(table).getByText("Waiting")).toBeInTheDocument()
    expect(within(table).getByText("Approved")).toBeInTheDocument()
    expect(within(table).getByText("Still setting up")).toBeInTheDocument()
    expect(within(table).getByText("Sara Ali")).toBeInTheDocument()
    expect(within(table).getByText("Not opened yet")).toBeInTheDocument()
    expect(within(table).getAllByText("10 Oct 2026")).toHaveLength(3)
    // The old Approvals and Shops tabs are saved views of the one register.
    for (const name of [
      "All shops",
      "Waiting for approval",
      "Still setting up",
      "Over 30 days",
      "Declined",
      "Approved",
      "Suspended",
      "Failed",
    ])
      expect(screen.getByRole("button", { name })).toBeInTheDocument()

    // Search finds shops by owner or email.
    await user.type(await openToolbarSearch(user, "Search shops"), "omar")
    await waitFor(() =>
      expect(screen.queryByDisplayValue("Corner Mobiles")).toBeNull()
    )
    expect(screen.getByDisplayValue("Old Town Phones")).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ q: "omar" })
    )
  })

  it("keeps approvals on their own sidebar page, opening the matching saved view", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/summary": () => json({ waiting: 1 }),
    })
    const router = renderConsole("/console", new QueryClient(), {
      frame: true,
    })
    expect(
      await screen.findByRole("table", { name: "All shops" })
    ).toBeInTheDocument()
    const pages = screen.getByRole("navigation", { name: "Console pages" })
    expect(within(pages).getByRole("link", { name: "Shops" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    const approvals = await within(pages).findByRole("link", {
      name: "Approvals, 1 waiting",
    })
    expect(approvals).toHaveAttribute("href", "/console?view=waiting")

    // The link's view opens the matching saved view once and leaves the URL.
    await user.click(approvals)
    expect(
      await screen.findByRole("heading", { level: 1, name: "Approvals" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("view")
    )
    expect(approvals).toHaveAttribute("aria-current", "page")
    const waiting = await screen.findByRole("table", {
      name: "Waiting for approval",
    })
    expect(
      within(waiting).getByDisplayValue("Corner Mobiles")
    ).toBeInTheDocument()
    expect(within(waiting).queryByDisplayValue("Half Done")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Still setting up" }))
    expect(
      within(
        await screen.findByRole("table", { name: "Still setting up" })
      ).getByDisplayValue("Half Done")
    ).toBeInTheDocument()

    // Shops goes back to every shop.
    await user.click(within(pages).getByRole("link", { name: "Shops" }))
    expect(
      await screen.findByRole("table", { name: "All shops" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { level: 1, name: "Shops" })
    ).toBeInTheDocument()
    // The Console has no way into a shop's app.
    expect(screen.queryByRole("link", { name: "Back to app" })).toBeNull()
  })

  it("searches pages and shops with ⌘K and keeps the account at the foot", async () => {
    const user = userEvent.setup()
    const operator: ConsoleOperator = {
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
      notifications: SUPER_ADMIN.notifications,
    }
    const calls = mockApi({
      "GET /api/console/auth/me": () => json({ operator }),
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/summary": () => json({ waiting: 1 }),
      "PATCH /api/console/account/profile": () =>
        new Response(null, { status: 204 }),
      "POST /api/console/auth/sign-out": () =>
        new Response(null, { status: 204 }),
    })
    // The search list measures itself and scrolls its choice into view.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    if (typeof Element.prototype.scrollIntoView !== "function") {
      Element.prototype.scrollIntoView = () => undefined
    }
    const router = renderConsole("/console", new QueryClient(), {
      frame: true,
    })
    await screen.findByRole("table", { name: "All shops" })

    // ⌘K finds a shop by its owner's email and opens it in the register.
    await user.keyboard("{Meta>}k{/Meta}")
    const search = await screen.findByRole("dialog", {
      name: "Search the Console",
    })
    await user.type(within(search).getByRole("combobox"), "omar@")
    expect(within(search).queryByText("Corner Mobiles")).toBeNull()
    await user.click(within(search).getByText("Old Town Phones"))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ shop: "b-2" })
    )
    expect(
      await screen.findByRole("complementary", { name: /Old Town Phones/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("dialog", { name: "Search the Console" })
    ).toBeNull()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("shop")
    )

    // The account menu saves a theme to the account and signs out.
    await user.click(
      await screen.findByRole("button", {
        name: /^Account menu for Product Owner,/,
      })
    )
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Profile" })
    ).toHaveAttribute("href", "/console/profile")
    await user.click(
      within(
        within(menu).getByRole("group", { name: "Color theme" })
      ).getByRole("menuitemradio", { name: "Dark" })
    )
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
        theme: "dark",
      })
    )
    // The menu stays open after a theme choice.
    await user.click(within(menu).getByRole("menuitem", { name: "Sign out" }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/console/sign-in")
    )
    expect(
      calls.some(
        (call) =>
          call.method === "POST" && call.url === "/api/console/auth/sign-out"
      )
    ).toBe(true)
  })

  it("opens a shop in the side peek with its actions", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/shops/b-1": () => json(detail()),
    })
    const router = renderConsole("/console")
    await user.click(
      await screen.findByRole("button", {
        name: "Open Corner Mobiles, Sara Ali",
      })
    )
    const sheet = await screen.findByRole("complementary", {
      name: "Corner Mobiles, Shop",
    })
    expect(router.state.location.search).toMatchObject({ shop: "b-1" })
    // The register's columns are the peek's properties, and only show.
    expect(
      within(sheet).getByRole("list", { name: "Details" })
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("textbox", { name: "Shop" })
    ).toHaveAttribute("readonly")
    expect(
      within(sheet).getByRole("link", { name: "Email sara@example.test" })
    ).toHaveAttribute("href", "mailto:sara@example.test")
    expect(
      await within(sheet).findByRole("link", { name: "Call +974 5555 0100" })
    ).toHaveAttribute("href", "tel:+97455550100")
    expect(
      await within(sheet).findByRole("region", { name: "Setup details" })
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("button", { name: "More shop actions" })
    ).toBeInTheDocument()

    await user.click(
      within(sheet).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Approve Corner Mobiles?" })
    ).toBeInTheDocument()
    // Opening the dialog approves nothing by itself.
    expect(calls.some((call) => call.method === "POST")).toBe(false)
  })

  it("opens a shop as a full page in place of the list when the viewer chose Full page", async () => {
    window.localStorage.setItem("kawave.console.shop-layout", "page")
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/shops/b-1": () => json(detail()),
    })
    const router = renderConsole("/console")
    await user.click(
      await screen.findByRole("button", {
        name: "Open Corner Mobiles, Sara Ali",
      })
    )
    const [page] = await screen.findAllByRole("region", { name: "Shop" })
    expect(router.state.location.search).toMatchObject({ shop: "b-1" })
    expect(screen.queryByRole("complementary")).toBeNull()
    expect(screen.queryByRole("table", { name: "All shops" })).toBeNull()
    expect(
      within(page).getByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("region", { name: "Users" })
    ).toBeInTheDocument()
  })

  it("shows only the row's facts when the shop's detail cannot load", async () => {
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/shops/b-1": () =>
        json(
          { error: { code: "internal", message: "Something went wrong." } },
          500
        ),
    })
    renderConsole("/console?shop=b-1")
    const sheet = await screen.findByRole("complementary", {
      name: "Corner Mobiles, Shop",
    })
    expect(
      await within(sheet).findByText("We couldn’t load this shop")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("list", { name: "Details" })
    ).toBeInTheDocument()
    // A failed load is not a shop with no setup or no users.
    expect(
      within(sheet).queryByText("Setup details aren’t available yet.")
    ).toBeNull()
    expect(within(sheet).queryByText("No users yet.")).toBeNull()
    expect(within(sheet).queryByRole("tab", { name: "Users" })).toBeNull()
  })

  it("offers a retry when the list cannot load, and keeps it when a refresh fails", async () => {
    const user = userEvent.setup()
    const client = new QueryClient()
    let failing = true
    mockApi({
      "GET /api/console/shops": () =>
        failing
          ? json(
              { error: { code: "internal", message: "Something went wrong." } },
              500
            )
          : json({ shops: SHOPS }),
    })
    renderConsole("/console", client)
    expect(
      await screen.findByText("We couldn’t load the shops")
    ).toBeInTheDocument()

    failing = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByDisplayValue("Old Town Phones")
    ).toBeInTheDocument()

    failing = true
    await client.refetchQueries()
    expect(
      await screen.findByText("We couldn’t refresh the shops")
    ).toBeInTheDocument()
    expect(screen.getByDisplayValue("Old Town Phones")).toBeInTheDocument()
    expect(screen.queryByText("We couldn’t load the shops")).toBeNull()

    failing = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(screen.queryByText("We couldn’t refresh the shops")).toBeNull()
    )
  })

  it("says the session ended, with no retry, on a 404 at load or refresh", async () => {
    // The endpoints answer 404 once the Console session has ended.
    for (const goneAtFirst of [true, false]) {
      const client = new QueryClient()
      let gone = goneAtFirst
      const calls = mockApi({
        "GET /api/console/shops": () =>
          gone
            ? json({ error: { code: "not_found", message: "Not found." } }, 404)
            : json({ shops: SHOPS }),
      })
      renderConsole("/console", client)
      if (!goneAtFirst) {
        expect(
          await screen.findByDisplayValue("Old Town Phones")
        ).toBeInTheDocument()
        gone = true
        await client.refetchQueries()
      }
      expect(
        await screen.findByText("Your Console session ended")
      ).toBeInTheDocument()
      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
        "href",
        "/console/sign-in"
      )
      expect(screen.queryByDisplayValue("Old Town Phones")).toBeNull()
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      expect(
        screen.queryByText(/We couldn’t (load|refresh) the shops/)
      ).toBeNull()
      const shopReads = calls.filter(
        (call) => call.url === "/api/console/shops"
      )
      expect(shopReads).toHaveLength(goneAtFirst ? 1 : 2)
      cleanup()
      vi.unstubAllGlobals()
    }
  })
})

function detail(overrides: Partial<ConsoleShopDetail> = {}): ConsoleShopDetail {
  return {
    shop: shop(),
    setup: {
      business_profile: "electronics",
      base_currency: "QAR",
      tax_status: "not_configured",
      business_address: "Souq Waqif, Doha",
      business_phone: "+974 5555 0100",
      business_email: null,
      onboarding_completed_at: "2026-10-17T10:00:00Z",
    },
    members: [
      {
        identity_id: "i-1",
        email: "sara@example.test",
        display_name: "Sara Ali",
        role: "admin",
        status: "active",
        joined_at: "2026-10-10T08:00:00Z",
        last_seen_at: "2026-10-17T11:00:00Z",
        membership_version: 1,
        account_active: true,
        two_factor_on: false,
        two_factor_locked: false,
        sign_in_locked: false,
        setup_pending: false,
        sessions_open: 0,
        permissions: null,
      },
      {
        identity_id: "i-2",
        email: "kamal@example.test",
        display_name: "Kamal",
        role: "cashier",
        status: "suspended",
        joined_at: "2026-10-11T08:00:00Z",
        last_seen_at: null,
        membership_version: 1,
        account_active: true,
        two_factor_on: false,
        two_factor_locked: false,
        sign_in_locked: false,
        setup_pending: false,
        sessions_open: 2,
        permissions: {
          permissions: [
            {
              key: "sale_return",
              allowed: false,
              default: false,
              adjustable: true,
            },
          ],
          permissions_version: 3,
        },
      },
    ],
    invitations: [],
    limits: {
      plan: {
        plan_id: "starter",
        name: "Starter",
        features: ["document_email"],
        max_members: 3,
        max_owners: 1,
        max_accountants: null,
        max_cashiers: null,
        max_locations: 1,
        max_products: null,
        max_document_emails_per_day: null,
        trial_plan_id: null,
        trial_ends_at: null,
        trial_ended: false,
      },
      limits: [
        {
          limit: "members",
          allowed: 5,
          used: 2,
          extra: 2,
          extra_ends_at: null,
        },
        {
          limit: "locations",
          allowed: 1,
          used: 1,
          extra: null,
          extra_ends_at: null,
        },
        {
          limit: "products",
          allowed: null,
          used: 40,
          extra: null,
          extra_ends_at: null,
        },
      ],
    },
    ...overrides,
  }
}

const stepUpRequired = () =>
  json(
    {
      error: {
        code: "step_up_required",
        message: "Enter a code from your authenticator app.",
      },
    },
    403
  )

/** Opens the approve dialog, gives a reason and sends it. */
async function approveWithReason(
  user: ReturnType<typeof userEvent.setup>,
  reason = "Owner called to confirm"
) {
  await user.click(await screen.findByRole("button", { name: "Approve shop" }))
  const dialog = await screen.findByRole("dialog")
  await user.type(within(dialog).getByLabelText("Reason"), reason)
  await user.click(within(dialog).getByRole("button", { name: "Approve shop" }))
  return dialog
}

describe("ConsoleShopDetailPage", () => {
  it("shows the shop, its setup and users, asks for the password, approves, and refreshes", async () => {
    const user = userEvent.setup()
    let approved = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            shop: shop(approved ? { access_status: "approved" } : {}),
          })
        ),
      "POST /api/console/shops/b-1/approve": () => {
        approved = true
        return json({ approved: true })
      },
    })
    renderConsole("/console/b-1")

    expect(
      await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()
    // The register's columns are the page's properties.
    const facts = screen.getByRole("list", { name: "Details" })
    expect(within(facts).getByText("Sara Ali")).toBeInTheDocument()
    expect(within(facts).getByText("sara@example.test")).toBeInTheDocument()
    const setup = screen.getByRole("region", { name: "Setup details" })
    expect(
      within(setup).getByText("Phones and electronics")
    ).toBeInTheDocument()
    expect(within(setup).getByText("QAR")).toBeInTheDocument()
    expect(within(setup).getByText("Not configured")).toBeInTheDocument()
    expect(within(setup).getByText("Souq Waqif, Doha")).toBeInTheDocument()
    expect(within(setup).getByText("Not given")).toBeInTheDocument()

    const users = screen.getByRole("region", { name: "Users" })
    expect(within(users).getByText("Sara Ali")).toBeInTheDocument()
    const sara = within(users).getByRole("row", { name: /Sara Ali/ })
    expect(within(sara).getByText("sara@example.test")).toBeInTheDocument()
    expect(within(sara).getByText("Owner")).toBeInTheDocument()
    const kamal = within(users).getByRole("row", { name: /Kamal/ })
    expect(within(kamal).getByText("kamal@example.test")).toBeInTheDocument()
    expect(within(kamal).getByText("Cashier")).toBeInTheDocument()
    expect(within(kamal).getByText("Suspended")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Approve shop" })
    ).toBeInTheDocument()

    await user.click(
      await screen.findByRole("button", { name: "Approve shop" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Approve Corner Mobiles?",
    })
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await within(dialog).findByText("Say why you’re approving this shop.")
    ).toBeInTheDocument()
    expect(calls.some((call) => call.method === "POST")).toBe(false)

    await user.type(
      within(dialog).getByLabelText("Reason"),
      "  Owner called to confirm  "
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is approved. They can open their shop now."
      )
    )
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      reason: "Owner called to confirm",
      idempotency_key: expect.any(String),
    })
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Approve shop" })).toBeNull()
    )
    expect(screen.getAllByText("Approved").length).toBeGreaterThan(0)
  })

  it("goes back to the shops when opened directly, and to the list's sheet when Drawer is chosen", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/shops/b-1": () => json(detail()),
    })
    const router = renderConsole("/console/b-1")
    const [page] = await screen.findAllByRole("region", { name: "Shop" })
    await user.click(within(page).getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("table", { name: "All shops" })
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/console")
    cleanup()

    renderConsole("/console/b-1")
    await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    const [again] = screen.getAllByRole("region", { name: "Shop" })
    await user.click(within(again).getByRole("button", { name: "Layout" }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: /Drawer/ })
    )
    expect(
      await screen.findByRole("complementary", { name: "Corner Mobiles, Shop" })
    ).toBeInTheDocument()
  })

  it("says the shop was already approved when the server says so", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () => json({ approved: false }),
    })
    renderConsole("/console/b-1")
    await approveWithReason(user)
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith("This shop was already approved.")
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("asks for a fresh code, then sends the same approval once more", async () => {
    const user = userEvent.setup()
    let fresh = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/auth/step-up": () => {
        fresh = true
        return json({ stepped_up_until: "2026-10-17T12:10:00Z" })
      },
      "POST /api/console/shops/b-1/approve": () =>
        fresh ? json({ approved: true }) : stepUpRequired(),
    })
    renderConsole("/console/b-1")
    const dialog = await approveWithReason(user)

    const code = await within(dialog).findByLabelText(
      "6-digit code or recovery code"
    )
    // The reason stays as given while the code is asked for.
    expect(within(dialog).getByLabelText("Reason")).toHaveAttribute("readonly")
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await within(dialog).findByText("Enter the code from your app.")
    ).toBeInTheDocument()

    await user.type(code, "123456")
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is approved. They can open their shop now."
      )
    )
    expect(
      calls.find((call) => call.url === "/api/console/auth/step-up")?.body
    ).toEqual({ code: "123456" })
    const approvals = calls.filter(
      (call) => call.url === "/api/console/shops/b-1/approve"
    )
    expect(approvals).toHaveLength(2)
    const [first, second] = approvals.map(
      (call) => (call.body as { idempotency_key: string }).idempotency_key
    )
    expect(second).toBe(first)
  })

  it("opens the reason again when the action fails after a fresh code, and asks no second code", async () => {
    const user = userEvent.setup()
    let approvals = 0
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/auth/step-up": () =>
        json({ stepped_up_until: "2026-10-17T12:10:00Z" }),
      "POST /api/console/shops/b-1/approve": () => {
        approvals += 1
        if (approvals === 1) return stepUpRequired()
        if (approvals === 2)
          return json(
            { error: { code: "conflict", message: "The shop changed." } },
            409
          )
        return json({ approved: true })
      },
    })
    renderConsole("/console/b-1")
    const dialog = await approveWithReason(user)
    await user.type(
      await within(dialog).findByLabelText("6-digit code or recovery code"),
      "123456"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )

    expect(
      await within(dialog).findByText("We couldn’t approve this shop")
    ).toBeInTheDocument()
    // The code is spent: the reason can change and no code is asked again.
    expect(within(dialog).getByLabelText("Reason")).not.toHaveAttribute(
      "readonly"
    )
    expect(
      within(dialog).queryByLabelText("6-digit code or recovery code")
    ).toBeNull()

    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is approved. They can open their shop now."
      )
    )
    expect(
      calls.filter((call) => call.url === "/api/console/auth/step-up")
    ).toHaveLength(1)
    const keys = calls
      .filter((call) => call.url === "/api/console/shops/b-1/approve")
      .map((call) => (call.body as { idempotency_key: string }).idempotency_key)
    expect(keys).toHaveLength(3)
    // The same reason each time, so the same action and key.
    expect(new Set(keys).size).toBe(1)
  })

  it("resends an unchanged action with its key and gives a changed reason a new one", async () => {
    const user = userEvent.setup()
    let approvals = 0
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () => {
        approvals += 1
        return approvals < 3
          ? json(
              { error: { code: "internal", message: "Something went wrong." } },
              500
            )
          : json({ approved: true })
      },
    })
    renderConsole("/console/b-1")
    const dialog = await approveWithReason(user)
    expect(
      await within(dialog).findByText("We couldn’t approve this shop")
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    await waitFor(() => expect(approvals).toBe(2))
    await user.type(within(dialog).getByLabelText("Reason"), " by phone")
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalled())

    const sent = calls
      .filter((call) => call.url === "/api/console/shops/b-1/approve")
      .map((call) => call.body as { reason: string; idempotency_key: string })
    expect(sent.map((body) => body.reason)).toEqual([
      "Owner called to confirm",
      "Owner called to confirm",
      "Owner called to confirm by phone",
    ])
    expect(sent[1].idempotency_key).toBe(sent[0].idempotency_key)
    expect(sent[2].idempotency_key).not.toBe(sent[0].idempotency_key)
  })

  it("keeps the dialog open and names a code that did not work", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/auth/step-up": () =>
        json(
          { error: { code: "two_factor_invalid", message: "Wrong code." } },
          422
        ),
      "POST /api/console/shops/b-1/approve": stepUpRequired,
    })
    renderConsole("/console/b-1")
    const dialog = await approveWithReason(user)
    await user.type(
      await within(dialog).findByLabelText("6-digit code or recovery code"),
      "000000"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await within(dialog).findByText(
        "That code did not work. Check the time on your phone and try the newest code."
      )
    ).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    // The approval is not sent again until a code works.
    expect(
      calls.filter((call) => call.url === "/api/console/shops/b-1/approve")
    ).toHaveLength(1)
  })

  it("keeps the shop on a failed refresh, and says when a shop does not exist", async () => {
    const client = new QueryClient()
    let failing = false
    mockApi({
      "GET /api/console/shops/b-1": () =>
        failing
          ? json(
              { error: { code: "internal", message: "Something went wrong." } },
              500
            )
          : json(detail()),
    })
    renderConsole("/console/b-1", client)
    expect(
      await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()

    failing = true
    await client.refetchQueries()
    expect(
      await screen.findByText("We couldn’t refresh this shop")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()
    expect(screen.queryByText("We couldn’t load this shop")).toBeNull()
    cleanup()

    renderConsole("/console/missing")
    expect(
      await screen.findByText("We couldn’t find that shop.")
    ).toBeInTheDocument()
  })

  it("closes, drops the shop and stops rereading when approving says the session ended", async () => {
    const user = userEvent.setup()
    let gone = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        gone
          ? json({ error: { code: "not_found", message: "Not found." } }, 404)
          : json(detail()),
      "POST /api/console/shops/b-1/approve": () => {
        gone = true
        return json(
          { error: { code: "not_found", message: "Not found." } },
          404
        )
      },
    })
    renderConsole("/console/b-1")
    await approveWithReason(user)
    expect(
      await screen.findByText("Your Console session ended")
    ).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(
      screen.queryByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeNull()
    expect(screen.queryByText("We couldn’t refresh this shop")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    const shopReads = () =>
      calls.filter((call) => call.url === "/api/console/shops/b-1").length
    const reads = shopReads()
    window.dispatchEvent(new Event("focus"))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(shopReads()).toBe(reads)
  })
})

describe("Console shop actions", () => {
  /** Opens the shop page's More menu and chooses `item`. */
  async function choose(
    user: ReturnType<typeof userEvent.setup>,
    item: string
  ) {
    await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    await user.click(screen.getByRole("button", { name: "More shop actions" }))
    await user.click(await screen.findByRole("menuitem", { name: item }))
    return screen.findByRole("dialog")
  }

  it("declines a waiting shop with the reason the owner reads, then rereads it", async () => {
    const user = userEvent.setup()
    let declined = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            shop: shop(
              declined
                ? {
                    access_status: "declined",
                    declined_at: "2026-10-17T12:00:00Z",
                    decline_reason: "No trade licence",
                  }
                : {}
            ),
          })
        ),
      "POST /api/console/shops/b-1/decline": () => {
        declined = true
        return json({ declined: true })
      },
    })
    renderConsole("/console/b-1")
    const dialog = await choose(user, "Decline")
    expect(dialog).toHaveAccessibleName("Decline Corner Mobiles?")
    expect(within(dialog).getByText(/ask again once/)).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Decline shop" })
    )
    expect(
      await within(dialog).findByText("Say why you’re declining this shop.")
    ).toBeInTheDocument()
    await user.type(
      within(dialog).getByLabelText("Reason the owner reads"),
      "No trade licence"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Decline shop" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is declined. The owner was told why."
      )
    )
    expect(
      calls.find((call) => call.url === "/api/console/shops/b-1/decline")?.body
    ).toEqual({
      reason: "No trade licence",
      idempotency_key: expect.any(String),
    })
    expect(
      await screen.findByText(/No trade licence/, { selector: "dd *, dd" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Approve shop" })).toBeNull()
  })

  it("says a second decline is final", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops/b-1": () =>
        json(detail({ shop: shop({ rerequest_count: 1 }) })),
    })
    renderConsole("/console/b-1")
    const dialog = await choose(user, "Decline")
    expect(
      within(dialog).getByText(/this decline is final/)
    ).toBeInTheDocument()
  })

  it("suspends an approved shop, then offers Reactivate in its place", async () => {
    const user = userEvent.setup()
    let suspended = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            shop: shop({
              access_status: "approved",
              suspended_at: suspended ? "2026-10-17T12:00:00Z" : null,
              suspended_reason: suspended ? "Unpaid plan" : null,
            }),
          })
        ),
      "POST /api/console/shops/b-1/suspend": () => {
        suspended = true
        return json({ suspended: true })
      },
    })
    renderConsole("/console/b-1")
    await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    await user.click(screen.getByRole("button", { name: "More shop actions" }))
    const suspend = await screen.findByRole("menuitem", { name: "Suspend" })
    // An approved shop is no longer waiting, so nothing approves it.
    expect(screen.queryByRole("menuitem", { name: "Decline" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Reactivate" })).toBeNull()
    // Closing comes after a suspension, so an active shop has no Close.
    expect(screen.queryByRole("menuitem", { name: "Close shop" })).toBeNull()
    await user.click(suspend)
    const dialog = await screen.findByRole("dialog", {
      name: "Suspend Corner Mobiles?",
    })
    await user.type(within(dialog).getByLabelText("Reason"), "Unpaid plan")
    await user.click(
      within(dialog).getByRole("button", { name: "Suspend shop" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Corner Mobiles is suspended.")
    )
    expect(
      calls.find((call) => call.url === "/api/console/shops/b-1/suspend")?.body
    ).toEqual({ reason: "Unpaid plan", idempotency_key: expect.any(String) })
    await waitFor(() =>
      expect(screen.getAllByText("Suspended").length).toBeGreaterThan(0)
    )
    await user.click(screen.getByRole("button", { name: "More shop actions" }))
    expect(
      await screen.findByRole("menuitem", { name: "Reactivate" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Suspend" })).toBeNull()
    expect(screen.getByRole("menuitem", { name: "Close shop" })).toBeVisible()
  })

  it("closes a suspended shop only once its name is typed exactly", async () => {
    const user = userEvent.setup()
    let closed = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            shop: shop({
              access_status: "approved",
              closed_at: closed ? "2026-10-24T09:00:00Z" : null,
              suspended_at: "2026-10-20T09:00:00Z",
              suspended_reason: "Owner asked",
              last_export_at: "2026-10-23T09:00:00Z",
            }),
          })
        ),
      "POST /api/console/shops/b-1/close": () => {
        closed = true
        return json({ closed: true, sessions_ended: 2 })
      },
    })
    renderConsole("/console/b-1")
    expect(await screen.findByText("Last records download")).toBeInTheDocument()
    const dialog = await choose(user, "Close shop")
    expect(dialog).toHaveAccessibleName("Close Corner Mobiles?")
    const name = within(dialog).getByLabelText("Type Corner Mobiles to confirm")
    await user.type(name, "Corner")
    await user.type(within(dialog).getByLabelText("Reason"), "Owner asked")
    await user.click(within(dialog).getByRole("button", { name: "Close shop" }))
    expect(
      await within(dialog).findByText("Type the shop’s name exactly.")
    ).toBeInTheDocument()
    expect(calls.some((call) => call.url.endsWith("/close"))).toBe(false)
    await user.type(name, " Mobiles")
    await user.click(within(dialog).getByRole("button", { name: "Close shop" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Corner Mobiles is closed.")
    )
    expect(
      calls.find((call) => call.url === "/api/console/shops/b-1/close")?.body
    ).toEqual({
      confirm_name: "Corner Mobiles",
      reason: "Owner asked",
      idempotency_key: expect.any(String),
    })
    // A closed shop offers neither Close, Reactivate nor a records email.
    await screen.findByText("Closed")
    await user.click(screen.getByRole("button", { name: "More shop actions" }))
    await screen.findByRole("menuitem", { name: "Mark internal" })
    expect(screen.queryByRole("menuitem", { name: "Close shop" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Reactivate" })).toBeNull()
    expect(
      screen.queryByRole("menuitem", { name: "Offer records download" })
    ).toBeNull()
  })

  it("rereads a shop that was reactivated before Close was sent", async () => {
    const user = userEvent.setup()
    let reactivated = false
    mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            shop: shop({
              access_status: "approved",
              suspended_at: reactivated ? null : "2026-10-20T09:00:00Z",
              suspended_reason: reactivated ? null : "Owner asked",
            }),
          })
        ),
      "POST /api/console/shops/b-1/close": () => {
        reactivated = true
        return json(
          {
            error: {
              code: "shop_not_suspended",
              message: "Suspend the shop before closing it.",
            },
          },
          409
        )
      },
    })
    renderConsole("/console/b-1")
    const dialog = await choose(user, "Close shop")
    await user.type(
      within(dialog).getByLabelText("Type Corner Mobiles to confirm"),
      "Corner Mobiles"
    )
    await user.type(within(dialog).getByLabelText("Reason"), "Owner asked")
    await user.click(within(dialog).getByRole("button", { name: "Close shop" }))
    expect(
      await within(dialog).findByText("Suspend the shop before closing it.")
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.click(
      await screen.findByRole("button", { name: "More shop actions" })
    )
    await screen.findByRole("menuitem", { name: "Suspend" })
    expect(screen.queryByRole("menuitem", { name: "Close shop" })).toBeNull()
  })

  it("emails the owners to download their records with the message they read", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(detail({ shop: shop({ access_status: "approved" }) })),
      "POST /api/console/shops/b-1/offer-export": () =>
        json({ sent: true, owners: 1 }),
    })
    renderConsole("/console/b-1")
    const dialog = await choose(user, "Offer records download")
    await user.type(
      within(dialog).getByLabelText("Message to the owners"),
      "Download before 1 November"
    )
    await user.click(within(dialog).getByRole("button", { name: "Send email" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Emailed 1 owner.")
    )
    expect(
      calls.find((call) => call.url.endsWith("/offer-export"))?.body
    ).toEqual({
      reason: "Download before 1 November",
      idempotency_key: expect.any(String),
    })
  })

  it("tags a shop as internal and shows the tag", async () => {
    const user = userEvent.setup()
    let internal = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(detail({ shop: shop({ internal }) })),
      "POST /api/console/shops/b-1/internal": () => {
        internal = true
        return json({ internal: true })
      },
    })
    renderConsole("/console/b-1")
    const dialog = await choose(user, "Mark internal")
    await user.type(within(dialog).getByLabelText("Reason"), "Our demo shop")
    await user.click(
      within(dialog).getByRole("button", { name: "Mark internal" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is marked internal."
      )
    )
    expect(
      calls.find((call) => call.url === "/api/console/shops/b-1/internal")?.body
    ).toEqual({
      internal: true,
      reason: "Our demo shop",
      idempotency_key: expect.any(String),
    })
    expect(await screen.findByText("Internal")).toBeInTheDocument()
  })

  it("retries a failed shop's creation and names the error when it fails again", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            shop: shop({ status: "failed", last_error: "seed step failed" }),
          })
        ),
      "POST /api/console/shops/b-1/retry-creation": () =>
        json({ status: "failed", last_error: "seed step failed" }),
    })
    renderConsole("/console/b-1")
    expect(await screen.findByText("seed step failed")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "More shop actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Retry creation" })
    )
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Creation failed again", {
        id: "loading",
        description: "seed step failed",
      })
    )
    expect(
      calls.find((call) => call.url.endsWith("/retry-creation"))?.body
    ).toEqual({ idempotency_key: expect.any(String) })
  })

  it("adds a private note and pins it", async () => {
    const user = userEvent.setup()
    const notes: {
      note_id: string
      body: string
      pinned: boolean
      author_name: string
      created_at: string
    }[] = []
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "GET /api/console/shops/b-1/notes": () => json({ notes }),
      "POST /api/console/shops/b-1/notes": () => {
        notes.push({
          note_id: "n-1",
          body: "Called the owner",
          pinned: false,
          author_name: "Mohsin",
          created_at: "2026-10-17T12:00:00Z",
        })
        return json({ note_id: "n-1" })
      },
      "POST /api/console/shops/b-1/notes/n-1/pin": () => {
        notes[0] = { ...notes[0], pinned: true }
        return json({ pinned: true })
      },
    })
    renderConsole("/console/b-1")
    await user.click(await screen.findByRole("tab", { name: "Notes" }))
    const section = await screen.findByRole("region", { name: "Private notes" })
    expect(
      await within(section).findByText("No notes yet.")
    ).toBeInTheDocument()
    await user.click(within(section).getByRole("button", { name: "Add note" }))
    expect(
      await within(section).findByText("Write the note first.")
    ).toBeInTheDocument()
    await user.type(
      within(section).getByLabelText("New note"),
      "Called the owner"
    )
    await user.click(within(section).getByRole("button", { name: "Add note" }))
    expect(
      await within(section).findByText("Called the owner")
    ).toBeInTheDocument()
    expect(
      calls.find(
        (call) =>
          call.method === "POST" && call.url === "/api/console/shops/b-1/notes"
      )?.body
    ).toEqual({ body: "Called the owner", idempotency_key: expect.any(String) })
    expect(within(section).getByLabelText("New note")).toHaveValue("")

    await user.click(within(section).getByRole("button", { name: "Pin" }))
    expect(
      await within(section).findByRole("button", { name: "Unpin" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(within(section).getByText("Pinned")).toBeInTheDocument()
  })

  it("resends an unchanged note with its key and gives an edited note a new one", async () => {
    const user = userEvent.setup()
    let attempts = 0
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "GET /api/console/shops/b-1/notes": () => json({ notes: [] }),
      "POST /api/console/shops/b-1/notes": () => {
        attempts += 1
        return attempts < 3
          ? json(
              { error: { code: "internal", message: "Something went wrong." } },
              500
            )
          : json({ note_id: "n-1" })
      },
    })
    renderConsole("/console/b-1")
    await user.click(await screen.findByRole("tab", { name: "Notes" }))
    const section = await screen.findByRole("region", { name: "Private notes" })
    const field = await within(section).findByLabelText("New note")
    await user.type(field, "Called the owner")
    await user.click(within(section).getByRole("button", { name: "Add note" }))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("We couldn’t add the note", {
        description: expect.any(String),
      })
    )
    await user.click(within(section).getByRole("button", { name: "Add note" }))
    await waitFor(() => expect(attempts).toBe(2))
    await user.type(field, " twice")
    await user.click(within(section).getByRole("button", { name: "Add note" }))
    await waitFor(() => expect(field).toHaveValue(""))

    const sent = calls
      .filter(
        (call) =>
          call.method === "POST" && call.url === "/api/console/shops/b-1/notes"
      )
      .map((call) => call.body as { body: string; idempotency_key: string })
    expect(sent.map((body) => body.body)).toEqual([
      "Called the owner",
      "Called the owner",
      "Called the owner twice",
    ])
    expect(sent[1].idempotency_key).toBe(sent[0].idempotency_key)
    expect(sent[2].idempotency_key).not.toBe(sent[0].idempotency_key)
  })
})

describe("Console people actions", () => {
  it("removes a person from the shop with a reason, then rereads the shop", async () => {
    const user = userEvent.setup()
    let removed = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => {
        const base = detail()
        return json(
          removed
            ? {
                ...base,
                members: base.members.filter((m) => m.identity_id !== "i-2"),
              }
            : base
        )
      },
      "POST /api/console/shops/b-1/people/i-2/remove": () => {
        removed = true
        return json({ removed: true })
      },
    })
    renderConsole("/console/b-1")
    await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    await user.click(
      await screen.findByRole("button", { name: "Actions for Kamal" })
    )
    // Kamal has two sessions open, so signing out is offered.
    expect(
      await screen.findByRole("menuitem", { name: "Sign out everywhere" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("menuitem", { name: "Remove from shop" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Remove Kamal from Corner Mobiles?",
    })
    await user.click(within(dialog).getByRole("button", { name: "Remove" }))
    expect(await within(dialog).findByText("Say why.")).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(/Reason/), "Left the shop")
    await user.click(within(dialog).getByRole("button", { name: "Remove" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Kamal is removed from Corner Mobiles."
      )
    )
    expect(
      calls.find(
        (call) => call.url === "/api/console/shops/b-1/people/i-2/remove"
      )?.body
    ).toEqual({
      expected_version: expect.any(Number),
      reason: "Left the shop",
      idempotency_key: expect.any(String),
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Actions for Kamal" })
      ).toBeNull()
    )
  })

  it("checks the new email before sending a change link", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/people/i-1/email": () => json({ sent: true }),
    })
    renderConsole("/console/b-1")
    await user.click(
      await screen.findByRole("button", { name: "Actions for Sara Ali" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Change email" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Change Sara Ali’s email?",
    })
    const field = within(dialog).getByLabelText("New email")
    await user.type(field, "sara@example.test")
    await user.type(within(dialog).getByLabelText(/Reason/), "Asked by owner")
    await user.click(within(dialog).getByRole("button", { name: "Send link" }))
    expect(
      await within(dialog).findByText("That’s their email already.")
    ).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, "sara.ali@example.test")
    await user.click(within(dialog).getByRole("button", { name: "Send link" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Link sent to sara.ali@example.test."
      )
    )
    expect(
      calls.find((call) => call.url === "/api/console/people/i-1/email")?.body
    ).toEqual({
      new_email: "sara.ali@example.test",
      reason: "Asked by owner",
      idempotency_key: expect.any(String),
    })
  })

  it("lists pending invitations and cancels one", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        json(
          detail({
            invitations: [
              {
                invitation_id: "inv-1",
                email: "new@example.test",
                role: "cashier",
                status: "pending",
                version: 4,
                expires_at: "2026-10-30T08:00:00Z",
              },
            ],
          })
        ),
      "POST /api/console/shops/b-1/invitations/inv-1/revoke": () =>
        json({ revoked: true }),
    })
    renderConsole("/console/b-1")
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for the invitation to new@example.test",
      })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Cancel invitation" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Cancel the invitation to new@example.test?",
    })
    await user.type(within(dialog).getByLabelText(/Reason/), "Wrong address")
    await user.click(
      within(dialog).getByRole("button", { name: "Cancel invitation" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Invitation cancelled.")
    )
    expect(
      calls.find(
        (call) => call.url === "/api/console/shops/b-1/invitations/inv-1/revoke"
      )?.body
    ).toEqual({
      expected_version: 4,
      reason: "Wrong address",
      idempotency_key: expect.any(String),
    })
  })
})

describe("Console plans and limits", () => {
  const starter = {
    plan_id: "starter",
    name: "Starter",
    features: ["document_email"],
    is_default: true,
    version: 1,
    shop_count: 4,
    updated_at: "2026-10-20T08:00:00Z",
    max_members: 3,
    max_owners: 1,
    max_accountants: null,
    max_cashiers: null,
    max_locations: 1,
    max_products: null,
    max_document_emails_per_day: null,
    ai_questions_per_month: 150,
  }

  it("lists plans, checks each limit, and adds a plan", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/plans": () => json({ plans: [starter] }),
      "POST /api/console/plans": () =>
        json({ ...starter, plan_id: "growth", name: "Growth" }),
    })
    renderConsole("/console/plans")
    const table = await screen.findByRole("table", {
      name: "Plans",
    })
    expect(within(table).getByDisplayValue("Starter")).toBeInTheDocument()
    expect(within(table).getByText("Default")).toBeInTheDocument()
    expect(within(table).getByText("150")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "New plan" }))
    const dialog = await screen.findByRole("dialog", { name: "New plan" })
    await user.type(within(dialog).getByLabelText("Name"), "Growth")
    await user.type(within(dialog).getByLabelText("People"), "0")
    await user.type(within(dialog).getByLabelText(/Reason/), "Bigger shops")
    await user.click(
      within(dialog).getByRole("button", { name: "Create plan" })
    )
    expect(
      await within(dialog).findByText(
        "Use a whole number from 1 to 100,000, or leave it empty."
      )
    ).toBeInTheDocument()
    await user.clear(within(dialog).getByLabelText("People"))
    await user.type(within(dialog).getByLabelText("People"), "10")
    // AI questions start at none, and empty is never read as no limit.
    const questions = within(dialog).getByLabelText("AI questions a month")
    expect(questions).toHaveValue("0")
    await user.clear(questions)
    await user.click(
      within(dialog).getByRole("button", { name: "Create plan" })
    )
    expect(
      await within(dialog).findByText(
        "Enter a whole number from 0 to 100,000. Use 0 for none."
      )
    ).toBeInTheDocument()
    await user.type(questions, "300")
    await user.click(
      within(dialog).getByRole("button", { name: "Create plan" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Plan created.")
    )
    expect(
      calls.find(
        (call) => call.method === "POST" && call.url === "/api/console/plans"
      )?.body
    ).toEqual({
      name: "Growth",
      features: ["document_email"],
      is_default: false,
      max_members: 10,
      max_owners: null,
      max_accountants: null,
      max_cashiers: null,
      max_locations: null,
      max_products: null,
      max_document_emails_per_day: null,
      ai_questions_per_month: 300,
      reason: "Bigger shops",
      idempotency_key: expect.any(String),
    })
  })

  it("shows a shop's use of each limit and gives it extra", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/auth/me": () => json({ operator: SUPER_ADMIN }),
      "GET /api/console/shops/b-1": () => json(detail()),
      "PUT /api/console/shops/b-1/allowances/locations": () =>
        json({ limit: "locations", extra: 2, ends_at: null }),
    })
    renderConsole("/console/b-1")
    await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    await user.click(screen.getByRole("tab", { name: "Plan" }))
    expect(await screen.findByText(/2 of 5/)).toBeInTheDocument()
    expect(screen.getByText(/Includes 2 extra/)).toBeInTheDocument()
    expect(screen.getByText(/40 · no limit/)).toBeInTheDocument()

    await user.click(
      await screen.findByRole("button", { name: "Locations actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Give extra" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Give Corner Mobiles more locations",
    })
    await user.type(within(dialog).getByLabelText("Extra"), "2")
    await user.type(within(dialog).getByLabelText(/Reason/), "Second branch")
    await user.click(within(dialog).getByRole("button", { name: "Give extra" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Extra saved.")
    )
    expect(
      calls.find(
        (call) => call.url === "/api/console/shops/b-1/allowances/locations"
      )?.body
    ).toEqual({
      extra: 2,
      ends_at: null,
      reason: "Second branch",
      idempotency_key: expect.any(String),
    })
  })

  it("offers a retry when the plans to choose from cannot load", async () => {
    const user = userEvent.setup()
    let failing = true
    mockApi({
      "GET /api/console/auth/me": () => json({ operator: SUPER_ADMIN }),
      "GET /api/console/shops/b-1": () => json(detail()),
      "GET /api/console/plans": () =>
        failing
          ? json(
              { error: { code: "internal", message: "Something went wrong." } },
              500
            )
          : json({ plans: [starter] }),
    })
    renderConsole("/console/b-1")
    await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    await user.click(screen.getByRole("tab", { name: "Plan" }))
    await user.click(await screen.findByRole("button", { name: "Change plan" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Change Corner Mobiles’s plan",
    })
    expect(
      await within(dialog).findByText("We couldn’t load the plans")
    ).toBeInTheDocument()

    failing = false
    await user.click(within(dialog).getByRole("button", { name: "Try again" }))
    expect(await within(dialog).findByLabelText("Plan")).toHaveTextContent(
      "Starter"
    )
  })
})

describe("Console shop AI tab", () => {
  it("reads the shop’s AI only once the tab is opened", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "GET /api/console/shops/b-1/ai": () =>
        json({
          payer: "own_key",
          allowances: [],
          payments: [],
          request: null,
          month: { questions: 12, cost_micros: 0 },
        }),
    })
    const asked = () =>
      calls.some((call) => call.url === "/api/console/shops/b-1/ai")
    renderConsole("/console/b-1")
    const tab = await screen.findByRole("tab", { name: "AI" })
    expect(asked()).toBe(false)
    await user.click(tab)
    expect(await screen.findByText("The shop’s own key")).toBeInTheDocument()
    expect(screen.getByText("No payments yet.")).toBeInTheDocument()
    expect(asked()).toBe(true)
  })
})

describe("Console approval views", () => {
  it("lists declined shops and shops unfinished after 30 days on Approvals", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops": () =>
        json({
          shops: [
            ...SHOPS,
            shop({
              business_id: "b-4",
              shop_name: "Turned Down",
              access_status: "declined",
              declined_at: "2026-10-16T08:00:00Z",
            }),
            shop({
              business_id: "b-5",
              shop_name: "Long Wait",
              setup_finished: false,
              requested_at: null,
              created_at: "2026-09-01T08:00:00Z",
            }),
          ],
        }),
    })
    renderConsole("/console?view=waiting")
    // An older link's tab opens the matching saved view.
    await screen.findByRole("table", { name: "Waiting for approval" })
    await user.click(screen.getByRole("button", { name: "Declined" }))
    const declined = await screen.findByRole("table", { name: "Declined" })
    expect(
      within(declined).getByDisplayValue("Turned Down")
    ).toBeInTheDocument()
    expect(within(declined).queryByDisplayValue("Corner Mobiles")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Over 30 days" }))
    const stalled = await screen.findByRole("table", { name: "Over 30 days" })
    expect(within(stalled).getByDisplayValue("Long Wait")).toBeInTheDocument()
    // Half Done began a week ago, so it is not stalled yet.
    expect(within(stalled).queryByDisplayValue("Half Done")).toBeNull()
  })
})

describe("the /console route", () => {
  async function load(answer: () => Promise<unknown>) {
    const beforeLoad = ConsoleRoute.options.beforeLoad as (
      args: never
    ) => Promise<unknown>
    return beforeLoad({
      context: { queryClient: { fetchQuery: answer } },
    } as never)
  }

  it("opens with a Console session and sends everyone else on", async () => {
    // A shop session does not count: without a Console one, `me` is 401.
    await expect(
      load(async () => ({ operator_id: "op-1" }))
    ).resolves.toBeUndefined()
    await expect(
      load(async () => {
        throw new ApiRequestError("Sign in.", 401, "unauthenticated")
      })
    ).rejects.toSatisfy(
      (error: unknown) =>
        isRedirect(error) && error.options.to === "/console/sign-in"
    )
    // A server without the Console answers 404: the normal not-found page.
    await expect(
      load(async () => {
        throw new ApiRequestError("Not found.", 404, "not_found")
      })
    ).rejects.toSatisfy(isNotFound)
    const failure = new ApiRequestError("Something went wrong.", 500)
    await expect(
      load(async () => {
        throw failure
      })
    ).rejects.toBe(failure)
  })
})
