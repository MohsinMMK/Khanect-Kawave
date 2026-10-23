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
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { Route as ConsoleRoute } from "@/routes/console"
import { translate } from "@/lib/i18n/i18n"
import { useBatchedSearchPatch } from "@/lib/route-search"
import type { AuthUser } from "@/lib/types"

import {
  isWaitingForApproval,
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
import { validateConsoleSearch, type ConsoleSearch } from "./console-register"
import { ConsoleShopDetailPage } from "./console-shop-detail"

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const confirmWithGoogle = vi.hoisted(() =>
  vi.fn(async (): Promise<string> => "google-proof")
)
vi.mock("@/lib/google-sign-in", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-sign-in")>()),
  confirmWithGoogle,
}))

/** Who the dialog asks for proof; Google-only people confirm with Google. */
const signedIn = vi.hoisted(() => ({ user: null as unknown }))
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  useOptionalAuthUser: () => signedIn.user,
}))

const NOW = new Date("2026-10-17T12:00:00Z").getTime()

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
  const router = createRouter({
    routeTree: root.addChildren([homeRoute, detailRoute]),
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
  document.documentElement.dir = "ltr"
  document.documentElement.lang = "en"
  signedIn.user = null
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
      within(table).getByRole("button", { name: "Review Corner Mobiles" })
    ).toBeInTheDocument()
    expect(
      within(table).getByRole("button", { name: "View Old Town Phones" })
    ).toBeInTheDocument()
    expect(
      within(table).getByRole("button", { name: "View Half Done" })
    ).toBeInTheDocument()
    expect(within(table).getByText("Waiting")).toBeInTheDocument()
    expect(within(table).getByText("Approved")).toBeInTheDocument()
    expect(within(table).getByText("Still setting up")).toBeInTheDocument()
    expect(within(table).getByText("Sara Ali")).toBeInTheDocument()
    expect(within(table).getByText("Not opened yet")).toBeInTheDocument()
    expect(within(table).getAllByText("10 Oct 2026")).toHaveLength(3)
    expect(screen.getByText("Total: 3 shops")).toBeInTheDocument()
    // Shops switches between its own views with chips.
    const views = screen.getByRole("group", { name: "Shop views" })
    expect(
      within(views)
        .getAllByRole("button")
        .map((chip) => chip.textContent)
    ).toEqual(["All shops", "Approved", "Suspended", "Failed"])
    expect(
      within(views).getByRole("button", { name: "All shops" })
    ).toHaveAttribute("aria-pressed", "true")

    // Search finds shops by owner or email.
    await user.type(screen.getByLabelText("Search shops"), "omar")
    await waitFor(() => expect(screen.queryByText("Corner Mobiles")).toBeNull())
    expect(screen.getByText("Old Town Phones")).toBeInTheDocument()
    expect(screen.getByText("Total: 1 shop")).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ q: "omar" })
  })

  it("keeps approvals on their own sidebar page with chips for its views", async () => {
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

    await user.click(approvals)
    expect(
      await screen.findByRole("heading", { level: 1, name: "Approvals" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ view: "waiting" })
    expect(approvals).toHaveAttribute("aria-current", "page")
    const views = screen.getByRole("group", { name: "Shop views" })
    expect(
      within(views).getByRole("button", {
        name: "Waiting for approval, 1 waiting",
      })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      within(
        await screen.findByRole("table", { name: "Waiting for approval" })
      ).getByText("Corner Mobiles")
    ).toBeInTheDocument()

    await user.click(
      within(views).getByRole("button", { name: "Still setting up" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ view: "setup" })
    )
    expect(
      within(
        await screen.findByRole("table", { name: "Still setting up" })
      ).getByText("Half Done")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Back to app" })).toHaveAttribute(
      "href",
      "/"
    )
  })

  it("opens a shop in a sheet over the list with its actions", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
      "GET /api/console/shops/b-1": () => json(detail()),
    })
    const router = renderConsole("/console")
    await user.click(
      await screen.findByRole("button", { name: "Review Corner Mobiles" })
    )
    const sheet = await screen.findByRole("dialog", { name: "Corner Mobiles" })
    expect(router.state.location.search).toMatchObject({ shop: "b-1" })
    expect(
      within(sheet).getByRole("link", { name: "Email sara@example.test" })
    ).toHaveAttribute("href", "mailto:sara@example.test")
    expect(
      await within(sheet).findByRole("link", { name: "Call +974 5555 0100" })
    ).toHaveAttribute("href", "tel:+97455550100")
    expect(
      within(sheet).getByRole("region", { name: "Setup details" })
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
      await screen.findByRole("button", { name: "Review Corner Mobiles" })
    )
    const [page] = await screen.findAllByRole("region", { name: "Shop" })
    expect(router.state.location.search).toMatchObject({ shop: "b-1" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("table", { name: "All shops" })).toBeNull()
    expect(
      within(page).getByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("region", { name: "Users" })
    ).toBeInTheDocument()

    await user.click(within(page).getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("table", { name: "All shops" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Shop" })).toBeNull()
    expect(router.state.location.search).not.toHaveProperty("shop")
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
    const sheet = await screen.findByRole("dialog", { name: "Corner Mobiles" })
    expect(
      await within(sheet).findByText("We couldn’t load this shop")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("region", { name: "Shop" })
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
    expect(await screen.findByText("Old Town Phones")).toBeInTheDocument()

    failing = true
    await client.refetchQueries()
    expect(
      await screen.findByText("We couldn’t refresh the shops")
    ).toBeInTheDocument()
    expect(screen.getByText("Old Town Phones")).toBeInTheDocument()
    expect(screen.queryByText("We couldn’t load the shops")).toBeNull()

    failing = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(screen.queryByText("We couldn’t refresh the shops")).toBeNull()
    )
  })

  it("says the Console is not available, with no retry, on a 404 at load or refresh", async () => {
    // The endpoints answer 404 to anyone who is not the product owner.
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
        expect(await screen.findByText("Old Town Phones")).toBeInTheDocument()
        gone = true
        await client.refetchQueries()
      }
      expect(
        await screen.findByText("The Console isn’t available")
      ).toBeInTheDocument()
      expect(screen.getByRole("link", { name: "Back to app" })).toHaveAttribute(
        "href",
        "/"
      )
      expect(screen.queryByText("Old Town Phones")).toBeNull()
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      expect(
        screen.queryByText(/We couldn’t (load|refresh) the shops/)
      ).toBeNull()
      expect(calls).toHaveLength(goneAtFirst ? 1 : 2)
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
      },
      {
        identity_id: "i-2",
        email: "kamal@example.test",
        display_name: "Kamal",
        role: "cashier",
        status: "suspended",
        joined_at: "2026-10-11T08:00:00Z",
        last_seen_at: null,
      },
    ],
    ...overrides,
  }
}

const SIGNED_OUT = "You were signed out. Sign in again to approve this shop."

function productOwner(password = true): AuthUser {
  return {
    id: "u-owner",
    username: "productowner",
    role: "owner",
    identity: {
      kind: "managed",
      email: "owner@example.test",
      email_verified: true,
      display_name: "Product Owner",
      sign_in: { password, google: !password },
      console: true,
    },
    current_business: { business_id: "b-home", display_name: "Home Shop" },
    onboarding: { managed: true, complete: true },
  } as AuthUser
}

function googleOnly(): AuthUser {
  return productOwner(false)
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
    // The page's left column is named Shop too; the facts sit inside it.
    const [, facts] = screen.getAllByRole("region", { name: "Shop" })
    expect(
      within(facts).getByText("Sara Ali · sara@example.test")
    ).toBeInTheDocument()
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
    expect(
      within(users).getByText(/sara@example.test · Owner/)
    ).toBeInTheDocument()
    expect(
      within(users).getByText(/kamal@example.test · Cashier/)
    ).toBeInTheDocument()
    expect(within(users).getByText("Suspended")).toBeInTheDocument()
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
      await within(dialog).findByText("Enter your current password.")
    ).toBeInTheDocument()
    expect(calls.some((call) => call.method === "POST")).toBe(false)

    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "correct horse battery"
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
      current_password: "correct horse battery",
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
      await screen.findByRole("dialog", { name: "Corner Mobiles" })
    ).toBeInTheDocument()
  })

  it("says the shop was already approved when the server says so", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () => json({ approved: false }),
    })
    renderConsole("/console/b-1")
    await user.click(
      await screen.findByRole("button", { name: "Approve shop" })
    )
    const dialog = await screen.findByRole("dialog")
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "pw"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith("This shop was already approved.")
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("keeps the dialog open and names a wrong password", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/auth/me": () => json(productOwner()),
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () =>
        json(
          { error: { code: "unauthenticated", message: "Sign in again." } },
          401
        ),
    })
    renderConsole("/console/b-1")
    await user.click(
      await screen.findByRole("button", { name: "Approve shop" })
    )
    const dialog = await screen.findByRole("dialog")
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "nope"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await within(dialog).findByText(
        "Your current password is not right. Check it and try again."
      )
    ).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(calls.some((call) => call.url === "/api/auth/me")).toBe(true)
    expect(within(dialog).queryByText(SIGNED_OUT)).toBeNull()
  })

  it("says the person was signed out when the session has ended", async () => {
    const user = userEvent.setup()
    mockApi({
      "GET /api/auth/me": () =>
        json(
          { error: { code: "unauthenticated", message: "Sign in again." } },
          401
        ),
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () =>
        json(
          { error: { code: "unauthenticated", message: "Sign in again." } },
          401
        ),
    })
    renderConsole("/console/b-1")
    await user.click(
      await screen.findByRole("button", { name: "Approve shop" })
    )
    const dialog = await screen.findByRole("dialog")
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "correct horse battery"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(await within(dialog).findByText(SIGNED_OUT)).toBeInTheDocument()
    expect(
      within(dialog).queryByText(
        "Your current password is not right. Check it and try again."
      )
    ).toBeNull()
    expect(within(dialog).getByLabelText("Your current password")).toHaveValue(
      ""
    )
  })

  it("confirms with Google for a person with no password, and says when Google refuses", async () => {
    const user = userEvent.setup()
    signedIn.user = googleOnly()
    let refuse = true
    const calls = mockApi({
      "GET /api/auth/me": () => json(googleOnly()),
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () =>
        refuse
          ? json(
              { error: { code: "unauthenticated", message: "Sign in again." } },
              401
            )
          : json({ approved: true }),
    })
    renderConsole("/console/b-1")
    await user.click(
      await screen.findByRole("button", { name: "Approve shop" })
    )
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("Confirm with Google")).toBeInTheDocument()
    expect(within(dialog).queryByLabelText("Your current password")).toBeNull()
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await within(dialog).findByText(
        "The Google check didn’t go through. Try again."
      )
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(SIGNED_OUT)).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()

    refuse = false
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is approved. They can open their shop now."
      )
    )
    expect(confirmWithGoogle).toHaveBeenCalledTimes(2)
    expect(calls.findLast((call) => call.method === "POST")?.body).toEqual({
      google_confirmation: "google-proof",
    })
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

  it("closes, drops the shop and stops rereading when approving says the Console is gone", async () => {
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
    await user.click(
      await screen.findByRole("button", { name: "Approve shop" })
    )
    const dialog = await screen.findByRole("dialog")
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "pw"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Approve shop" })
    )
    expect(
      await screen.findByText("The Console isn’t available")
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

describe("the /console route", () => {
  function person(console?: boolean, accessPending = true): AuthUser {
    return {
      id: "u1",
      username: "owner",
      role: "owner",
      identity: {
        kind: "managed",
        email: "owner@example.test",
        email_verified: true,
        display_name: "Owner",
        sign_in: { password: true, google: false },
        ...(console === undefined ? {} : { console }),
      },
      current_business: {
        business_id: "b1",
        display_name: "Corner Shop",
        access_pending: accessPending,
      },
      onboarding: { managed: true, complete: true },
    } as AuthUser
  }

  async function load(session: AuthUser | null) {
    const beforeLoad = ConsoleRoute.options.beforeLoad as (
      args: never
    ) => Promise<unknown>
    return beforeLoad({
      context: { queryClient: { fetchQuery: async () => session } },
    } as never)
  }

  it("opens only for the product owner and sends everyone else on", async () => {
    const toPage = (to: string) => (error: unknown) =>
      isRedirect(error) && error.options.to === to
    // The product owner opens it even while their own shop waits.
    await expect(load(person(true))).resolves.toBeUndefined()
    const refused: [AuthUser | null, (error: unknown) => boolean][] = [
      [person(false, false), isNotFound],
      [person(undefined, false), isNotFound],
      [person(false), toPage("/access")],
      [person(), toPage("/access")],
      // Signed out: the Console's own sign-in, not the shop one.
      [null, toPage("/console/sign-in")],
    ]
    for (const [session, expected] of refused)
      await expect(load(session)).rejects.toSatisfy(expected)
  })
})
