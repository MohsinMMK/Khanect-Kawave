import { StrictMode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  captureFragmentToken,
  clearFragmentToken,
  type CredentialPurpose,
  type LifecycleStatus,
} from "@/lib/account-lifecycle"
import { googleNavigation, type GoogleResultCode } from "@/lib/google-sign-in"
import { keys } from "@/lib/query-keys"
import { CredentialForm } from "./credential-form"
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
const googleOff: LifecycleStatus = {
  registration_enabled: true,
  email_configured: true,
  signup_open: true,
  google_sign_in: false,
  google_signup_open: false,
}
/**
 * `lifecycle` seeds the public lifecycle status the invite form reads, so
 * fetch mocks see only credential calls; `"fetch"` leaves it to the mock.
 */
function setup(
  purpose: CredentialPurpose,
  {
    lifecycle = googleOff,
    fragment = true,
    googleResult,
    onSignedIn,
  }: {
    lifecycle?: LifecycleStatus | "fetch"
    onSignedIn?: () => Promise<void>
    /** False: the page opened without the emailed `#t=` link token. */
    fragment?: boolean
    googleResult?: GoogleResultCode
  } = {}
) {
  window.history.replaceState(
    null,
    "",
    fragment ? `/${purpose}#t=fixture-${purpose}` : `/${purpose}`
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  if (lifecycle !== "fetch")
    queryClient.setQueryData(keys.publicLifecycleStatus, lifecycle)
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/setup",
        component: () => (
          <CredentialForm purpose="setup" onSignedIn={onSignedIn} />
        ),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/invite",
        component: () => (
          <CredentialForm purpose="invite" googleResult={googleResult} />
        ),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/reset",
        component: () => <CredentialForm purpose="reset" />,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/forgot-password",
        component: () => <p>Forgot password</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/signup",
        component: () => <p>Signup</p>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/login",
        component: () => <p>Login</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [`/${purpose}`] }),
  })
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>
  )
  return router
}
function resetCase() {
  for (const purpose of ["setup", "invite", "reset"] as const) {
    window.history.replaceState(null, "", `/${purpose}`)
    clearFragmentToken(purpose)
  }
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
}
/** Clears one rendered case so the next case in the same test starts fresh. */
function resetRenderedCase() {
  cleanup()
  resetCase()
}
afterEach(resetCase)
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
  it("validates and uses only the current password for an existing invited account, with no role or new-password fields", async () => {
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
  it("keeps the bound invitation after a lost confirmation response or a wrong current password", async () => {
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
    // The lost response clears the password but keeps the rest for review.
    await waitFor(() =>
      expect(screen.getByLabelText("New password")).toHaveValue("")
    )
    expect(screen.getByLabelText("Full name")).toHaveValue("New Staff")
    expect(screen.getByText(/The link may already be used/)).toBeInTheDocument()

    resetRenderedCase()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) =>
        String(path).endsWith("inspect")
          ? json({
              purpose: "invite",
              status: "valid",
              email_masked: "a***@example.test",
              role: "accountant",
              business_name: "Example",
              expires_at: "2026-10-05T00:00:00Z",
              password_ready: true,
            })
          : json(
              {
                error: {
                  code: "unauthenticated",
                  message: "Current password is incorrect",
                },
              },
              401
            )
      )
    )
    setup("invite")
    await user.type(
      await screen.findByLabelText("Current password"),
      "Wrong-password-2026!"
    )
    await user.click(screen.getByRole("button", { name: "Accept invitation" }))
    // The error shows beside the form; the link is kept for another try.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The link may already be used."
    )
    expect(screen.queryByText("Link unavailable")).not.toBeInTheDocument()
    expect(captureFragmentToken("invite")).not.toBeNull()
    expect(screen.getByLabelText("Current password")).toBeInTheDocument()
  })
  it("focuses the first invalid invited field, clears only the edited field's error and accepts once corrected", async () => {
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
    // Only the missing name is wrong now, and it is tied to Full name.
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
    await user.clear(name)
    await user.type(name, "New Staff")
    expect(screen.queryByText("Enter your full name.")).not.toBeInTheDocument()
    expect(name).toHaveAttribute("aria-invalid", "false")
    expect(name).not.toHaveAttribute("aria-describedby")
    expect(password).toHaveValue("New-password-long-2026!")
    await user.click(submit)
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
  it("shows an unavailable link with the right way forward for reset, invite and setup", async () => {
    const unavailable = (status: number) =>
      vi.fn(async () =>
        json(
          { error: { code: "unauthenticated", message: "Unavailable" } },
          status
        )
      )
    const user = userEvent.setup()

    vi.stubGlobal("fetch", unavailable(401))
    const resetRouter = setup("reset")
    await screen.findByText("Link unavailable")
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(window.location.hash).toBe("")
    await user.click(
      screen.getByRole("link", { name: "Request a new reset link" })
    )
    expect(await screen.findByText("Forgot password")).toBeInTheDocument()
    expect(resetRouter.state.location.pathname).toBe("/forgot-password")

    resetRenderedCase()
    vi.stubGlobal("fetch", unavailable(401))
    setup("invite")
    await screen.findByText("Link unavailable")
    expect(
      screen.getByText(/Ask your shop owner for a new invitation/)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Request a new reset link" })
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(window.location.hash).toBe("")

    resetRenderedCase()
    vi.stubGlobal("fetch", unavailable(410))
    const setupRouter = setup("setup")
    await screen.findByText("Link unavailable")
    await user.click(
      screen.getByRole("link", { name: "Request a new setup email" })
    )
    expect(await screen.findByText("Signup")).toBeInTheDocument()
    expect(setupRouter.state.location.pathname).toBe("/signup")
    expect(window.location.hash).toBe("")
  })
  it("asks to open the link again when a reload has lost it", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup("setup", { fragment: false })
    expect(await screen.findByText("Open the link again")).toBeInTheDocument()
    expect(screen.queryByText("Link unavailable")).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("routes a definite invalid redemption to the unavailable link and forgets the token", async () => {
    let inspections = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) =>
        String(path).endsWith("inspect")
          ? ++inspections === 1
            ? json({
                purpose: "setup",
                status: "valid",
                email_masked: "a***@example.test",
                business_name: "Example",
                expires_at: "2026-10-05T00:00:00Z",
              })
            : json({ purpose: "setup", status: "expired" })
          : json(
              { error: { code: "unauthenticated", message: "Expired" } },
              401
            )
      )
    )
    setup("setup")
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("New password"),
      "New-password-long-2026!"
    )
    await user.click(screen.getByRole("button", { name: "Confirm shop setup" }))
    expect(await screen.findByText("Link unavailable")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Request a new setup email" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(captureFragmentToken("setup")).toBeNull()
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
      screen.getByRole("button", { name: "Confirm shop setup" })
    )
    expect(
      fetch.mock.calls.filter(([path]) => path.endsWith("approve"))
    ).toHaveLength(1)
    await act(async () => {
      resolve(json({ approved: true, ready: true }))
    })
    await screen.findByRole("heading", { name: "Email confirmed" })
  })
})

describe("email confirmation after signup", () => {
  const chosen = {
    purpose: "setup",
    status: "valid",
    email_masked: "a***@example.test",
    business_name: "Khanect shop",
    expires_at: "2026-10-05T00:00:00Z",
    password_chosen: true,
  }

  it("asks for the chosen password and keeps the link after a wrong one", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith("inspect")
        ? json(chosen)
        : json(
            {
              error: {
                code: "password_mismatch",
                message:
                  "That is not the password you chose when you signed up.",
              },
            },
            400
          )
    )
    vi.stubGlobal("fetch", fetch)
    const onSignedIn = vi.fn(async () => undefined)
    setup("setup", { onSignedIn })
    const user = userEvent.setup()
    await screen.findByRole("button", { name: "Confirm email" })
    expect(
      screen.getByRole("heading", { name: "Confirm your email" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    // The recovery path for a forgotten password is stated at the field.
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
      "Forgot it? Sign up again with the same email for a new link."
    )
    await user.click(screen.getByRole("button", { name: "Confirm email" }))
    expect(
      screen.getByText("Enter the password you chose.")
    ).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledOnce()

    await user.type(screen.getByLabelText("Password"), "short")
    await user.click(screen.getByRole("button", { name: "Confirm email" }))
    expect(
      await screen.findByText(
        "That is not the password you chose when you signed up."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(screen.queryByText("Link unavailable")).not.toBeInTheDocument()
    expect(captureFragmentToken("setup")).not.toBeNull()
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it("hands over to shop setup when the confirmation signs in", async () => {
    const fetch = vi.fn(async (path: string, _init?: RequestInit) =>
      path.endsWith("inspect")
        ? json(chosen)
        : json({ approved: true, ready: true, signed_in: true })
    )
    vi.stubGlobal("fetch", fetch)
    const onSignedIn = vi.fn(async () => undefined)
    setup("setup", { onSignedIn })
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("Password"),
      "correct horse battery staple"
    )
    await user.click(screen.getByRole("button", { name: "Confirm email" }))
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledOnce())
    const approve = fetch.mock.calls.find(([path]) => path.endsWith("approve"))
    // Without the cookies the session the server sets would be dropped.
    expect(approve?.[1]?.credentials).toBe("include")
    expect(JSON.parse(approve?.[1]?.body as string)).toEqual({
      token: "fixture-setup",
      password: "correct horse battery staple",
    })
    expect(
      screen.queryByRole("heading", { name: "Email confirmed" })
    ).not.toBeInTheDocument()
  })
})

describe("invitation acceptance with Google", () => {
  const validInvite = (extra: Record<string, unknown> = {}) => ({
    purpose: "invite",
    status: "valid",
    email_masked: "a***@example.test",
    role: "cashier",
    business_name: "Example",
    expires_at: "2026-10-05T00:00:00Z",
    password_ready: false,
    ...extra,
  })
  function stubInviteApi(
    lifecycle: Partial<LifecycleStatus>,
    invite: Record<string, unknown> = validInvite()
  ) {
    const fetch = vi.fn(async (path: string, _init?: RequestInit) => {
      if (path.endsWith("/api/auth/lifecycle-status"))
        return json({ ...googleOff, ...lifecycle })
      if (path.endsWith("inspect")) return json(invite)
      if (path.endsWith("/api/auth/google/start"))
        return json({
          authorization_url: "https://accounts.google.test/o/oauth2/auth?x=1",
        })
      return json({ error: { code: "not_found", message: path } }, 404)
    })
    vi.stubGlobal("fetch", fetch)
    return fetch
  }

  it("offers Accept with Google only when Google sign-in is on, starting with the invite token in the body", async () => {
    const offFetch = stubInviteApi({ google_sign_in: false })
    setup("invite", { lifecycle: "fetch" })
    await screen.findByLabelText("Full name")
    await waitFor(() =>
      expect(
        offFetch.mock.calls.some(([path]) =>
          path.endsWith("/api/auth/lifecycle-status")
        )
      ).toBe(true)
    )
    expect(
      screen.queryByRole("button", { name: "Accept with Google" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Accept invitation" })
    ).toBeInTheDocument()

    resetRenderedCase()
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = stubInviteApi({ google_sign_in: true })
    setup("invite", { lifecycle: "fetch" })
    const user = userEvent.setup()
    await screen.findByLabelText("Full name")
    await user.click(
      await screen.findByRole("button", { name: "Accept with Google" })
    )
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://accounts.google.test/o/oauth2/auth?x=1"
      )
    )
    const start = fetch.mock.calls.filter(([path]) =>
      path.endsWith("/api/auth/google/start")
    )
    expect(start).toHaveLength(1)
    expect(start[0][1]).toMatchObject({ method: "POST" })
    expect(JSON.parse(start[0][1]?.body as string)).toEqual({
      purpose: "invite",
      invite_token: "fixture-invite",
    })
    expect(
      fetch.mock.calls.some(([path]) =>
        path.endsWith("/api/auth/invitations/accept")
      )
    ).toBe(false)

    // A Google-only account accepts with Google, without a password field.
    resetRenderedCase()
    stubInviteApi(
      { google_sign_in: true },
      validInvite({ sign_in_methods: { password: false, google: true } })
    )
    setup("invite", { lifecycle: "fetch" })
    expect(
      await screen.findByText(/This account signs in with Google/)
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Accept with Google" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
  })

  it("shows a failed Google start in plain words and explains a Google result code when the page comes back without its link", async () => {
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = stubInviteApi({ google_sign_in: true })
    fetch.mockImplementation(async (path: string) =>
      path.endsWith("/api/auth/lifecycle-status")
        ? json({ ...googleOff, google_sign_in: true })
        : path.endsWith("inspect")
          ? json(validInvite())
          : new Response("proxy error", { status: 503 })
    )
    setup("invite", { lifecycle: "fetch" })
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Accept with Google" })
    )
    expect(
      await screen.findByText("Google sign-in unavailable")
    ).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Full name")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Accept with Google" })
    ).toBeEnabled()

    resetRenderedCase()
    const returnFetch = vi.fn(async (_path: string) => json({}))
    vi.stubGlobal("fetch", returnFetch)
    setup("invite", { fragment: false, googleResult: "email_mismatch" })
    expect(
      await screen.findByText("Different Google email")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Use the Google account with the email that received the invitation\. To try again, open the invitation link from your email\./
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Link unavailable")).not.toBeInTheDocument()
    expect(
      returnFetch.mock.calls.some(([path]) => String(path).endsWith("inspect"))
    ).toBe(false)
  })
})
