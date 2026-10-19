import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { googleNavigation, type GoogleResultCode } from "@/lib/google-sign-in"
import { SignupForm } from "./signup-form"
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
function renderSignup(googleResult?: GoogleResultCode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <SignupForm googleResult={googleResult} />,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
const PASSWORD = "correct horse battery staple"
describe("email registration", () => {
  it("focuses the first invalid field, asks for 15 characters and the same password twice, and sends nothing", async () => {
    const fetch = vi.fn(async (path: string) =>
      String(path).endsWith("/api/auth/signup")
        ? json({ accepted: true }, 202)
        : json({ signup_open: true })
    )
    vi.stubGlobal("fetch", fetch)
    renderSignup()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Create account" })
    )
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument()
    expect(screen.getByLabelText("Email address")).toHaveFocus()
    await user.type(screen.getByLabelText("Email address"), "alex@example.test")
    await user.type(screen.getByLabelText("Password"), "too short")
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(
      screen.getByText("Use 15–256 characters without control characters.")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Password")).toHaveFocus()

    await user.clear(screen.getByLabelText("Password"))
    await user.type(screen.getByLabelText("Password"), PASSWORD)
    await user.type(screen.getByLabelText("Confirm password"), `${PASSWORD}!`)
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(screen.getByText("Passwords don’t match.")).toBeInTheDocument()
    expect(screen.getByLabelText("Confirm password")).toHaveFocus()
    expect(
      fetch.mock.calls.some(([path]) =>
        String(path).endsWith("/api/auth/signup")
      )
    ).toBe(false)
  })
  it("sends the email and password once, then waits for the email link", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith("lifecycle-status")
        ? json({ signup_open: true })
        : json({ accepted: true }, 202)
    )
    vi.stubGlobal("fetch", fetch)
    renderSignup()
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("Email address"),
      "alex@example.test"
    )
    await user.type(screen.getByLabelText("Password"), PASSWORD)
    await user.type(screen.getByLabelText("Confirm password"), PASSWORD)
    expect(screen.queryByLabelText("Shop name")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(
      await screen.findByRole("heading", { name: "Check your email" })
    ).toBeInTheDocument()
    expect(fetch.mock.calls).toEqual(
      expect.arrayContaining([
        [
          "/api/auth/signup",
          expect.objectContaining({
            credentials: "omit",
            body: JSON.stringify({
              email: "alex@example.test",
              password: PASSWORD,
            }),
          }),
        ],
      ])
    )
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Send the link again" })
    )
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The previous link no longer works."
    )
    expect(
      fetch.mock.calls.filter(([path]) => String(path).endsWith("/resend"))
    ).toHaveLength(1)
  })
  it("keeps registration closed when the server reports unavailable and points staff to their invitation", async () => {
    const fetch = vi.fn(async () =>
      json({
        signup_open: false,
        registration_enabled: true,
        email_configured: false,
      })
    )
    vi.stubGlobal("fetch", fetch)
    renderSignup()
    expect(
      await screen.findByText("Registration unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Joining a team? Open the invitation email from the shop owner."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Invitation code")).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledOnce()
  })
})

describe("Google business registration", () => {
  function stubSignupApi(status: {
    signup_open: boolean
    google_signup_open: boolean
  }) {
    const fetch = vi.fn(async (path: string, _init?: RequestInit) => {
      if (path.endsWith("lifecycle-status"))
        return json({
          registration_enabled: status.signup_open || status.google_signup_open,
          email_configured: status.signup_open,
          google_sign_in: true,
          ...status,
        })
      if (path.endsWith("/api/auth/google/start"))
        return json({
          authorization_url: "https://accounts.google.test/o/oauth2/auth",
        })
      return json({ error: { code: "not_found", message: path } }, 404)
    })
    vi.stubGlobal("fetch", fetch)
    return fetch
  }

  it("starts Google signup without asking first, offers it only when open and shows the result it came back with", async () => {
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = stubSignupApi({ signup_open: true, google_signup_open: true })
    renderSignup()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Continue with Google" })
    )
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://accounts.google.test/o/oauth2/auth"
      )
    )
    // Only the Google button says it is working; the email button stays put.
    expect(
      screen.getByRole("button", { name: "Opening Google…" })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Create account" })
    ).toBeDisabled()
    expect(screen.queryByText("Creating account…")).toBeNull()
    const start = fetch.mock.calls.filter(([path]) =>
      path.endsWith("/api/auth/google/start")
    )
    expect(start).toHaveLength(1)
    expect(JSON.parse(start[0][1]?.body as string)).toEqual({
      purpose: "sign_up",
    })
    expect(
      fetch.mock.calls.some(([path]) => path.endsWith("/api/auth/signup"))
    ).toBe(false)

    // Google signup is offered only when it is open, even with email closed.
    cleanup()
    stubSignupApi({ signup_open: false, google_signup_open: true })
    renderSignup()
    expect(
      await screen.findByRole("button", { name: "Continue with Google" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Create account" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Registration unavailable")).toBeNull()
    cleanup()

    // No Google button when Google signup is closed.
    stubSignupApi({ signup_open: true, google_signup_open: false })
    renderSignup()
    expect(
      await screen.findByRole("button", { name: "Create account" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Continue with Google" })
    ).not.toBeInTheDocument()

    // The page shows the Google result it came back with.
    cleanup()
    stubSignupApi({ signup_open: true, google_signup_open: true })
    renderSignup("signup_closed")
    expect(await screen.findByText("Sign-up is closed")).toBeInTheDocument()
    expect(
      screen.getByText("New shops can’t sign up right now.")
    ).toBeInTheDocument()
  })
})
