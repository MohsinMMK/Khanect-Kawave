import { ThemeProvider } from "@/components/theme-provider"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { AuthLayout } from "./auth-layout"

function renderLayout(description: string) {
  const root = createRootRoute({
    component: () => (
      <ThemeProvider>
        <Outlet />
      </ThemeProvider>
    ),
  })
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    component: () => (
      <AuthLayout title="Welcome back" description={description}>
        <p>Form</p>
      </AuthLayout>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([login]),
    history: createMemoryHistory({ initialEntries: ["/login"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("AuthLayout", () => {
  it("shows the page description under the heading", async () => {
    const description =
      "Sign in to your workspace. New owners finish a short setup after signing in."
    renderLayout(description)
    expect(
      await screen.findByRole("heading", { name: "Welcome back" })
    ).toBeInTheDocument()
    const copy = screen.getByText(description)
    expect(copy.tagName).toBe("P")
    expect(
      screen.queryByRole("button", { name: "About account access" })
    ).not.toBeInTheDocument()
  })

  it("keeps the decorative aside text out of the heading order", async () => {
    renderLayout("Description")
    expect(
      await screen.findByRole("heading", { name: "Welcome back" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /Your business/ })
    ).not.toBeInTheDocument()
    expect(screen.getByText(/Your business\./)).toBeInTheDocument()
  })
})
