import { StrictMode } from "react"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  clearFragmentToken,
  type CredentialPurpose,
} from "@/lib/account-lifecycle"
import { CredentialForm } from "./credential-form"
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
function setup(purpose: CredentialPurpose) {
  window.history.replaceState(null, "", `/${purpose}#t=fixture-${purpose}`)
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <CredentialForm purpose={purpose} />,
    }),
    history: createMemoryHistory({ initialEntries: [`/${purpose}`] }),
  })
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>
  )
}
afterEach(() => {
  for (const purpose of ["setup", "invite", "reset"] as const) {
    window.history.replaceState(null, "", `/${purpose}`)
    clearFragmentToken(purpose)
  }
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
})
describe("email credential redemption", () => {
  it("captures and clears the fragment immediately and performs only one StrictMode inspection", async () => {
    const fetch = vi.fn(async () =>
      json({
        purpose: "setup",
        status: "valid",
        email_masked: "a***@example.test",
        business_name: "Example",
        expires_at: "2026-10-05T00:00:00Z",
      })
    )
    vi.stubGlobal("fetch", fetch)
    setup("setup")
    await screen.findByLabelText("New password")
    expect(window.location.hash).toBe("")
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0]).toEqual([
      "/api/auth/caps/inspect",
      expect.objectContaining({
        credentials: "omit",
        body: '{"token":"fixture-setup"}',
      }),
    ])
  })
  it("uses the current password for an existing invited account, with no role or new-password fields", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith("inspect")
        ? json({
            purpose: "invite",
            status: "valid",
            email_masked: "a***@example.test",
            role: "accountant",
            business_name: "Example",
            expires_at: "2026-10-05T00:00:00Z",
            password_ready: true,
          })
        : json({ accepted: true, signed_out: true })
    )
    vi.stubGlobal("fetch", fetch)
    setup("invite")
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("Current password"),
      "Existing-password-2026!"
    )
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Accept invitation" }))
    await screen.findByRole("heading", { name: "Invitation accepted" })
    expect(fetch.mock.calls).toEqual(
      expect.arrayContaining([
        [
          "/api/auth/invitations/accept",
          expect.objectContaining({
            credentials: "omit",
            body: '{"token":"fixture-invite","current_password":"Existing-password-2026!"}',
          }),
        ],
      ])
    )
    expect(fetch.mock.calls.some(([path]) => path === "/api/auth/login")).toBe(
      false
    )
  })
  it("clears a password after a lost confirmation response, preserving the bound invitation for review", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) =>
        path.endsWith("inspect")
          ? json({
              purpose: "invite",
              status: "valid",
              email_masked: "a***@example.test",
              role: "cashier",
              business_name: "Example",
              expires_at: "2026-10-05T00:00:00Z",
              password_ready: false,
            })
          : Promise.reject(new TypeError("lost response"))
      )
    )
    setup("invite")
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Full name"), "New Staff")
    await user.type(
      screen.getByLabelText("New password"),
      "New-password-long-2026!"
    )
    await user.click(screen.getByRole("button", { name: "Accept invitation" }))
    await waitFor(() =>
      expect(screen.getByLabelText("New password")).toHaveValue("")
    )
    expect(screen.getByLabelText("Full name")).toHaveValue("New Staff")
    expect(
      screen.getByText(/A lost response may mean the link was used/)
    ).toBeInTheDocument()
  })
  it("associates a missing invited name with Full name and accepts after correcting only that field", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith("inspect")
        ? json({
            purpose: "invite",
            status: "valid",
            email_masked: "a***@example.test",
            role: "cashier",
            business_name: "Example",
            expires_at: "2026-10-05T00:00:00Z",
            password_ready: false,
          })
        : json({ accepted: true, signed_out: true })
    )
    vi.stubGlobal("fetch", fetch)
    setup("invite")
    const user = userEvent.setup()
    const name = await screen.findByLabelText("Full name")
    const password = screen.getByLabelText("New password")
    await user.type(password, "New-password-long-2026!")
    await user.click(screen.getByRole("button", { name: "Accept invitation" }))
    expect(name).toHaveFocus()
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(name).toHaveAttribute("aria-describedby", "credential-name-error")
    expect(name).toHaveAccessibleDescription("Enter your full name.")
    expect(screen.getByText("Enter your full name.")).toHaveAttribute(
      "role",
      "alert"
    )
    expect(password).toHaveAttribute("aria-invalid", "false")
    expect(password).toHaveAccessibleDescription(
      "Use 15–256 characters without control characters."
    )
    expect(fetch).toHaveBeenCalledOnce()
    await user.type(name, "New Staff")
    expect(screen.queryByText("Enter your full name.")).not.toBeInTheDocument()
    expect(name).toHaveAttribute("aria-invalid", "false")
    expect(name).not.toHaveAttribute("aria-describedby")
    expect(password).toHaveValue("New-password-long-2026!")
    await user.click(screen.getByRole("button", { name: "Accept invitation" }))
    await screen.findByRole("heading", { name: "Invitation accepted" })
    expect(
      fetch.mock.calls.filter(([path]) => path.endsWith("accept"))
    ).toEqual([
      [
        "/api/auth/invitations/accept",
        expect.objectContaining({
          credentials: "omit",
          body: '{"token":"fixture-invite","new_password":"New-password-long-2026!","display_name":"New Staff"}',
        }),
      ],
    ])
  })
  it("focuses the first invalid invited field and clears only the edited field's error", async () => {
    const fetch = vi.fn(async () =>
      json({
        purpose: "invite",
        status: "valid",
        email_masked: "a***@example.test",
        role: "cashier",
        business_name: "Example",
        expires_at: "2026-10-05T00:00:00Z",
        password_ready: false,
      })
    )
    vi.stubGlobal("fetch", fetch)
    setup("invite")
    const user = userEvent.setup()
    const name = await screen.findByLabelText("Full name")
    const password = screen.getByLabelText("New password")
    const submit = screen.getByRole("button", { name: "Accept invitation" })
    await user.click(submit)
    expect(name).toHaveFocus()
    expect(name).toHaveAccessibleDescription("Enter your full name.")
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveAttribute(
      "aria-describedby",
      "credential-password-error"
    )
    expect(password).toHaveAccessibleDescription(
      "Use 15–256 characters without control characters."
    )
    await user.type(name, "New Staff")
    expect(name).toHaveAttribute("aria-invalid", "false")
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(
      document.getElementById("credential-password-error")
    ).toHaveTextContent("Use 15–256 characters without control characters.")
    await user.click(submit)
    expect(password).toHaveFocus()
    await user.clear(name)
    await user.type(name, " ")
    await user.click(submit)
    expect(name).toHaveFocus()
    await user.type(password, "New-password-long-2026!")
    expect(password).toHaveAttribute("aria-invalid", "false")
    expect(document.getElementById("credential-password-error")).toBeNull()
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(name).toHaveAccessibleDescription("Enter your full name.")
    await user.click(submit)
    expect(name).toHaveFocus()
    expect(fetch).toHaveBeenCalledOnce()
  })
  it("validates only the current password for an existing invited account", async () => {
    const fetch = vi.fn(async () =>
      json({
        purpose: "invite",
        status: "valid",
        email_masked: "a***@example.test",
        role: "accountant",
        business_name: "Example",
        expires_at: "2026-10-05T00:00:00Z",
        password_ready: true,
      })
    )
    vi.stubGlobal("fetch", fetch)
    setup("invite")
    const user = userEvent.setup()
    const password = await screen.findByLabelText("Current password")
    await user.click(screen.getByRole("button", { name: "Accept invitation" }))
    expect(password).toHaveFocus()
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveAccessibleDescription("Enter your current password.")
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledOnce()
    await user.type(password, "Existing-password-2026!")
    expect(password).toHaveAttribute("aria-invalid", "false")
    expect(password).toHaveAccessibleDescription(
      "Your invitation controls the business and role."
    )
  })
  it("shows an unavailable link and offers no redemption after failed inspection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          { error: { code: "unauthenticated", message: "Unavailable" } },
          401
        )
      )
    )
    setup("reset")
    await screen.findByText("Link unavailable")
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(window.location.hash).toBe("")
  })
  it("latches repeated confirmation clicks while the server response is pending", async () => {
    let resolve!: (value: Response) => void
    const fetch = vi.fn((path: string) =>
      path.endsWith("inspect")
        ? Promise.resolve(
            json({
              purpose: "setup",
              status: "valid",
              email_masked: "a***@example.test",
              business_name: "Example",
              expires_at: "2026-10-05T00:00:00Z",
            })
          )
        : new Promise<Response>((accept) => {
            resolve = accept
          })
    )
    vi.stubGlobal("fetch", fetch)
    setup("setup")
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("New password"),
      "New-password-long-2026!"
    )
    await user.dblClick(
      screen.getByRole("button", { name: "Confirm business setup" })
    )
    expect(
      fetch.mock.calls.filter(([path]) => path.endsWith("approve"))
    ).toHaveLength(1)
    await act(async () => {
      resolve(json({ approved: true, ready: true }))
    })
    await screen.findByRole("heading", { name: "Business account ready" })
  })
})
