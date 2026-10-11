import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import type { ShopSettings } from "@/lib/types"
import { SystemSection } from "./settings-system"

function settings(overrides: Partial<ShopSettings> = {}): ShopSettings {
  return {
    tax_status: "not_configured",
    tax_applied: false,
    tax_configured: false,
    compliance_certified: false,
    not_legal_guidance: true,
    accessory_cost_method: "moving_average",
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
  await screen.findByText("Inventory valuation")
}

describe("System information valuation", () => {
  it("shows the moving average method in plain words, not the stored status", async () => {
    await renderSystem(settings())
    expect(screen.getByText("Moving average cost")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Accessory stock is valued at the average cost of what is on hand in each location."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/provisional/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/review before/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/accountant review/i)).not.toBeInTheDocument()
  })

  it("names another cost method readably", async () => {
    await renderSystem(settings({ accessory_cost_method: "latest_purchase" }))
    expect(screen.getByText("Latest purchase")).toBeInTheDocument()
    expect(
      screen.getByText("Accessory cost method: Latest purchase.")
    ).toBeInTheDocument()
  })
})
