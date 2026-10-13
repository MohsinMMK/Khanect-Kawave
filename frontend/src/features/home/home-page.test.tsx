import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { HomePage } from "./home-page"

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: saleAction.open, warmSale: vi.fn() }),
}))

const authState = vi.hoisted(() => ({ role: "owner" }))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    "aria-label": ariaLabel,
    className,
  }: {
    children: ReactNode
    to: string
    "aria-label"?: string
    className?: string
  }) => (
    <a href={to} aria-label={ariaLabel} className={className}>
      {children}
    </a>
  ),
}))

afterEach(() => {
  saleAction.open.mockClear()
  authState.role = "owner"
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

describe("HomePage", () => {
  it("shows live sales, stock, and alert totals in the four-card overview", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/home-summary")) {
          return json({
            sales_total: "2840.00",
            transactions: 18,
            available_devices: 126,
          })
        }
        if (url.includes("/api/operational-alerts")) {
          return json([
            {
              id: "closed-till",
              severity: "warning",
              title: "Till closed",
              description: "Open till",
              count: 1,
              action_label: "Open till",
              action_href: "/money",
            },
            {
              id: "low-stock",
              severity: "warning",
              title: "Low stock",
              description: "Reorder stock",
              count: 2,
              action_label: "View stock",
              action_href: "/devices",
            },
          ])
        }
        if (url.includes("/api/settings"))
          return json({ shop_name: "Khanect Shop" })
        return json([])
      })
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <HomePage />
      </QueryClientProvider>
    )

    const overview = within(
      screen.getByRole("region", { name: "Today's overview" })
    )
    expect(await overview.findByText("QAR 2,840.00")).toBeInTheDocument()
    expect(overview.getByText("18")).toBeInTheDocument()
    expect(overview.getByText("126")).toBeInTheDocument()
    expect(await overview.findByText("3")).toBeInTheDocument()
    fireEvent.click(overview.getByRole("button", { name: /Things to do/ }))
    const alerts = within(screen.getByRole("dialog", { name: "Things to do" }))
    expect(alerts.getByText("Low stock")).toBeInTheDocument()
    expect(alerts.getByRole("link", { name: "View stock" })).toHaveAttribute(
      "href",
      "/devices"
    )
    expect(
      screen.queryByRole("region", { name: "Shop setup" })
    ).not.toBeInTheDocument()
  })

  it("keeps failed figures visibly unavailable and offers a retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (
          url.includes("/api/home-summary") ||
          url.includes("/api/operational-alerts")
        ) {
          return json(
            { error: { code: "unavailable", message: "Offline" } },
            503
          )
        }
        if (url.includes("/api/settings"))
          return json({ shop_name: "Khanect Shop" })
        return json([])
      })
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <HomePage />
      </QueryClientProvider>
    )

    const overview = within(
      screen.getByRole("region", { name: "Today's overview" })
    )
    expect((await overview.findAllByText("Unavailable")).length).toBe(4)
    expect(
      overview.getByRole("button", { name: "Retry figures" })
    ).toBeEnabled()
    expect(overview.queryByText("0")).not.toBeInTheDocument()
    fireEvent.click(overview.getByRole("button", { name: /Things to do/ }))
    expect(
      within(screen.getByRole("dialog", { name: "Things to do" })).getByRole(
        "button",
        { name: "Try again" }
      )
    ).toBeEnabled()
  })

  it.each(["owner", "accountant"] as const)(
    "keeps the $role header to status and next action while preserving first-use setup",
    async (role) => {
      authState.role = role
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = String(input)
          if (url.includes("/api/settings")) {
            return json({
              shop_name: "Khanect Shop",
              tax_status: "not_configured",
              tax_applied: false,
            })
          }
          if (url.includes("/api/periods")) return json([])
          if (url.includes("/api/cash-sessions")) return json([])
          if (url.includes("/api/products")) return json([])
          if (url.includes("/api/parties")) return json([])
          if (url.includes("/api/home-summary"))
            return json({
              sales_total: "0.00",
              transactions: 0,
              available_devices: 0,
            })
          if (url.includes("/api/operational-alerts")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        })
      )
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(
        <QueryClientProvider client={queryClient}>
          <HomePage />
        </QueryClientProvider>
      )
      const nextAction = within(
        screen.getByRole("region", { name: "Next action" })
      )
      const status = await nextAction.findByRole("button", {
        name: "Shop status: Accounting period not open; Till is closed",
      })
      expect(nextAction.getAllByRole("button")).toHaveLength(1)
      expect(nextAction.getAllByRole("link")).toHaveLength(1)
      expect(
        nextAction.getByRole("link", { name: "Open a period" })
      ).toHaveAttribute("href", "/accounting")
      expect(
        screen.queryByRole("button", { name: "Shop details" })
      ).not.toBeInTheDocument()
      fireEvent.click(status)
      const readiness = within(
        await screen.findByRole("dialog", { name: "Shop status" })
      )
      expect(readiness.getByText("Accounting period")).toBeInTheDocument()
      expect(
        readiness.getByText("Accounting period not open")
      ).toBeInTheDocument()
      expect(readiness.getByText("Till")).toBeInTheDocument()
      expect(readiness.getByText("Till is closed")).toBeInTheDocument()
      fireEvent.click(readiness.getByRole("button", { name: "Shop details" }))
      expect(
        within(screen.getByRole("dialog", { name: "Shop details" })).getByText(
          "Accounting period not open"
        )
      ).toBeInTheDocument()
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Shop details" })).getByRole(
          "button",
          { name: "Close" }
        )
      )
      expect(screen.getByRole("link", { name: /Add items/ })).toHaveAttribute(
        "href",
        "/catalog"
      )
      expect(
        screen.getByRole("link", { name: /Add customers/ })
      ).toHaveAttribute("href", "/customers")
      expect(
        screen.queryByText("Accessory moving average remains provisional.")
      ).not.toBeInTheDocument()
      expect(screen.queryByText(/local CLI bootstrap/i)).not.toBeInTheDocument()
      expect(
        screen.queryByText(/UI never shows that password/i)
      ).not.toBeInTheDocument()
    }
  )

  it("keeps the period action unavailable while status is loading", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/periods/open"))
          return new Promise<Response>(() => undefined)
        if (url.includes("/api/settings"))
          return json({ shop_name: "Khanect Shop" })
        if (url.includes("/api/home-summary"))
          return json({
            sales_total: "0.00",
            transactions: 0,
            available_devices: 0,
          })
        return json([])
      })
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <HomePage />
      </QueryClientProvider>
    )

    const nextAction = within(
      screen.getByRole("region", { name: "Next action" })
    )
    const status = await nextAction.findByRole("button", {
      name: "Shop status: Checking period; Till is closed",
    })
    expect(nextAction.getAllByRole("button")).toHaveLength(2)
    expect(
      nextAction.getByRole("button", { name: "Checking period" })
    ).toBeDisabled()
    expect(nextAction.queryByRole("link")).not.toBeInTheDocument()
    fireEvent.click(status)
    const readiness = within(
      screen.getByRole("dialog", { name: "Shop status" })
    )
    expect(readiness.getByText("Checking period")).toBeInTheDocument()
    expect(
      readiness.queryByText("Accounting period not open")
    ).not.toBeInTheDocument()
  })

  it("shows unavailable period status with retry, never false absence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/periods/open")) {
          return json(
            { error: { code: "unavailable", message: "Offline" } },
            503
          )
        }
        if (url.includes("/api/settings"))
          return json({ shop_name: "Khanect Shop" })
        if (url.includes("/api/home-summary"))
          return json({
            sales_total: "0.00",
            transactions: 0,
            available_devices: 0,
          })
        return json([])
      })
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <HomePage />
      </QueryClientProvider>
    )
    const nextAction = within(
      screen.getByRole("region", { name: "Next action" })
    )
    const status = await nextAction.findByRole("button", {
      name: "Shop status: Accounting period status unavailable; Till is closed",
    })
    expect(nextAction.getAllByRole("button")).toHaveLength(2)
    expect(screen.queryByText(/Open period: None/)).not.toBeInTheDocument()
    expect(
      nextAction.getByRole("button", { name: "Retry period" })
    ).toBeEnabled()
    fireEvent.click(status)
    expect(
      within(screen.getByRole("dialog", { name: "Shop status" })).getByText(
        "Accounting period status unavailable"
      )
    ).toBeInTheDocument()
  })
  it.each([
    {
      state: "pending",
      tillStatus: "Checking till",
      action: "Checking till",
    },
    { state: "closed", tillStatus: "Till is closed", action: "Open till" },
    { state: "open", tillStatus: "Till is open", action: "New sale" },
    {
      state: "error",
      tillStatus: "Till status unavailable",
      action: "Retry till",
    },
  ])(
    "gates the primary action when till is $state",
    async ({ state, tillStatus, action }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = String(input)
          if (url.includes("/api/periods/open"))
            return json([{ id: "p1", name: "September 2026" }])
          if (url.includes("/api/settings"))
            return json({
              shop_name: "Khanect Shop",
              tax_status: "not_configured",
            })
          if (url.includes("/api/home-summary"))
            return json({
              sales_total: "0.00",
              transactions: 0,
              available_devices: 0,
            })
          if (url.includes("/api/cash-sessions")) {
            if (state === "pending")
              return new Promise<Response>(() => undefined)
            if (state === "error")
              return json(
                { error: { code: "unavailable", message: "Offline" } },
                503
              )
            return json(
              state === "open"
                ? [
                    {
                      id: "t1",
                      status: "open",
                      opened_at: "2026-09-12T08:00:00Z",
                    },
                  ]
                : []
            )
          }
          return json([])
        })
      )
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(
        <QueryClientProvider client={client}>
          <HomePage />
        </QueryClientProvider>
      )
      const nextAction = within(
        screen.getByRole("region", { name: "Next action" })
      )
      const status = await nextAction.findByRole("button", {
        name: `Shop status: Accounting period open · September 2026; ${tillStatus}`,
      })
      if (state === "pending" || state === "error") {
        expect(
          nextAction.getByRole("button", { name: action })
        ).toBeInTheDocument()
        expect(nextAction.getAllByRole("button")).toHaveLength(2)
        expect(nextAction.queryByRole("link")).not.toBeInTheDocument()
      } else if (state === "open") {
        fireEvent.click(nextAction.getByRole("button", { name: action }))
        expect(saleAction.open).toHaveBeenCalledOnce()
      } else {
        expect(nextAction.getByRole("link", { name: action })).toHaveAttribute(
          "href",
          state === "open" ? "/sell" : "/money"
        )
        expect(nextAction.getAllByRole("link")).toHaveLength(1)
        expect(nextAction.getAllByRole("button")).toHaveLength(1)
      }
      fireEvent.click(status)
      const readiness = within(
        screen.getByRole("dialog", { name: "Shop status" })
      )
      expect(
        readiness.getByText("Accounting period open · September 2026")
      ).toBeInTheDocument()
      expect(readiness.getByText(tillStatus)).toBeInTheDocument()
    }
  )

  it("keeps accounting and supplier shortcuts out of the cashier home", async () => {
    authState.role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (String(input).includes("/api/settings"))
          return json({
            shop_name: "Khanect Shop",
            tax_status: "not_configured",
          })
        if (String(input).includes("/api/home-summary"))
          return json({
            sales_total: "0.00",
            transactions: 0,
            available_devices: 0,
          })
        return json([])
      })
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <HomePage />
      </QueryClientProvider>
    )
    const nextAction = within(
      screen.getByRole("region", { name: "Next action" })
    )
    const status = await nextAction.findByRole("button", {
      name: "Shop status: Accounting period not open; Till is closed",
    })
    expect(screen.getByText("Ask an owner or accountant")).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Open a period" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Record a purchase/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Customer balances/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Add items" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /Browse catalog/ })
    ).toHaveAttribute("href", "/catalog")
    expect(nextAction.queryByRole("link")).not.toBeInTheDocument()
    expect(nextAction.getAllByRole("button")).toHaveLength(1)
    fireEvent.click(status)
    expect(
      within(screen.getByRole("dialog", { name: "Shop status" })).getByText(
        "Till is closed"
      )
    ).toBeInTheDocument()
  })
})
