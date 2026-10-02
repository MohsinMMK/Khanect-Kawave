import { StrictMode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { BusinessTeamSection } from "./settings-business-team"

const team = {
  members: [
    {
      identity_id: "member-1",
      email: "member@example.test",
      display_name: "Member",
      role: "cashier",
      status: "active",
      membership_version: 7,
    },
  ],
  invitations: [],
}
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}
function setup(canManage = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <BusinessTeamSection
          businessId="business-a"
          staffId="admin-a"
          currentEmail="admin@example.test"
          canManage={canManage}
        />
      </QueryClientProvider>
    </StrictMode>
  )
}
afterEach(() => vi.unstubAllGlobals())

describe("managed business team", () => {
  it("does not request the team without the managed permission", () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup(false)
    expect(
      screen.getByText("Only a business admin can view and manage this team.")
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("pins business requests and retains proposed fields on a version conflict", async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, options: RequestInit) => {
        expect(
          (options.headers as Record<string, string>)[
            "X-Kawave-Expected-Business"
          ]
        ).toBe("business-a")
        if (options.method === "GET") return Promise.resolve(json(team))
        bodies.push(JSON.parse(options.body as string))
        return Promise.resolve(
          json(
            {
              error: {
                code: "version_conflict",
                message: "Changed",
                details: { current_version: 8 },
              },
            },
            409
          )
        )
      })
    )
    const user = userEvent.setup()
    setup()
    await user.click(
      await screen.findByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    await user.selectOptions(
      screen.getByLabelText("Access status"),
      "suspended"
    )
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Confirm change" }))
    await screen.findByText(/Access changed or this operation conflicts/)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      expected_membership_version: 7,
      status: "suspended",
      role: "cashier",
    })
    expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
    expect(
      screen.getByRole("button", { name: "Review required" })
    ).toBeDisabled()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    await user.click(screen.getByRole("button", { name: "Close review" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Change access for member@example.test",
        })
      ).toHaveFocus()
    )
  })
  it("retries an ambiguous invitation using the original command and never claims delivery", async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, options: RequestInit) => {
        if (options.method === "GET") return Promise.resolve(json(team))
        bodies.push(JSON.parse(options.body as string))
        return bodies.length === 1
          ? Promise.reject(new TypeError("connection lost"))
          : Promise.resolve(
              json({
                invitation_id: "invitation-1",
                email: "new@example.test",
                role: "cashier",
                status: "pending",
                version: 1,
                expires_at: "2026-10-04T10:00:00Z",
              })
            )
      })
    )
    const user = userEvent.setup()
    setup()
    await screen.findByText("Member")
    await user.click(screen.getByRole("button", { name: "Invite member" }))
    await user.type(screen.getByLabelText("Email address"), "new@example.test")
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Send invitation" }))
    await screen.findByText(
      "Retry uses the same request. Re-enter your password to confirm."
    )
    expect(screen.getByLabelText("Email address")).toBeDisabled()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Retry change" }))
    await screen.findByText(
      "Invitation request saved. Email delivery is separate."
    )
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toEqual(bodies[0])
    expect(screen.queryByText(/Email delivered/)).not.toBeInTheDocument()
  })
  it("blocks repeated confirm events while an access change is pending", async () => {
    let release: ((response: Response) => void) | undefined
    let writes = 0
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, options: RequestInit) =>
        options.method === "GET"
          ? Promise.resolve(json(team))
          : new Promise<Response>((resolve) => {
              writes += 1
              release = resolve
            })
      )
    )
    const user = userEvent.setup()
    setup()
    await user.click(
      await screen.findByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    await user.selectOptions(
      screen.getByLabelText("Access status"),
      "suspended"
    )
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.dblClick(screen.getByRole("button", { name: "Confirm change" }))
    await waitFor(() => expect(writes).toBe(1))
    expect(screen.getByRole("button", { name: "Saving" })).toBeDisabled()
    release?.(
      json({ ...team.members[0], status: "suspended", membership_version: 8 })
    )
    await screen.findByText(
      "Access change saved. Affected sessions are revoked."
    )
  })
})
