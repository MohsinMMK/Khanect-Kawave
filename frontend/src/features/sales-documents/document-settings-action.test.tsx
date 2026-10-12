import { render, screen } from "@testing-library/react"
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
  it.each(["owner", "accountant"] as const)(
    "links %s to the Invoices & quotes settings page",
    async (role) => {
      auth.role = role
      renderMenu()
      const user = userEvent.setup()
      await user.click(await screen.findByRole("button", { name: "Actions" }))
      expect(
        await screen.findByRole("menuitem", {
          name: "Invoice & quote settings",
        })
      ).toHaveAttribute("href", "/settings/documents")
    }
  )

  it("opens the settings page from the editor menu", async () => {
    auth.role = "owner"
    const { history } = renderMenu()
    const user = userEvent.setup()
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
