import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, expect, it, vi } from "vite-plus/test"

import { AppearanceProvider } from "@/lib/appearance-context"

import { ConnectPage } from "./connect-page"
import { takeConnect } from "./connect-return"

const asked = { client_id: "app-1", state: "abc" }
const session = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock("@/lib/auth", () => ({ useAuth: () => session.value }))

beforeEach(() => sessionStorage.clear())

it("goes to sign in, keeping the request, when the session ended meanwhile", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json(
            {
              error: { code: "unauthorized", message: "Sign in.", details: {} },
            },
            { status: 401 }
          )
        : Response.json({
            name: "Automation",
            shop: "Test shop",
            scopes: ["customers.read"],
            returns_to: "app.example",
            refused: null,
          })
    )
  )
  function Page() {
    const [user, setUser] = useState<object | null>({
      role: "owner",
      username: "owner",
    })
    session.value = {
      user,
      isLoading: false,
      isError: false,
      refreshSession: async () => setUser(null),
    }
    return <ConnectPage asked={asked} />
  }
  const root = createRootRoute()
  const page = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component })
  const router = createRouter({
    routeTree: root.addChildren([
      page("/connect", Page),
      page("/login", () => <p>Sign in page</p>),
    ]),
    history: createMemoryHistory({ initialEntries: ["/connect"] }),
  })
  render(
    <AppearanceProvider>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppearanceProvider>
  )

  await userEvent.click(await screen.findByRole("button", { name: "Allow" }))

  await screen.findByText("Sign in page")
  expect(takeConnect()).toEqual(asked)
})
