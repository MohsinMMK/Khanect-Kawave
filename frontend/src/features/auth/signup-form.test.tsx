import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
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
describe("verified business registration", () => {
  it("validates and focuses the first invalid field without requesting registration", async () => {
    const fetch = vi.fn(async () =>
      json({
        signup_open: true,
        registration_enabled: true,
        email_configured: true,
      })
    )
    vi.stubGlobal("fetch", fetch)
    renderSignup()
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Request shop setup" }))
    expect(screen.getByText("Enter your full name.")).toBeInTheDocument()
    expect(screen.getByLabelText("Full name")).toHaveFocus()
    expect(fetch).toHaveBeenCalledOnce()
  })
  it("rejects an Arabic business name over 120 UTF-8 bytes before signup", async () => {
    const fetch = vi.fn(async (path: string) =>
      String(path).endsWith("/api/auth/signup")
        ? json({ accepted: true }, 202)
        : json({ signup_open: true })
    )
    vi.stubGlobal("fetch", fetch)
    renderSignup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Full name"), "Alex Owner")
    await user.type(screen.getByLabelText("Email address"), "alex@example.test")
    fireEvent.change(screen.getByLabelText("Shop name"), {
      target: { value: "م".repeat(61) },
    })
    await user.click(screen.getByRole("button", { name: "Request shop setup" }))
    expect(
      screen.getByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    expect(
      fetch.mock.calls.some(([path]) =>
        String(path).endsWith("/api/auth/signup")
      )
    ).toBe(false)

    fireEvent.change(screen.getByLabelText("Shop name"), {
      target: { value: "م".repeat(60) },
    })
    await user.click(screen.getByRole("button", { name: "Request shop setup" }))
    expect(
      await screen.findByRole("heading", { name: "Check your email" })
    ).toBeInTheDocument()
    expect(
      fetch.mock.calls.some(([path]) =>
        String(path).endsWith("/api/auth/signup")
      )
    ).toBe(true)
  })
  it("submits only the S1 registration fields without a password or staff cookies", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith("lifecycle-status")
        ? json({ signup_open: true })
        : json({ accepted: true }, 202)
    )
    vi.stubGlobal("fetch", fetch)
    renderSignup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Full name"), "Alex Owner")
    await user.type(screen.getByLabelText("Email address"), "alex@example.test")
    await user.type(screen.getByLabelText("Shop name"), "Example Shop")
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Request shop setup" }))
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
              name: "Alex Owner",
              email: "alex@example.test",
              business_name: "Example Shop",
            }),
          }),
        ],
      ])
    )
    expect(screen.queryByText(/Account created/)).not.toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Request another setup email" })
    )
    expect(await screen.findByRole("status")).toHaveTextContent(
      "This request does not sign you in."
    )
    expect(screen.queryByText(/delivered/i)).not.toBeInTheDocument()
    expect(
      fetch.mock.calls.filter(([path]) => String(path).endsWith("/resend"))
    ).toHaveLength(1)
  })
  it("keeps registration closed when the server reports unavailable and never offers staff role selection", async () => {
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
    const user = userEvent.setup()
    await user.click(screen.getByRole("tab", { name: "Join a team" }))
    expect(screen.getByText("Open your invitation email")).toBeInTheDocument()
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

  it("starts Google signup with only the shop name", async () => {
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = stubSignupApi({ signup_open: true, google_signup_open: true })
    renderSignup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Shop name"), " Doha Phones ")
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://accounts.google.test/o/oauth2/auth"
      )
    )
    const start = fetch.mock.calls.filter(([path]) =>
      path.endsWith("/api/auth/google/start")
    )
    expect(start).toHaveLength(1)
    expect(JSON.parse(start[0][1]?.body as string)).toEqual({
      purpose: "sign_up",
      business_name: "Doha Phones",
    })
    expect(
      fetch.mock.calls.some(([path]) => path.endsWith("/api/auth/signup"))
    ).toBe(false)
  })

  it("asks for the shop name before leaving for Google", async () => {
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = stubSignupApi({ signup_open: true, google_signup_open: true })
    renderSignup()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Continue with Google" })
    )
    expect(screen.getByText("Enter your shop name.")).toBeInTheDocument()
    expect(screen.getByLabelText("Shop name")).toHaveFocus()
    expect(assign).not.toHaveBeenCalled()
    expect(
      fetch.mock.calls.some(([path]) => path.endsWith("/api/auth/google/start"))
    ).toBe(false)
  })

  it("offers Google signup even when email signup is closed", async () => {
    stubSignupApi({ signup_open: false, google_signup_open: true })
    renderSignup()
    expect(
      await screen.findByRole("button", { name: "Continue with Google" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Shop name")).toBeInTheDocument()
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Request shop setup" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Registration unavailable")).toBeNull()
  })

  it("has no Google button when Google signup is closed", async () => {
    stubSignupApi({ signup_open: true, google_signup_open: false })
    renderSignup()
    expect(
      await screen.findByRole("button", { name: "Request shop setup" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Continue with Google" })
    ).not.toBeInTheDocument()
  })

  it("shows the Google result the signup page came back with", async () => {
    stubSignupApi({ signup_open: true, google_signup_open: true })
    renderSignup("signup_closed")
    expect(await screen.findByText("Sign-up is closed")).toBeInTheDocument()
    expect(
      screen.getByText("New shops can’t sign up right now.")
    ).toBeInTheDocument()
  })
})
