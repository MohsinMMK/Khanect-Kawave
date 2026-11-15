import { useState } from "react"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { useSignOut } from "@/hooks/use-sign-out"

import { SignOutButton } from "./sign-out-button"

const logout = vi.fn<() => Promise<void>>()
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ logout }),
}))

/** The shop menu's use: a failed logout stays and says so. */
function ShellSignOut() {
  const { signOut } = useSignOut({ leaveOnFailure: false })
  const [failed, setFailed] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => void signOut().catch(() => setFailed(true))}
      >
        Sign out
      </button>
      {failed ? <p role="alert">Could not sign out</p> : null}
    </>
  )
}

async function renderButton(disabled?: boolean, shell = false) {
  const root = createRootRoute()
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () =>
      shell ? <ShellSignOut /> : <SignOutButton disabled={disabled} />,
  })
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    component: () => <p>Sign in page</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([index, login]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  return screen.findByRole("button", { name: "Sign out" })
}

describe("SignOutButton", () => {
  beforeEach(() => {
    logout.mockReset()
  })

  it("signs out, then opens sign-in", async () => {
    logout.mockResolvedValue(undefined)
    const button = await renderButton()
    await userEvent.setup().click(button)
    expect(logout).toHaveBeenCalledTimes(1)
    expect(await screen.findByText("Sign in page")).toBeInTheDocument()
  })

  it("still leaves when the logout request fails", async () => {
    logout.mockImplementation(() => Promise.reject(new Error("offline")))
    await userEvent.setup().click(await renderButton())
    expect(await screen.findByText("Sign in page")).toBeInTheDocument()
  })

  it("stays and reports a failed logout when the shell asks it to", async () => {
    logout.mockImplementation(() => Promise.reject(new Error("offline")))
    await userEvent.setup().click(await renderButton(false, true))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not sign out"
    )
    expect(screen.queryByText("Sign in page")).not.toBeInTheDocument()
  })

  it("is held while the page asks, and after it was pressed", async () => {
    const held = await renderButton(true)
    expect(held).toBeDisabled()
    await userEvent.setup().click(held)
    expect(logout).not.toHaveBeenCalled()
  })

  it("cannot be pressed twice", async () => {
    logout.mockReturnValue(new Promise(() => undefined))
    const button = await renderButton()
    await userEvent.setup().click(button)
    await waitFor(() => expect(button).toBeDisabled())
    expect(logout).toHaveBeenCalledTimes(1)
  })
})
