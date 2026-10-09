import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ForgotPasswordForm } from "./forgot-password-form"

afterEach(() => vi.unstubAllGlobals())

function renderForm() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: ForgotPasswordForm }),
    history: createMemoryHistory({ initialEntries: ["/forgot-password"] }),
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })

describe("password recovery", () => {
  it("acknowledges a resend without claiming delivery or signing in", async () => {
    const fetch = vi.fn(async (path: string) =>
      String(path).includes("lifecycle-status")
        ? json({
            signup_open: false,
            registration_enabled: true,
            email_configured: true,
          })
        : json({ accepted: true })
    )
    vi.stubGlobal("fetch", fetch)
    renderForm()
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("Verified account email"),
      "owner@example.test"
    )
    await user.click(
      screen.getByRole("button", { name: "Request reset email" })
    )
    expect(await screen.findByText("Check your email")).toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Send the reset email again" })
    )
    expect(await screen.findByRole("status")).toHaveTextContent(
      "This request does not sign you in."
    )
    expect(screen.queryByText(/delivered/i)).not.toBeInTheDocument()
    const resets = fetch.mock.calls.filter(([path]) =>
      String(path).includes("/api/auth/password/forgot")
    )
    expect(resets).toHaveLength(2)
  })
})
