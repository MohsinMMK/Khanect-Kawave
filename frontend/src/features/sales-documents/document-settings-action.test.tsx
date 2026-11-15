import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { describe, expect, it, vi } from "vite-plus/test"

import { DocumentActionsMenu } from "@/components/document-actions-menu"
import type { Role } from "@/lib/types"
import { useDocumentSettingsActionGroup } from "./document-settings-action"

const auth = vi.hoisted(() => ({ role: "owner" as Role }))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: { id: "u1", username: "u", role: auth.role } }),
}))

function Menu() {
  const group = useDocumentSettingsActionGroup()
  return group ? <DocumentActionsMenu groups={[group]} /> : <p>No menu</p>
}

function renderMenu() {
  const rootRoute = createRootRoute({ component: Outlet })
  const editorRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes/new",
    component: Menu,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    component: () => {
      const { section } = settingsRoute.useParams()
      return <p>Settings page {section}</p>
    },
  })
  const history = createMemoryHistory({ initialEntries: ["/quotes/new"] })
  const router = createRouter({
    routeTree: rootRoute.addChildren([editorRoute, settingsRoute]),
    history,
  })
  render(<RouterProvider router={router} />)
  return { history }
}

describe("useDocumentSettingsActionGroup", () => {
  it("links owners and accountants to the Invoices & quotes settings page and opens it from the editor menu", async () => {
    const user = userEvent.setup()
    for (const role of ["owner", "accountant"] as const) {
      auth.role = role
      renderMenu()
      await user.click(await screen.findByRole("button", { name: "Actions" }))
      expect(
        await screen.findByRole("menuitem", {
          name: "Invoice & quote settings",
        })
      ).toHaveAttribute("href", "/settings/documents")
      cleanup()
    }

    cleanup()
    auth.role = "owner"
    const { history } = renderMenu()
    await user.click(await screen.findByRole("button", { name: "Actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Invoice & quote settings" })
    )
    expect(await screen.findByText("Settings page documents")).toBeVisible()
    expect(history.location.pathname).toBe("/settings/documents")
  })

  it("is not offered to cashiers", async () => {
    auth.role = "cashier"
    renderMenu()
    expect(await screen.findByText("No menu")).toBeInTheDocument()
  })
})
