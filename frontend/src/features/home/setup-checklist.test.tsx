import type { ReactNode } from "react"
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
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { LocalReadiness, ReadinessStep } from "@/lib/types"

import { SetupChecklist } from "./setup-checklist"

const authState = vi.hoisted(() => ({ role: "owner" as string }))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  authState.role = "owner"
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function step(
  id: string,
  status: ReadinessStep["status"],
  href: string,
  label = id
): ReadinessStep {
  return {
    id,
    label,
    status,
    description: "",
    action_label: label,
    action_href: href,
  }
}

function readiness(
  steps: ReadinessStep[],
  overall: LocalReadiness["overall_status"] = "setup_required"
): LocalReadiness {
  return {
    business_profile: "general_retail",
    overall_status: overall,
    observed_required_steps: steps.filter((item) => item.status === "observed")
      .length,
    required_steps: steps.length,
    manual_review_steps: 0,
    total_steps: steps.length,
    steps,
    deferred_scope: [],
  }
}

function renderChecklist() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: SetupChecklist,
  })
  const catalog = createRoute({
    getParentRoute: () => root,
    path: "/catalog",
    validateSearch: (search: Record<string, unknown>) => ({
      create: search.create === true ? (true as const) : undefined,
    }),
    component: () => <p>Catalog page</p>,
  })
  const purchases = createRoute({
    getParentRoute: () => root,
    path: "/purchases",
    validateSearch: (search: Record<string, unknown>) => ({
      create: search.create === true ? (true as const) : undefined,
    }),
    component: () => <p>Purchases page</p>,
  })
  const accounting = createRoute({
    getParentRoute: () => root,
    path: "/accounting",
    validateSearch: (search: Record<string, unknown>) => ({
      task: search.task === "new-period" ? ("new-period" as const) : undefined,
    }),
    component: () => <p>Accounting page</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([home, catalog, purchases, accounting]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  return router
}

function renderPlain(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

const openSteps = [
  step("catalog", "missing", "/catalog", "Open catalog"),
  step("period", "missing", "/accounting?task=new-period", "Open accounting"),
  step("opening_stock", "missing", "/accounting", "Review accounting"),
  step("purchase", "missing", "/purchases", "Record your first purchase"),
]

describe("SetupChecklist", () => {
  it("titles the card with a real heading at the section level", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(readiness(openSteps)))
    )
    renderChecklist()
    const region = await screen.findByRole("region", {
      name: "Get ready to sell",
    })
    expect(
      within(region).getByRole("heading", {
        name: "Get ready to sell",
        level: 2,
      })
    ).toBeInTheDocument()
  })

  it("shows a skeleton while loading and hides the card when the three facts are observed", async () => {
    let resolve: (value: Response) => void = () => undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((accept) => {
            resolve = accept
          })
      )
    )
    renderChecklist()
    const region = await screen.findByRole("region", {
      name: "Get ready to sell",
    })
    expect(region).toHaveAttribute("aria-busy", "true")
    expect(region.querySelectorAll("[data-slot=skeleton]")).toHaveLength(3)
    resolve(
      json(
        readiness(
          [
            step("catalog", "observed", "/catalog"),
            step("period", "observed", "/accounting?task=new-period"),
            step("opening_stock", "missing", "/accounting"),
            step(
              "purchase",
              "observed",
              "/purchases",
              "Record your first purchase"
            ),
          ],
          "setup_required"
        )
      )
    )
    await waitFor(() => {
      expect(
        screen.queryByRole("region", { name: "Get ready to sell" })
      ).not.toBeInTheDocument()
    })
  })

  it("stays visible when overall status is review but a selling step is missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          readiness(
            [
              step("catalog", "missing", "/catalog", "Open catalog"),
              step("period", "observed", "/accounting?task=new-period"),
              step("opening_stock", "observed", "/accounting"),
              step(
                "purchase",
                "missing",
                "/purchases",
                "Record your first purchase"
              ),
            ],
            "recorded_facts_require_review"
          )
        )
      )
    )
    const router = renderChecklist()
    expect(
      await screen.findByRole("link", {
        name: /Add your first product/,
      })
    ).toHaveTextContent("To do")
    expect(
      screen.getByRole("link", { name: /Open an accounting period/ })
    ).toHaveTextContent("Done")
    const stock = screen.getByRole("link", {
      name: /Add your starting stock or record a purchase/,
    })
    expect(stock).toHaveTextContent("Done")
    expect(stock).toHaveTextContent("Review accounting")
    expect(screen.queryByText(/pilot/i)).not.toBeInTheDocument()
    await userEvent.setup().click(stock)
    expect(await screen.findByText("Accounting page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/accounting")
    expect(router.state.location.search).toEqual({})
  })

  it("uses router links for catalog, period, and a purchase", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(readiness(openSteps)))
    )
    const router = renderChecklist()
    const user = userEvent.setup()
    await screen.findByRole("link", { name: /Open purchases/ })
    expect(screen.queryByText(/pilot/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: /Open catalog/ }))
    expect(await screen.findByText("Catalog page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/catalog")
    expect(router.state.location.search).toEqual({})
  })

  it("follows the period link without a full reload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(readiness(openSteps)))
    )
    const router = renderChecklist()
    await userEvent
      .setup()
      .click(await screen.findByRole("link", { name: /Open accounting/ }))
    expect(await screen.findByText("Accounting page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/accounting")
    expect(router.state.location.search).toEqual({ task: "new-period" })
  })

  it("follows the purchase link without a full reload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(readiness(openSteps)))
    )
    const router = renderChecklist()
    await userEvent
      .setup()
      .click(await screen.findByRole("link", { name: /Open purchases/ }))
    expect(await screen.findByText("Purchases page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/purchases")
  })

  it.each(["cashier", "accountant"] as const)(
    "hides the card from a %s and does not request readiness",
    async (role) => {
      authState.role = role
      const fetch = vi.fn(async () => json(readiness(openSteps)))
      vi.stubGlobal("fetch", fetch)
      renderPlain(<SetupChecklist />)
      await waitFor(() => {
        expect(fetch).not.toHaveBeenCalled()
      })
      expect(
        screen.queryByRole("region", { name: "Get ready to sell" })
      ).not.toBeInTheDocument()
    }
  )

  it("shows one retry line when readiness is not a checklist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    renderChecklist()
    expect(
      await screen.findByText("Setup steps could not be loaded.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(
      screen.queryByRole("link", { name: /Open catalog/ })
    ).not.toBeInTheDocument()
  })
})
