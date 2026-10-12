import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { GettingStartedGuide } from "./getting-started-guide"

const paths = [
  "/",
  "/settings",
  "/accounting",
  "/customers",
  "/suppliers",
  "/catalog",
  "/purchases",
  "/purchase-orders",
  "/sell",
  "/invoices",
  "/quotes",
  "/money",
  "/stock-movements",
  "/stocktakes",
  "/transfers",
  "/lots",
  "/reports",
  "/devices",
  "/trade-ins",
  "/warranties",
  "/adjustments",
] as const

function renderGuide(role: "owner" | "accountant" | "cashier") {
  const root = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: root.addChildren(
      paths.map((path) =>
        createRoute({
          getParentRoute: () => root,
          path,
          component: () => (
            <GettingStartedGuide
              open
              onOpenChange={() => undefined}
              role={role}
            />
          ),
        })
      )
    ),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("Getting started", () => {
  it("links owners to the home checklist and hides that link from staff", async () => {
    const owner = renderGuide("owner")
    expect(
      await screen.findByRole("link", { name: "Get ready to sell" })
    ).toHaveAttribute("href", "/")
    expect(
      screen.getByText(/The card disappears when those are done/)
    ).toBeInTheDocument()
    owner.unmount()
    const accountant = renderGuide("accountant")
    expect(
      await screen.findByRole("link", { name: "Settings" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Get ready to sell" })
    ).not.toBeInTheDocument()
    accountant.unmount()
  })

  it("names held sales and tills in plain words", async () => {
    const user = userEvent.setup()
    renderGuide("owner")
    await user.click(
      await screen.findByRole("button", { name: /Serve a customer/ })
    )
    expect(
      await screen.findByText(/sales order before the customer buys/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/held cart/)).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: /Manage money and stock/ })
    )
    expect(
      await screen.findByText(/covers opening and closing the till/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/cash-session/)).not.toBeInTheDocument()
  })
})
