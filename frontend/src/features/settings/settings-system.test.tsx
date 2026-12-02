import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"

import type { ShopSettings } from "@/lib/types"
import { SystemSection } from "./settings-system"

// The Learn rows have their own test; here they only need to render.
vi.mock("@/components/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({
    ready: true,
    seen: () => true,
    mark: vi.fn(),
    reset: vi.fn(async () => undefined),
  }),
}))

function settings(overrides: Partial<ShopSettings> = {}): ShopSettings {
  return {
    tax_status: "not_configured",
    tax_applied: false,
    tax_configured: false,
    compliance_certified: false,
    not_legal_guidance: true,
    accessory_cost_method: "moving_weighted_average",
    accessory_cost_policy_status: "provisional_review_before_business_use",
    ...overrides,
  } as ShopSettings
}

async function renderSystem(shop: ShopSettings) {
  const rootRoute = createRootRoute()
  const page = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <SystemSection settings={shop} />,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  await screen.findByText("Stock cost method")
}

describe("System information valuation", () => {
  it("names the cost method in plain words, not the stored status", async () => {
    await renderSystem(settings())
    expect(screen.getByText("Average cost")).toBeInTheDocument()
    expect(
      screen.getByText("Average price paid for accessories at each location.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/provisional/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/review before/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/accountant review/i)).not.toBeInTheDocument()
    cleanup()

    await renderSystem(
      settings({
        capabilities: { device_identity: false },
      } as Partial<ShopSettings>)
    )
    expect(
      screen.getByText("Average price paid for stock at each location.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/accessories/i)).not.toBeInTheDocument()
    cleanup()

    await renderSystem(settings({ accessory_cost_method: "latest_purchase" }))
    expect(screen.getByText("Latest purchase")).toBeInTheDocument()
    expect(
      screen.queryByText(/accessories are costed/i)
    ).not.toBeInTheDocument()
  })

  it("words the tax state once, never as the stored marker", async () => {
    await renderSystem(settings())
    expect(screen.getByText("Not set up")).toBeInTheDocument()
    expect(screen.queryByText(/not.configured/i)).not.toBeInTheDocument()
    cleanup()

    await renderSystem(
      settings({ tax_configured: true, tax_status: "zero_rated_exports" })
    )
    expect(screen.getByText("Zero rated exports")).toBeInTheDocument()
    cleanup()

    await renderSystem(settings({ tax_configured: true, tax_applied: true }))
    expect(screen.getByText("Applied")).toBeInTheDocument()
  })
})
