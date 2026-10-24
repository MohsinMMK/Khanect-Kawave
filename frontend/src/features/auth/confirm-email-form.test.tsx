import { StrictMode } from "react"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { clearFragmentToken } from "@/lib/account-lifecycle"

import { ConfirmEmailForm } from "./confirm-email-form"

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  })

function setup(response: () => Response, fragment = true) {
  window.history.replaceState(
    null,
    "",
    fragment ? "/confirm-email#t=fixture-email" : "/confirm-email"
  )
  const fetch = vi.fn(async () => response())
  vi.stubGlobal("fetch", fetch)
  const root = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/confirm-email",
        component: ConfirmEmailForm,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/login",
        component: () => <p>Login</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/confirm-email"] }),
  })
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>
  )
  return fetch
}

afterEach(() => {
  // A refused link keeps its token for a retry; the next case starts clean.
  window.history.replaceState(null, "", "/confirm-email")
  clearFragmentToken("shop-email")
  vi.unstubAllGlobals()
})

describe("ConfirmEmailForm", () => {
  it("confirms the link once, even when the page mounts twice", async () => {
    const fetch = setup(() => json({ confirmed: true }))
    expect(await screen.findByText("Your email is changed")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login"
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(window.location.hash).toBe("")
  })

  it("says an expired or used link has ended", async () => {
    setup(() =>
      json({ error: { code: "unauthenticated", message: "No." } }, 401)
    )
    expect(
      await screen.findByText("This link has expired or was already used")
    ).toBeInTheDocument()
  })

  it("says the link is missing when the page opens without one", async () => {
    const fetch = setup(() => json({ confirmed: true }), false)
    expect(
      await screen.findByText("This link has expired or was already used")
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
})
