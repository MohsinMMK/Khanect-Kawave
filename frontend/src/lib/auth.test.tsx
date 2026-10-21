import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { AuthProvider, useAuth } from "./auth"
import { ApiRequestError } from "./http"
import { SessionWorkspaceBoundary } from "./session-workspace"
import { sessionRuntime } from "./session-runtime"
import { useState } from "react"
import type { AuthUser } from "./types"
const a: AuthUser = {
  id: "staff",
  username: "staff",
  role: "owner",
  current_business: { business_id: "a", display_name: "A" },
  business_context: {
    business_id: "a",
    identity_id: "managed-identity",
    credential_version: 1,
    membership_version: 1,
    context_key: "a".repeat(64),
  },
  capabilities: ["business.read"],
  identity: {
    kind: "managed",
    email: "staff@example.test",
    email_verified: true,
    display_name: "Staff",
  },
  onboarding: { complete: true, managed: true },
}
const b: AuthUser = {
  ...a,
  id: "staff-b",
  current_business: { business_id: "b", display_name: "B" },
  business_context: {
    ...a.business_context!,
    business_id: "b",
    context_key: "b".repeat(64),
  },
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
function Editor() {
  const [draft, setDraft] = useState("")
  return (
    <input
      aria-label="Draft"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
    />
  )
}
function Controls() {
  const auth = useAuth()
  const [switchResult, setSwitchResult] = useState("none")
  return (
    <>
      <span>
        {auth.user?.current_business?.business_id ??
          (auth.isLoading ? "checking" : "signed out")}
      </span>
      <button onClick={() => void auth.refreshSession().catch(() => undefined)}>
        Refresh
      </button>
      <output aria-label="Switch error">
        {auth.switchError instanceof Error ? auth.switchError.message : "none"}
      </output>
      <output aria-label="Switch result">{switchResult}</output>
      <button
        onClick={() => {
          void auth.switchBusiness("b").then(
            (user) =>
              setSwitchResult(user.current_business?.business_id ?? "missing"),
            () => setSwitchResult("failed")
          )
        }}
      >
        Switch
      </button>
      <SessionWorkspaceBoundary>
        {() => (auth.user ? <Editor /> : null)}
      </SessionWorkspaceBoundary>
    </>
  )
}
function setup(controls = <Controls />) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>{controls}</AuthProvider>
    </QueryClientProvider>
  )
}
function SignInForm() {
  const { login } = useAuth()
  const [result, setResult] = useState("none")
  return (
    <>
      <Editor />
      <button
        onClick={() => {
          void login("staff", "password").then(
            () => setResult("signed in"),
            (error: unknown) =>
              setResult(
                error instanceof ApiRequestError ? error.code : "failed"
              )
          )
        }}
      >
        Sign in
      </button>
      <output aria-label="Sign-in result">{result}</output>
    </>
  )
}
const signInForm = (
  <SessionWorkspaceBoundary>{() => <SignInForm />}</SessionWorkspaceBoundary>
)
const signedOut = () =>
  json({ error: { code: "unauthenticated", message: "Sign in" } }, 401)
afterEach(() => {
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
})
describe("auth authority transitions", () => {
  it("uses the observed business and closes draft access immediately during switch", async () => {
    let resolve!: (response: Response) => void
    const fetch = vi.fn((path: string) =>
      path === "/api/auth/switch"
        ? new Promise<Response>((accept) => {
            resolve = accept
          })
        : Promise.resolve(json(a))
    )
    vi.stubGlobal("fetch", fetch)
    setup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Draft"), "A draft")
    await user.click(screen.getByRole("button", { name: "Switch" }))
    expect(screen.queryByLabelText("Draft")).not.toBeInTheDocument()
    expect(screen.getByText("checking")).toBeInTheDocument()
    await act(async () => {
      resolve(json(b))
    })
    expect(await screen.findByLabelText("Draft")).toHaveValue("")
    expect(screen.getByLabelText("Switch result")).toHaveTextContent("b")
    expect(screen.getByLabelText("Switch error")).toHaveTextContent("none")
    expect(sessionRuntime.getSnapshot().user).toEqual(b)
    expect(fetch.mock.calls).toEqual(
      expect.arrayContaining([
        [
          "/api/auth/switch",
          expect.objectContaining({
            headers: expect.objectContaining({
              "X-Kawave-Expected-Business": "a",
              "X-Kawave-Business-Context": "a".repeat(64),
            }),
            body: '{"business_id":"b"}',
          }),
        ],
      ])
    )
  })
  it("confirms a fenced successful switch only through a fresh matching server session", async () => {
    let observed = a
    let finishSwitch!: (response: Response) => void
    const fetch = vi.fn((path: string) =>
      path === "/api/auth/switch"
        ? new Promise<Response>((resolve) => {
            finishSwitch = resolve
          })
        : Promise.resolve(json(observed))
    )
    vi.stubGlobal("fetch", fetch)
    setup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Draft"), "Old business draft")
    await user.click(screen.getByRole("button", { name: "Switch" }))
    expect(screen.queryByLabelText("Draft")).not.toBeInTheDocument()
    observed = b
    await user.click(screen.getByRole("button", { name: "Refresh" }))
    await waitFor(() => expect(sessionRuntime.getSnapshot().user).toEqual(b))
    await act(async () => finishSwitch(json(b)))
    await waitFor(() =>
      expect(screen.getByLabelText("Switch result")).toHaveTextContent("b")
    )
    expect(screen.getByLabelText("Switch error")).toHaveTextContent("none")
    expect(await screen.findByLabelText("Draft")).toHaveValue("")
    expect(sessionRuntime.getSnapshot().user).toEqual(b)
    expect(
      fetch.mock.calls.filter(([path]) => path === "/api/auth/me").length
    ).toBeGreaterThanOrEqual(3)
  })
  it("rejects a stale switch response when the fresh session selects another business", async () => {
    const c: AuthUser = {
      ...b,
      id: "staff-c",
      current_business: { business_id: "c", display_name: "C" },
      business_context: {
        ...b.business_context!,
        business_id: "c",
        context_key: "c".repeat(64),
      },
    }
    let observed = a
    let finishSwitch!: (response: Response) => void
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) =>
        path === "/api/auth/switch"
          ? new Promise<Response>((resolve) => {
              finishSwitch = resolve
            })
          : Promise.resolve(json(observed))
      )
    )
    setup()
    await screen.findByLabelText("Draft")
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Switch" }))
    observed = c
    await user.click(screen.getByRole("button", { name: "Refresh" }))
    await waitFor(() => expect(sessionRuntime.getSnapshot().user).toEqual(c))
    await act(async () => finishSwitch(json(b)))
    await waitFor(() =>
      expect(screen.getByLabelText("Switch result")).toHaveTextContent("failed")
    )
    expect(screen.getByLabelText("Switch error")).not.toHaveTextContent("none")
    expect(sessionRuntime.getSnapshot().user).toEqual(c)
  })
  it("rejects a successful HTTP response with a mismatched or missing context instead of adopting it", async () => {
    const responses: readonly (readonly [string, AuthUser])[] = [
      [
        "wrong business",
        { ...b, current_business: { business_id: "c", display_name: "C" } },
      ],
      [
        "wrong context business",
        { ...b, business_context: a.business_context },
      ],
      [
        "unchanged context",
        {
          ...b,
          business_context: {
            ...b.business_context!,
            context_key: a.business_context!.context_key,
          },
        },
      ],
      [
        "wrong identity",
        {
          ...b,
          business_context: {
            ...b.business_context!,
            identity_id: "another-identity",
          },
        },
      ],
      ["missing context", { ...b, business_context: undefined }],
    ]
    for (const [reason, response] of responses) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string) =>
          json(path === "/api/auth/switch" ? response : a)
        )
      )
      setup()
      await screen.findByLabelText("Draft")
      await userEvent
        .setup()
        .click(screen.getByRole("button", { name: "Switch" }))
      await waitFor(() =>
        expect(
          screen.getByLabelText("Switch result"),
          reason
        ).toHaveTextContent("failed")
      )
      expect(screen.getByLabelText("Switch error"), reason).toHaveTextContent(
        "We couldn’t confirm the shop you chose."
      )
      expect(sessionRuntime.getSnapshot().user, reason).toEqual(a)
      cleanup()
      sessionRuntime.adopt(null, true)
    }
  })
  it("keeps an explicit server context conflict visible even if recovery observes the requested business", async () => {
    let observed = a
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) => {
        if (path === "/api/auth/switch") {
          observed = b
          return json(
            {
              error: {
                code: "business_context_changed",
                message: "Stale business context",
              },
            },
            409
          )
        }
        return json(observed)
      })
    )
    setup()
    await screen.findByLabelText("Draft")
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Switch" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Switch result")).toHaveTextContent("failed")
    )
    expect(screen.getByLabelText("Switch error")).toHaveTextContent(
      "Stale business context"
    )
    expect(sessionRuntime.getSnapshot().user).toEqual(b)
  })
  it("does not turn a fenced HTTP 409, 503 or network failure into switch success", async () => {
    for (const status of [409, 503, null]) {
      const label = `status ${status ?? "network"}`
      let observed = a
      let resolveSwitch!: (response: Response) => void
      let rejectSwitch!: (error: Error) => void
      vi.stubGlobal(
        "fetch",
        vi.fn((path: string) =>
          path === "/api/auth/switch"
            ? new Promise<Response>((resolve, reject) => {
                resolveSwitch = resolve
                rejectSwitch = reject
              })
            : Promise.resolve(json(observed))
        )
      )
      setup()
      const user = userEvent.setup()
      await user.type(
        await screen.findByLabelText("Draft"),
        "Old business draft"
      )
      await user.click(screen.getByRole("button", { name: "Switch" }))
      expect(screen.queryByLabelText("Draft")).not.toBeInTheDocument()
      observed = b
      await user.click(screen.getByRole("button", { name: "Refresh" }))
      await waitFor(() => expect(sessionRuntime.getSnapshot().user).toEqual(b))
      await act(async () => {
        if (status === null) rejectSwitch(new TypeError("Network unavailable"))
        else
          resolveSwitch(
            json(
              {
                error: {
                  code: "business_context_changed",
                  message: "Conflict",
                },
              },
              status
            )
          )
      })
      await waitFor(() =>
        expect(screen.getByLabelText("Switch result"), label).toHaveTextContent(
          "failed"
        )
      )
      expect(
        screen.getByLabelText("Switch error"),
        label
      ).not.toHaveTextContent("none")
      expect(sessionRuntime.getSnapshot().user, label).toEqual(b)
      expect(await screen.findByLabelText("Draft"), label).toHaveValue("")
      cleanup()
      sessionRuntime.adopt(null, true)
    }
  })
  it("keeps the sign-in form when the server asks for a two-factor code", async () => {
    const fetch = vi.fn(async (path: string) =>
      path === "/api/auth/login"
        ? json(
            {
              error: {
                code: "two_factor_required",
                message: "Enter the 6-digit code.",
              },
            },
            401
          )
        : signedOut()
    )
    vi.stubGlobal("fetch", fetch)
    setup(signInForm)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText("Draft"), "staff")
    await waitFor(() =>
      expect(sessionRuntime.getSnapshot().phase).toBe("signed_out")
    )
    const epoch = sessionRuntime.getSnapshot().epoch
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(
      await screen.findByText("two_factor_required", {
        selector: "output",
      })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Draft")).toHaveValue("staff")
    expect(sessionRuntime.getSnapshot()).toMatchObject({
      epoch,
      phase: "signed_out",
      user: null,
    })
  })
  it("opens a new session generation when sign-in succeeds", async () => {
    let signedIn = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) => {
        if (path === "/api/auth/login") {
          signedIn = true
          return json(a)
        }
        return signedIn ? json(a) : signedOut()
      })
    )
    setup(signInForm)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText("Draft"), "staff")
    await waitFor(() =>
      expect(sessionRuntime.getSnapshot().phase).toBe("signed_out")
    )
    const epoch = sessionRuntime.getSnapshot().epoch
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(sessionRuntime.getSnapshot().user).toEqual(a))
    expect(sessionRuntime.getSnapshot().epoch).toBeGreaterThan(epoch)
    expect(screen.getByLabelText("Draft")).toHaveValue("")
  })
  it("removes business editors when a session expires during refresh", async () => {
    let response = json(a)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response.clone())
    )
    setup()
    await screen.findByLabelText("Draft")
    response = json(
      { error: { code: "unauthenticated", message: "Expired" } },
      401
    )
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Refresh" }))
    await waitFor(() =>
      expect(screen.getByText("signed out")).toBeInTheDocument()
    )
    expect(screen.queryByLabelText("Draft")).not.toBeInTheDocument()
  })
})
