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
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { Route as ConsoleRoute } from "@/routes/console"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { translate } from "@/lib/i18n/i18n"
import type { AuthUser } from "@/lib/types"

import {
  isWaitingForApproval,
  type ConsoleShop,
  type ConsoleShopDetail,
} from "./console-api"
import {
  formatRelativeTime,
  lastActiveLabel,
  ownerWithEmail,
  shopBadges,
  type ConsoleWords,
} from "./console-format"
import { ConsoleHome } from "./console-home"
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
const AR: ConsoleWords = {
  language: "ar",
  t: (key, values) => translate("ar", key, values),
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
  { arabic = false }: { arabic?: boolean } = {}
) {
  if (arabic)
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
    )
  const root = createRootRoute({ component: () => <Outlet /> })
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
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/console",
        component: ConsoleHome,
      }),
      detailRoute,
    ]),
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
  it("says how long ago in plain words", () => {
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
  })

  it("says how long ago in Arabic with Western digits", () => {
    expect(formatRelativeTime("2026-10-17T11:59:40Z", NOW, AR)).toBe("الآن")
    const hours = formatRelativeTime("2026-10-17T09:00:00Z", NOW, AR)
    expect(hours).toMatch(/3/)
    expect(hours).not.toMatch(/hours/)
    expect(hours).not.toMatch(/[\u0660-\u0669]/)
    expect(formatRelativeTime("2026-08-01T11:00:00Z", NOW, AR)).toMatch(
      /^في 1 .+ 2026$/
    )
    expect(lastActiveLabel(null, NOW, AR)).toBe("لم يُفتح بعد")
  })

  it("names where a shop stands", () => {
    expect(shopBadges(shop(), EN.t).map((badge) => badge.label)).toEqual([
      "Waiting",
    ])
    expect(
      shopBadges(shop({ access_status: "approved" }), EN.t).map((b) => b.label)
    ).toEqual(["Approved"])
    expect(
      shopBadges(
        shop({ setup_finished: false, status: "provisioning" }),
        EN.t
      ).map((b) => b.label)
    ).toEqual(["Still setting up"])
    expect(
      shopBadges(
        shop({ status: "suspended", access_status: "approved" }),
        EN.t
      ).map((b) => b.label)
    ).toEqual(["Suspended", "Approved"])
    expect(
      shopBadges(shop({ status: "failed" }), EN.t).map((b) => b.label)
    ).toEqual(["Failed"])
  })

  it("names the owner by email when they gave no name", () => {
    expect(ownerWithEmail(shop())).toBe("Sara Ali · sara@example.test")
    expect(ownerWithEmail(shop(), "sentence")).toBe(
      "Sara Ali (sara@example.test)"
    )
    for (const owner_name of ["", "   "]) {
      expect(ownerWithEmail(shop({ owner_name }))).toBe("sara@example.test")
      expect(ownerWithEmail(shop({ owner_name }), "sentence")).toBe(
        "sara@example.test"
      )
    }
  })

  it("waits only for shops that finished setup and are not approved", () => {
    expect(
      SHOPS.filter(isWaitingForApproval).map((s) => s.business_id)
    ).toEqual(["b-1"])
  })
})

describe("ConsoleHome", () => {
  it("lists the waiting shop first and every shop below", async () => {
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
    })
    renderConsole("/console")

    expect(
      await screen.findByRole("heading", { level: 1, name: "Console" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Shops that use Kawave, and the ones waiting for you.")
    ).toBeInTheDocument()

    const waiting = await screen.findByRole("group", {
      name: "Waiting for approval",
    })
    expect(within(waiting).getByText("Corner Mobiles")).toBeInTheDocument()
    expect(
      within(waiting).getByText(/Sara Ali · sara@example.test/)
    ).toBeInTheDocument()
    expect(within(waiting).getByText(/Finished setup/)).toBeInTheDocument()
    expect(within(waiting).getByText(/2 users/)).toBeInTheDocument()
    expect(within(waiting).queryByText("Old Town Phones")).toBeNull()
    expect(
      within(waiting).getByRole("link", { name: "Review Corner Mobiles" })
    ).toHaveAttribute("href", "/console/b-1")

    const all = screen.getByRole("group", { name: "All shops" })
    expect(within(all).getAllByRole("listitem")).toHaveLength(3)
    expect(within(all).getByText("Waiting")).toBeInTheDocument()
    expect(within(all).getByText("Approved")).toBeInTheDocument()
    expect(within(all).getByText("Still setting up")).toBeInTheDocument()
    expect(
      within(all).getByText(/3 active · Not opened yet/)
    ).toBeInTheDocument()
    expect(within(all).getAllByText(/Created 10 Oct 2026/)).toHaveLength(3)
  })

  it("names a nameless owner by email", async () => {
    mockApi({
      "GET /api/console/shops": () =>
        json({ shops: [shop({ owner_name: " " })] }),
    })
    renderConsole("/console")
    const waiting = await screen.findByRole("group", {
      name: "Waiting for approval",
    })
    expect(within(waiting).getByText(/^sara@example\.test/)).toBeInTheDocument()
    expect(within(waiting).queryByText(/·\s*sara@example/)).toBeNull()
  })

  it("keeps the list and offers a retry when a refresh fails", async () => {
    const client = new QueryClient()
    let failing = false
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
    expect(await screen.findByText("Old Town Phones")).toBeInTheDocument()

    failing = true
    await client.refetchQueries()
    expect(
      await screen.findByText("We couldn’t refresh the shops")
    ).toBeInTheDocument()
    expect(screen.getByText("Old Town Phones")).toBeInTheDocument()
    expect(screen.queryByText("We couldn’t load the shops")).toBeNull()

    failing = false
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(screen.queryByText("We couldn’t refresh the shops")).toBeNull()
    )
  })

  it("says when nobody is waiting", async () => {
    mockApi({
      "GET /api/console/shops": () => json({ shops: [SHOPS[1]!] }),
    })
    renderConsole("/console")
    expect(await screen.findByText("No shops are waiting.")).toBeInTheDocument()
    expect(screen.getByText("Old Town Phones")).toBeInTheDocument()
  })

  it("shows a retry when the list cannot load", async () => {
    mockApi({
      "GET /api/console/shops": () =>
        json(
          { error: { code: "internal", message: "Something went wrong." } },
          500
        ),
    })
    renderConsole("/console")
    expect(
      await screen.findByText("We couldn’t load the shops")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Try again" })
    ).toBeInTheDocument()
  })

  it("says the Console is not available, with no retry, on a 404", async () => {
    // The endpoints answer 404 to anyone who is not the product owner.
    const calls = mockApi({})
    renderConsole("/console")
    expect(
      await screen.findByText("The Console isn’t available")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Back to app" })).toHaveAttribute(
      "href",
      "/"
    )
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByText("We couldn’t load the shops")).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it("drops the list and stops when a refresh says the Console is gone", async () => {
    const client = new QueryClient()
    let gone = false
    mockApi({
      "GET /api/console/shops": () =>
        gone
          ? json({ error: { code: "not_found", message: "Not found." } }, 404)
          : json({ shops: SHOPS }),
    })
    renderConsole("/console", client)
    expect(await screen.findByText("Old Town Phones")).toBeInTheDocument()

    gone = true
    await client.refetchQueries()
    expect(
      await screen.findByText("The Console isn’t available")
    ).toBeInTheDocument()
    expect(screen.queryByText("Old Town Phones")).toBeNull()
    expect(screen.queryByText("We couldn’t refresh the shops")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("speaks Arabic with the person's language", async () => {
    mockApi({
      "GET /api/console/shops": () => json({ shops: SHOPS }),
    })
    renderConsole("/console", new QueryClient(), { arabic: true })
    expect(
      await screen.findByRole("heading", { level: 1, name: "وحدة التحكم" })
    ).toBeInTheDocument()
    const waiting = await screen.findByRole("group", {
      name: "بانتظار الموافقة",
    })
    expect(
      within(waiting).getByRole("link", { name: "مراجعة Corner Mobiles" })
    ).toBeInTheDocument()
    expect(within(waiting).getByText(/2 مستخدمين/)).toBeInTheDocument()
    const all = screen.getByRole("group", { name: "كل المتاجر" })
    expect(within(all).getAllByText(/أُنشئ في 10 .+ 2026/)).toHaveLength(3)
    expect(within(all).getByText(/لم يُفتح بعد/)).toBeInTheDocument()
    expect(screen.queryByText(/Created|Last active|Waiting/)).toBeNull()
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
  it("shows the shop, how it was set up and its users", async () => {
    mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
    })
    renderConsole("/console/b-1")

    expect(
      await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()
    const facts = screen.getByRole("region", { name: "Shop" })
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

    const users = screen.getByRole("group", { name: "Users" })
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
  })

  it("keeps the shop and offers a retry when a refresh fails", async () => {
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
  })

  it("drops the shop and stops when a refresh says the Console is gone", async () => {
    const client = new QueryClient()
    let gone = false
    const calls = mockApi({
      "GET /api/console/shops/b-1": () =>
        gone
          ? json({ error: { code: "not_found", message: "Not found." } }, 404)
          : json(detail()),
    })
    renderConsole("/console/b-1", client)
    expect(
      await screen.findByRole("heading", { level: 1, name: "Corner Mobiles" })
    ).toBeInTheDocument()

    gone = true
    await client.refetchQueries()
    expect(
      await screen.findByText("The Console isn’t available")
    ).toBeInTheDocument()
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

  it("names a nameless owner by email on the page and in the dialog", async () => {
    mockApi({
      "GET /api/console/shops/b-1": () =>
        json(detail({ shop: shop({ owner_name: "" }) })),
    })
    renderConsole("/console/b-1")
    const facts = await screen.findByRole("region", { name: "Shop" })
    expect(within(facts).getByText("sara@example.test")).toBeInTheDocument()
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Approve shop" }))
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByText(
        "sara@example.test can open their shop as soon as you approve it."
      )
    ).toBeInTheDocument()
  })

  it("says setup details are not there yet and offers no Approve for an open shop", async () => {
    mockApi({
      "GET /api/console/shops/b-2": () =>
        json(
          detail({
            shop: SHOPS[1]!,
            setup: null,
          })
        ),
    })
    renderConsole("/console/b-2")
    expect(
      await screen.findByText("Setup details aren’t available yet.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Approve shop" })).toBeNull()
  })

  it("asks for the password, approves, and refreshes", async () => {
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

  it("confirms with Google for a person with no password", async () => {
    const user = userEvent.setup()
    signedIn.user = googleOnly()
    const calls = mockApi({
      "GET /api/console/shops/b-1": () => json(detail()),
      "POST /api/console/shops/b-1/approve": () => json({ approved: true }),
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
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Corner Mobiles is approved. They can open their shop now."
      )
    )
    expect(confirmWithGoogle).toHaveBeenCalledOnce()
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      google_confirmation: "google-proof",
    })
  })

  it("says so when Google refuses the confirmation", async () => {
    const user = userEvent.setup()
    signedIn.user = googleOnly()
    mockApi({
      "GET /api/auth/me": () => json(googleOnly()),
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
  })

  it("closes and says the Console is gone when approving answers 404", async () => {
    const user = userEvent.setup()
    let gone = false
    mockApi({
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
  })

  it("says so when the shop does not exist", async () => {
    mockApi({})
    renderConsole("/console/missing")
    expect(
      await screen.findByText("We couldn’t find that shop.")
    ).toBeInTheDocument()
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

  it("opens for the product owner even while their own shop waits", async () => {
    await expect(load(person(true))).resolves.toBeUndefined()
  })

  it("is not found for everyone else", async () => {
    for (const session of [person(false, false), person(undefined, false)]) {
      await expect(load(session)).rejects.toSatisfy(isNotFound)
    }
  })

  it("sends anyone else whose shop waits to the waiting page", async () => {
    for (const session of [person(false), person()]) {
      await expect(load(session)).rejects.toSatisfy(
        (error) => isRedirect(error) && error.options.to === "/access"
      )
    }
  })

  it("sends a signed-out visitor to sign in", async () => {
    await expect(load(null)).rejects.toSatisfy(
      (error) => isRedirect(error) && error.options.to === "/login"
    )
  })
})
