import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  isRedirect,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { Route as AccessRoute } from "@/routes/access"
import { Route as AppRoute } from "@/routes/_app"
import { Route as IndexRoute } from "@/routes/index"
import type { AuthUser } from "@/lib/types"

import { AccessCodeForm } from "./access-code-form"
import { ApproveShopForm } from "./approve-shop-form"
import { waitingForAccess } from "./shop-access"
import { ConsoleAccessLink } from "@/features/console/console-access-link"

import { WaitingOtherShops } from "./waiting-other-shops"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const refreshSession = vi.hoisted(() => vi.fn(async () => null))
const switchBusiness = vi.hoisted(() => vi.fn(async () => ({})))
const signedIn = vi.hoisted(() => ({ user: undefined as unknown }))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    refreshSession,
    switchBusiness,
    switchError: null,
    user: signedIn.user,
  }),
}))

const readCurrentSession = vi.hoisted(() =>
  vi.fn(async (): Promise<AuthUser | null> => null)
)
vi.mock("@/lib/session-api", () => ({ readCurrentSession }))

function owner(accessPending: boolean | undefined, complete = true): AuthUser {
  return {
    id: "u1",
    username: "owner",
    role: "owner",
    identity: {
      kind: "managed",
      email: "owner@example.com",
      email_verified: true,
      display_name: "Owner",
      sign_in: { password: true, google: false },
    },
    current_business: {
      business_id: "b1",
      display_name: "Corner Shop",
      ...(accessPending === undefined ? {} : { access_pending: accessPending }),
    },
    onboarding: { managed: true, complete },
  } as AuthUser
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

type Call = { url: string; body: unknown; credentials?: RequestCredentials }

function mockFetch(...responses: Response[]): Call[] {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: input instanceof Request ? input.url : input.toString(),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        credentials: init?.credentials,
      })
      return responses.shift() ?? json({})
    })
  )
  return calls
}

function renderAt(path: string, page: () => React.ReactNode) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path, component: page }),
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
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/console",
        component: () => <p>Console page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

async function redirectTo(
  load: ((args: never) => unknown) | undefined,
  session: AuthUser | null
) {
  try {
    await load?.({
      context: { queryClient: { fetchQuery: async () => session } },
      search: {},
    } as never)
    return null
  } catch (error) {
    expect(isRedirect(error)).toBe(true)
    if (!isRedirect(error)) return null
    return error.options.to ?? null
  }
}

afterEach(() => {
  signedIn.user = undefined
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  window.history.replaceState(null, "", "/")
})

describe("a new shop waits for approval", () => {
  it("is waiting only when the server says so", () => {
    expect(waitingForAccess(owner(true))).toBe(true)
    expect(waitingForAccess(owner(false))).toBe(false)
    // Older servers omit the flag; those shops are open.
    expect(waitingForAccess(owner(undefined))).toBe(false)
    expect(waitingForAccess(null)).toBe(false)
  })

  it("keeps Home and the workspace closed after setup", async () => {
    expect(await redirectTo(IndexRoute.options.beforeLoad, owner(true))).toBe(
      "/access"
    )
    expect(await redirectTo(AppRoute.options.beforeLoad, owner(true))).toBe(
      "/access"
    )
    expect(await redirectTo(AppRoute.options.beforeLoad, owner(false))).toBe(
      null
    )
  })

  it("finishes shop setup first and opens the waiting page without a loop", async () => {
    expect(
      await redirectTo(IndexRoute.options.beforeLoad, owner(true, false))
    ).toBe("/onboarding")
    expect(
      await redirectTo(AccessRoute.options.beforeLoad, owner(true, false))
    ).toBe("/onboarding")
    expect(
      await redirectTo(AccessRoute.options.beforeLoad, owner(true))
    ).toBeNull()
    expect(await redirectTo(AccessRoute.options.beforeLoad, owner(false))).toBe(
      "/"
    )
    expect(await redirectTo(AccessRoute.options.beforeLoad, null)).toBe(
      "/login"
    )
  })
})

describe("access code", () => {
  it("checks the format before sending anything", async () => {
    readCurrentSession.mockResolvedValue(owner(true))
    const calls = mockFetch()
    renderAt("/access", () => <AccessCodeForm />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Access code"), "12a")
    await user.click(screen.getByRole("button", { name: "Open my shop" }))
    expect(screen.getByText("Enter the 6-digit access code.")).toBeVisible()
    expect(calls).toHaveLength(0)
  })

  it("says a wrong code is wrong and clears it", async () => {
    readCurrentSession.mockResolvedValue(owner(true))
    mockFetch(
      json(
        {
          error: {
            code: "access_code_wrong",
            message: "That access code is wrong.",
          },
        },
        422
      )
    )
    renderAt("/access", () => <AccessCodeForm />)
    const user = userEvent.setup()
    const input = await screen.findByLabelText("Access code")
    await user.type(input, "123 456")
    await user.click(screen.getByRole("button", { name: "Open my shop" }))
    expect(
      await screen.findByText("That code isn’t right. Check it and try again.")
    ).toBeVisible()
    expect(input).toHaveValue("")
  })

  it("sends the digits and opens Home on the right code", async () => {
    readCurrentSession.mockResolvedValue(owner(true))
    const calls = mockFetch(json({ access_pending: false }))
    const router = renderAt("/access", () => <AccessCodeForm />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Access code"), "123-456")
    await user.click(screen.getByRole("button", { name: "Open my shop" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
    expect(calls[0]?.url).toContain("/api/business/access")
    expect(calls[0]?.body).toEqual({ code: "123456" })
    expect(refreshSession).toHaveBeenCalled()
  })

  it("shows one approval toast when the code and the recheck both open the shop", async () => {
    readCurrentSession.mockResolvedValue(owner(true))
    mockFetch(json({ access_pending: false }))
    const router = renderAt("/access", () => <AccessCodeForm />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Access code"), "123456")
    readCurrentSession.mockResolvedValue(owner(false))
    await user.click(screen.getByRole("button", { name: "Open my shop" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
    const ids = vi
      .mocked(toast.success)
      .mock.calls.map(([, options]) => options?.id)
    expect(ids.length).toBeGreaterThan(0)
    expect(new Set(ids)).toEqual(new Set(["shop-access-approved"]))
  })

  it("opens Home on its own once the shop is approved", async () => {
    signedIn.user = owner(true)
    readCurrentSession.mockResolvedValue(owner(false))
    mockFetch()
    const router = renderAt("/access", () => <AccessCodeForm />)
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
  })

  it("goes to sign-in when the session ends while waiting", async () => {
    readCurrentSession.mockResolvedValue(null)
    mockFetch()
    const router = renderAt("/access", () => <AccessCodeForm />)
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not call another open shop an approval", async () => {
    signedIn.user = owner(true)
    const other = owner(false)
    other.current_business = {
      business_id: "b2",
      display_name: "Second Shop",
      access_pending: false,
    }
    readCurrentSession.mockResolvedValue(other)
    mockFetch()
    renderAt("/access", () => <AccessCodeForm />)
    await screen.findByLabelText("Access code")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(toast.success).not.toHaveBeenCalled()
  })
  it("does not call a shop approval when it was open from the start", async () => {
    // The form can mount on the new shop while a switch is finishing.
    signedIn.user = owner(false)
    readCurrentSession.mockResolvedValue(owner(false))
    mockFetch()
    renderAt("/access", () => <AccessCodeForm />)
    await screen.findByLabelText("Access code")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe("other shops while waiting", () => {
  it("lists only the person's other open shops and opens one", async () => {
    signedIn.user = owner(true)
    mockFetch(
      json({
        businesses: [
          {
            business_id: "b1",
            display_name: "Corner Shop",
            role: "admin",
            access_pending: true,
          },
          {
            business_id: "b2",
            display_name: "Second Shop",
            role: "admin",
            access_pending: false,
          },
          {
            business_id: "b3",
            display_name: "Third Shop",
            role: "cashier",
            access_pending: true,
          },
        ],
      })
    )
    const router = renderAt("/access", () => <WaitingOtherShops />)
    const open = await screen.findByRole("button", { name: "Open Second Shop" })
    expect(screen.queryByText("Corner Shop")).toBeNull()
    expect(screen.queryByText("Third Shop")).toBeNull()
    await userEvent.setup().click(open)
    expect(switchBusiness).toHaveBeenCalledWith("b2")
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
  })

  it("shows nothing when there is no other open shop", async () => {
    signedIn.user = owner(true)
    const calls = mockFetch(
      json({
        businesses: [
          {
            business_id: "b1",
            display_name: "Corner Shop",
            role: "admin",
            access_pending: true,
          },
        ],
      })
    )
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <WaitingOtherShops />
      </QueryClientProvider>
    )
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(container).toBeEmptyDOMElement()
  })
})

describe("the Console while waiting", () => {
  function productOwner(): AuthUser {
    const user = owner(true)
    return { ...user, identity: { ...user.identity!, console: true } }
  }

  it("links the product owner to the Console", async () => {
    signedIn.user = productOwner()
    const router = renderAt("/access", () => <ConsoleAccessLink />)
    const link = await screen.findByRole("link", { name: "Open Console" })
    await userEvent.setup().click(link)
    await waitFor(() => expect(router.state.location.pathname).toBe("/console"))
  })

  it("shows nothing for anyone else", async () => {
    signedIn.user = owner(true)
    renderAt("/access", () => (
      <>
        <p>Waiting page</p>
        <ConsoleAccessLink />
      </>
    ))
    await screen.findByText("Waiting page")
    expect(screen.queryByRole("link", { name: "Open Console" })).toBeNull()
  })

  it("shows nothing before the first password is set", async () => {
    const user = productOwner()
    signedIn.user = {
      ...user,
      identity: {
        ...user.identity!,
        sign_in: { password: false, google: false },
      },
    }
    renderAt("/access", () => (
      <>
        <p>Waiting page</p>
        <ConsoleAccessLink />
      </>
    ))
    await screen.findByText("Waiting page")
    expect(screen.queryByRole("link", { name: "Open Console" })).toBeNull()
  })
})

describe("emailed approve link", () => {
  it("drops the token from the address bar, shows the shop and approves it", async () => {
    window.history.replaceState(null, "", "/approve-shop#t=link-token-1")
    const calls = mockFetch(
      json({ shop_name: "Corner Shop", owner_email: "owner@example.com" }),
      json({ shop_name: "Corner Shop", owner_email: "owner@example.com" })
    )
    renderAt("/approve-shop", () => <ApproveShopForm />)
    expect(await screen.findByText("Corner Shop")).toBeVisible()
    expect(window.location.hash).toBe("")
    expect(screen.getByText("Owner: owner@example.com")).toBeVisible()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toContain("/api/access/inspect")
    expect(calls[0]?.credentials).toBe("omit")

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Approve shop" }))
    expect(await screen.findByText("Shop approved")).toBeVisible()
    expect(calls[1]?.url).toContain("/api/access/approve")
    expect(calls[1]?.body).toEqual({ token: "link-token-1" })
  })

  it("says the link is unavailable when it is unknown or already used", async () => {
    window.history.replaceState(null, "", "/approve-shop#t=used-token")
    mockFetch(
      json(
        {
          error: {
            code: "access_link_invalid",
            message: "This link is unavailable.",
          },
        },
        404
      )
    )
    renderAt("/approve-shop", () => <ApproveShopForm />)
    expect(await screen.findByText("Link unavailable")).toBeVisible()
  })

  it("says the link is unavailable without a token", async () => {
    const calls = mockFetch()
    renderAt("/approve-shop", () => <ApproveShopForm />)
    expect(await screen.findByText("Link unavailable")).toBeVisible()
    expect(calls).toHaveLength(0)
  })
})
