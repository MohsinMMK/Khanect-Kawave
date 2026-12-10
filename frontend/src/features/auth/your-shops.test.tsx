import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import type { MyBusiness } from "@/lib/profile-api"

import { YourShopsPage } from "./your-shops"

const switchBusiness = vi.hoisted(() => vi.fn())
const dismissSwitchError = vi.hoisted(() => vi.fn())
const session = vi.hoisted(() => ({
  user: undefined as unknown,
  switchError: null as unknown,
}))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: session.user,
    switchError: session.switchError,
    switchBusiness,
    dismissSwitchError,
    logout: vi.fn(),
  }),
}))

function owner(businessId: string, complete = true) {
  return {
    id: "u1",
    username: "owner",
    role: "owner",
    identity: { kind: "managed", email: "owner@example.test" },
    current_business: { business_id: businessId, display_name: null },
    onboarding: { managed: true, complete },
  }
}

const shop = (
  id: string,
  name: string | null,
  more: Partial<MyBusiness> = {}
): MyBusiness => ({
  business_id: id,
  display_name: name,
  role: "admin",
  status: "open",
  ...more,
})

function renderPage(answer: () => Response, arriving = false) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answer())
  )
  const root = createRootRoute({ component: () => <Outlet /> })
  const at = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component })
  const path = arriving ? "/choose-shop" : "/your-shops"
  const router = createRouter({
    routeTree: root.addChildren([
      at(path, () => <YourShopsPage arriving={arriving} />),
      at("/", () => <p>Home page</p>),
      at("/onboarding", () => <p>Setup page</p>),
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

const shops = (...businesses: MyBusiness[]) => Response.json({ businesses })

afterEach(() => {
  cleanup()
  switchBusiness.mockReset()
  session.switchError = null
  vi.unstubAllGlobals()
})

describe("Your shops", () => {
  it("says how far each shop has got and what to do next there", async () => {
    session.user = owner("open")
    renderPage(() =>
      shops(
        shop("open", "Corner Shop"),
        shop("new", "New Café", { status: "setup" }),
        shop("wait", "Waiting Shop", {
          status: "waiting",
          access_pending: true,
        }),
        shop("no", "Refused Shop", {
          status: "declined",
          access_pending: true,
        }),
        shop("stop", "Paused Shop", { suspended: true }),
        shop("staff", "Someone Else’s", { status: "setup", role: "cashier" }),
        // An older server sends no status.
        shop("old", null, { status: undefined, access_pending: true })
      )
    )
    const rows = await screen.findAllByRole("listitem")
    expect(rows.map((row) => row.textContent?.replace(/\s+/g, " ")))
      .toMatchInlineSnapshot(`
      [
        "CCorner ShopOwnerOpen",
        "NNew CaféOwner · Finish setting upNot set up",
        "WWaiting ShopOwner · Enter your access codeWaiting",
        "RRefused ShopOwner · See whyNot approved",
        "PPaused ShopOwner · Contact KawavePaused",
        "SSomeone Else’sCashier · Not open yetWaiting",
        "UUnnamed shopOwner · Enter your access codeWaiting",
      ]
    `)
    expect(screen.getByRole("button", { current: true })).toHaveTextContent(
      "Corner Shop"
    )
    expect(screen.getByRole("button", { name: /Paused Shop/ })).toBeDisabled()
    expect(screen.getByRole("button", { name: /Waiting Shop/ })).toBeEnabled()
  })

  it("stays put with one shop, opens it without switching, and adds another", async () => {
    session.user = owner("new", false)
    const router = renderPage(() =>
      shops(shop("new", "New Café", { status: "setup" }))
    )
    const user = userEvent.setup()
    const row = await screen.findByRole("button", { name: /New Café/ })
    expect(router.state.location.pathname).toBe("/your-shops")
    await user.click(screen.getByRole("button", { name: "Add shop" }))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await user.click(row)
    expect(await screen.findByText("Setup page")).toBeInTheDocument()
    expect(switchBusiness).not.toHaveBeenCalled()
  })

  it("switches to another shop, and stays with the reason when it is refused", async () => {
    session.user = owner("a")
    const list = () => shops(shop("a", "Corner Shop"), shop("b", "Mall Kiosk"))
    switchBusiness.mockResolvedValue(owner("b"))
    renderPage(list)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /Mall Kiosk/ }))
    expect(switchBusiness).toHaveBeenCalledWith("b")
    expect(await screen.findByText("Home page")).toBeInTheDocument()
    cleanup()

    switchBusiness.mockRejectedValue(new Error("no"))
    session.switchError = new Error("no")
    const router = renderPage(list)
    await user.click(await screen.findByRole("button", { name: /Mall Kiosk/ }))
    expect(
      await screen.findByText("We couldn’t open that shop")
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/your-shops")
  })

  it("offers to read a failed list again, but just after sign-in opens the shop instead", async () => {
    session.user = owner("a")
    let fails = true
    renderPage(() =>
      fails
        ? Response.json({ error: { code: "x", message: "x" } }, { status: 500 })
        : shops(shop("a", "Corner Shop"))
    )
    const user = userEvent.setup()
    const retry = await screen.findByRole("button", { name: "Try again" })
    fails = false
    await user.click(retry)
    expect(
      await screen.findByRole("button", { name: /Corner Shop/ })
    ).toBeInTheDocument()
    cleanup()

    renderPage(
      () =>
        Response.json({ error: { code: "x", message: "x" } }, { status: 500 }),
      true
    )
    expect(await screen.findByText("Home page")).toBeInTheDocument()
  })

  it("sends a sign-in without Your shops to its own shop", async () => {
    session.user = { id: "u1", username: "owner", role: "owner" }
    renderPage(() => shops())
    expect(await screen.findByText("Home page")).toBeInTheDocument()
  })
})
