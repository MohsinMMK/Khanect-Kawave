import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { describe, expect, it, vi } from "vite-plus/test"

import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { SettingsDialogContext } from "@/features/settings/settings-dialog-context"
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

function renderMenu(open?: (section: string) => void) {
  const rootRoute = createRootRoute({
    component: () =>
      open ? (
        <SettingsDialogContext value={open}>
          <Menu />
        </SettingsDialogContext>
      ) : (
        <Menu />
      ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/quotes/new"] }),
  })
  render(<RouterProvider router={router} />)
}

describe("useDocumentSettingsActionGroup", () => {
  it.each(["owner", "accountant"] as const)(
    "links %s to the settings section instead of opening a dialog over the editor",
    async (role) => {
      auth.role = role
      renderMenu(vi.fn())
      const user = userEvent.setup()
      await user.click(await screen.findByRole("button", { name: "Actions" }))
      expect(
        await screen.findByRole("menuitem", {
          name: "Invoice & quote settings",
        })
      ).toHaveAttribute("href", "/settings?section=documents")
    }
  )

  it("links to the settings section outside the app shell", async () => {
    auth.role = "owner"
    renderMenu()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Actions" }))
    expect(
      await screen.findByRole("menuitem", { name: "Invoice & quote settings" })
    ).toHaveAttribute("href", "/settings?section=documents")
  })

  it("is not offered to cashiers", async () => {
    auth.role = "cashier"
    renderMenu(vi.fn())
    expect(await screen.findByText("No menu")).toBeInTheDocument()
  })
})
