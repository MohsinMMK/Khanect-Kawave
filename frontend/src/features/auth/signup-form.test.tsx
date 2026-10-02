import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SignupForm } from "./signup-form"

afterEach(() => vi.unstubAllGlobals())

function renderSignup() {
  const router = createRouter({
    routeTree: createRootRoute({ component: SignupForm }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("Signup preview", () => {
  it("validates and focuses first invalid field", async () => {
    const user = userEvent.setup()
    renderSignup()
    await user.click(
      await screen.findByRole("button", { name: "Preview owner account" })
    )
    expect(screen.getByText("Enter your full name.")).toBeInTheDocument()
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument()
    expect(screen.getByLabelText("Full name")).toHaveFocus()
  })

  it("reviews account without requests or persisted password", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    const user = userEvent.setup()
    renderSignup()
    await user.type(await screen.findByLabelText("Full name"), "Alex Owner")
    await user.type(screen.getByLabelText("Email address"), "alex@example.com")
    await user.type(screen.getByLabelText("Password"), "Sample-password-2026!")
    await user.click(screen.getByRole("button", { name: "Show password" }))
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text")
    await user.click(
      screen.getByRole("button", { name: "Preview owner account" })
    )
    expect(await screen.findByText("No account created")).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Account preview ready" })
      ).toHaveFocus()
    )
    expect(fetch).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Edit preview" }))
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(screen.getByLabelText("Full name")).toHaveValue("Alex Owner")
  })

  it("requires invitation for staff and never offers role selection", async () => {
    const user = userEvent.setup()
    renderSignup()
    await user.click(await screen.findByRole("tab", { name: "Join a team" }))
    await user.click(
      screen.getByRole("button", { name: "Preview staff account" })
    )
    expect(
      screen.getByText("Enter the invitation code from your business owner.")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Invitation code")).toHaveFocus()
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
  })
})
