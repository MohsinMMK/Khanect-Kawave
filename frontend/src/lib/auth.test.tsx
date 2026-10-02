import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { AuthProvider, useAuth } from "./auth"
import { SessionWorkspaceBoundary } from "./session-workspace"
import { sessionRuntime } from "./session-runtime"
import { useState } from "react"
const a = {
  id: "staff",
  username: "staff",
  role: "owner",
  current_business: { business_id: "a", display_name: "A" },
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
  return (
    <>
      <span>
        {auth.user?.current_business?.business_id ??
          (auth.isLoading ? "checking" : "signed out")}
      </span>
      <button onClick={() => void auth.refreshSession().catch(() => undefined)}>
        Refresh
      </button>
      <button
        onClick={() => void auth.switchBusiness("b").catch(() => undefined)}
      >
        Switch
      </button>
      <SessionWorkspaceBoundary>
        {() => (auth.user ? <Editor /> : null)}
      </SessionWorkspaceBoundary>
    </>
  )
}
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Controls />
      </AuthProvider>
    </QueryClientProvider>
  )
}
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
      resolve(
        json({
          ...a,
          current_business: { business_id: "b", display_name: "B" },
        })
      )
    })
    expect(await screen.findByLabelText("Draft")).toHaveValue("")
    expect(screen.getByText("b")).toBeInTheDocument()
    expect(fetch.mock.calls).toEqual(
      expect.arrayContaining([
        [
          "/api/auth/switch",
          expect.objectContaining({
            headers: expect.objectContaining({
              "X-Kawave-Expected-Business": "a",
            }),
            body: '{"business_id":"b"}',
          }),
        ],
      ])
    )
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
