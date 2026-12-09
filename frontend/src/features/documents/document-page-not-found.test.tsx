import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import { DocumentPage } from "./document-page"

const OWNER: AuthUser = {
  id: "owner-1",
  username: "owner",
  role: "owner",
  current_business: { business_id: "shop-1", display_name: "Shop" },
}
const STORAGE_KEY = "kawave.nav-memory:owner-1:shop-1"
const GONE_HREF = "/documents/gone-1"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => OWNER,
  useAuth: () => ({ user: OWNER }),
}))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: vi.fn(), warmSale: vi.fn() }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

function renderMissingDocument() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "not_found", message: "Document not found" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        )
    )
  )
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "/_app",
    component: () => <Outlet />,
  })
  const documentRoute = createRoute({
    getParentRoute: () => appRoute,
    path: "documents/$documentId",
    component: DocumentPage,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([appRoute.addChildren([documentRoute])]),
    history: createMemoryHistory({ initialEntries: [GONE_HREF] }),
  })
  render(<RouterProvider router={router} />)
}

describe("DocumentPage for a record that is gone", () => {
  it("says it is not found, offers no retry and removes its pin", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        pinned: [{ href: GONE_HREF, label: "SI-9", kind: "invoice" }],
        recent: [{ href: GONE_HREF, label: "SI-9", kind: "invoice" }],
      })
    )
    renderMissingDocument()

    expect(await screen.findByText("Record not found")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Remove pin" }))
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      pinned: unknown[]
      recent: unknown[]
    }
    expect(stored.pinned).toEqual([])
    expect(stored.recent).toEqual([])
    expect(
      screen.queryByRole("button", { name: "Remove pin" })
    ).not.toBeInTheDocument()
  })
})
