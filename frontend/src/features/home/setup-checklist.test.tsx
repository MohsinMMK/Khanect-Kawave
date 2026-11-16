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
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { LocalReadiness, ReadinessStep } from "@/lib/types"

import { SetupChecklist } from "./setup-checklist"

const authState = vi.hoisted(() => ({ role: "owner" as string }))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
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
  const sell = createRoute({
    getParentRoute: () => root,
    path: "/sell",
    component: () => <p>Sell page</p>,
  })
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/settings/$section",
    component: () => <p>Settings page</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      home,
      catalog,
      purchases,
      accounting,
      sell,
      settings,
    ]),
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
  it("shows a skeleton while loading, hides the card once products and stock are in and shows one retry line for a non-checklist answer", async () => {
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
      name: "Setup checklist",
    })
    expect(region).toHaveAttribute("aria-busy", "true")
    expect(region.querySelectorAll("[data-slot=skeleton]")).toHaveLength(2)
    resolve(
      json(
        readiness(
          [
            step("catalog", "observed", "/catalog"),
            // Setup opens the books; Home's status covers a missing period.
            step("period", "missing", "/accounting?task=new-period"),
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
        screen.queryByRole("region", { name: "Setup checklist" })
      ).not.toBeInTheDocument()
    })

    // A readiness answer that is not a checklist shows one retry line.
    cleanup()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    renderChecklist()
    expect(
      await screen.findByText("Setup steps could not be loaded.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Reload checklist" })
    ).toBeEnabled()
    expect(
      screen.queryByRole("link", { name: /Open catalog/ })
    ).not.toBeInTheDocument()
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
      screen.queryByRole("link", { name: /accounting period/ })
    ).not.toBeInTheDocument()
    const stock = screen.getByRole("link", {
      name: /Add your starting stock or record a purchase/,
    })
    expect(stock).toHaveTextContent("Done")
    expect(stock).toHaveTextContent("Your stock is recorded.")
    expect(screen.getByText("1 of 2 done")).toBeInTheDocument()
    expect(screen.queryByText(/pilot/i)).not.toBeInTheDocument()
    await userEvent.setup().click(stock)
    expect(await screen.findByText("Accounting page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/accounting")
    expect(router.state.location.search).toEqual({ view: "opening" })
  })

  it("lists the first sale and an optional staff row, opens each task and stays until the first sale", async () => {
    const steps = [
      step("catalog", "observed", "/catalog"),
      step("team", "missing", "/settings?section=team"),
      step("period", "observed", "/accounting?task=new-period"),
      step("opening_stock", "missing", "/accounting"),
      step("purchase", "observed", "/purchases"),
      step("sale", "missing", "/sell"),
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(readiness(steps)))
    )
    const router = renderChecklist()
    const region = await screen.findByRole("region", {
      name: "Setup checklist",
    })
    expect(region.closest("[data-tour=setup]")).not.toBeNull()
    // The optional staff row does not count towards the progress.
    expect(await screen.findByText("2 of 3 done")).toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: "2 of 3 done" })
    ).toBeInTheDocument()
    const rows = within(region).getAllByRole("link")
    expect(
      rows.map(
        (row) => row.querySelector("[data-slot=item-title]")?.textContent
      )
    ).toEqual([
      "Add your first product",
      "Add your starting stock or record a purchase",
      "Complete your first sale",
      "Add a staff member",
    ])
    expect(
      screen.getByRole("link", { name: /Add a staff member/ })
    ).toHaveTextContent(/Optional/)
    await userEvent
      .setup()
      .click(screen.getByRole("link", { name: /Complete your first sale/ }))
    expect(await screen.findByText("Sell page")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/sell")
  })

  it("opens the new product and new purchase tasks from their rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(readiness(openSteps)))
    )
    const router = renderChecklist()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("link", { name: /Add your first product/ })
    )
    expect(await screen.findByText("Catalog page")).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ create: true })
    await router.navigate({ to: "/" })
    const stock = await screen.findByRole("link", {
      name: /Add your starting stock or record a purchase/,
    })
    expect(stock).toHaveTextContent(
      "Record what you bought with its cost. Saving adds the stock."
    )
    await user.click(stock)
    expect(await screen.findByText("Purchases page")).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ create: true })
  })

  it("hides the card from a cashier and an accountant and does not request readiness", async () => {
    for (const role of ["cashier", "accountant"] as const) {
      authState.role = role
      const fetch = vi.fn(async () => json(readiness(openSteps)))
      vi.stubGlobal("fetch", fetch)
      renderPlain(<SetupChecklist />)
      await waitFor(() => {
        expect(fetch).not.toHaveBeenCalled()
      })
      expect(
        screen.queryByRole("region", { name: "Setup checklist" })
      ).not.toBeInTheDocument()
      cleanup()
    }
  })
})
