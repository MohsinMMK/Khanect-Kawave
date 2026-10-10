import { StrictMode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { formatQatar } from "@/lib/qatar"
import { BusinessTeamSection } from "./settings-business-team"
import type {
  BusinessInvitation,
  BusinessMember,
  BusinessTeam,
} from "@/lib/business-access"

const team: BusinessTeam = {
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
    const discard = await screen.findByRole("alertdialog", {
      name: "Discard team changes?",
    })
    await user.click(
      within(discard).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
    await user.click(screen.getByRole("button", { name: "Close review" }))
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Discard changes",
      })
    )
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
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
    release?.(
      json({ ...team.members[0], status: "suspended", membership_version: 8 })
    )
    await screen.findByText(
      "Access change saved. Affected sessions are revoked."
    )
  })
})

describe("managed team command recovery", () => {
  type TeamBody = {
    current_password: string
    idempotency_key: string
    role?: string
    status?: string
    email?: string
    expected_membership_version?: number
    expected_version?: number
  }
  type TeamWrite = {
    method: string
    path: string
    business: string | null
    body: TeamBody
  }
  const admin: BusinessMember = {
    identity_id: "admin-1",
    email: "admin@example.test",
    display_name: "Admin",
    role: "admin",
    status: "active",
    membership_version: 3,
  }
  const invitation: BusinessInvitation = {
    invitation_id: "invite-1",
    email: "invited@example.test",
    role: "cashier",
    status: "pending",
    version: 5,
    expires_at: "2026-12-31T10:00:00Z",
  }
  function deferredResponse() {
    let resolve!: (response: Response) => void
    let reject!: (reason: unknown) => void
    const promise = new Promise<Response>((yes, no) => {
      resolve = yes
      reject = no
    })
    return { promise, resolve, reject }
  }
  function ledger() {
    const state = {
      team: {
        members: [...team.members, admin],
        invitations: [invitation],
      } as BusinessTeam,
      failRead: false,
      reads: [] as { path: string; business: string | null }[],
      writes: [] as TeamWrite[],
      gates: [] as ReturnType<typeof deferredResponse>[],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, options?: RequestInit) => {
        const path = new URL(input, "http://localhost").pathname
        const business = new Headers(options?.headers).get(
          "X-Kawave-Expected-Business"
        )
        if (options?.method === "GET") {
          state.reads.push({ path, business })
          return state.failRead
            ? json({ error: { code: "internal", message: "Read failed" } }, 500)
            : json(state.team)
        }
        if (typeof options?.body !== "string")
          throw new Error("Team requests must send a JSON string body.")
        state.writes.push({
          method: options?.method ?? "POST",
          path,
          business,
          body: JSON.parse(options.body) as TeamBody,
        })
        const gate = deferredResponse()
        state.gates.push(gate)
        return gate.promise
      })
    )
    return state
  }
  async function editMember(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      await screen.findByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    await user.selectOptions(screen.getByLabelText("Role"), "accountant")
    await user.selectOptions(
      screen.getByLabelText("Access status"),
      "suspended"
    )
    await user.type(
      screen.getByLabelText("Your current password"),
      "initial-step-up"
    )
  }
  async function confirm(
    user: ReturnType<typeof userEvent.setup>,
    state: ReturnType<typeof ledger>
  ) {
    await user.click(screen.getByRole("button", { name: "Confirm change" }))
    await waitFor(() => expect(state.writes).toHaveLength(1))
  }
  function expectOriginalMember(state: ReturnType<typeof ledger>) {
    expect(state.writes[0]).toMatchObject({
      method: "PATCH",
      path: "/api/business/members/member-1",
      business: "business-a",
      body: {
        role: "accountant",
        status: "suspended",
        expected_membership_version: 7,
        current_password: "initial-step-up",
      },
    })
    expect(state.writes[0].body.idempotency_key).toMatch(/^team-/)
  }
  function expectUnknown() {
    expect(
      screen.getByText(
        "Retry uses the same request. Re-enter your password to confirm."
      )
    ).toBeVisible()
    expect(screen.getByLabelText("Role")).toBeDisabled()
    expect(screen.getByLabelText("Access status")).toBeDisabled()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    expect(screen.getByLabelText("Your current password")).toBeEnabled()
    expect(screen.getByRole("button", { name: "Close review" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Reload team" })).toBeDisabled()
  }
  async function rejectFirst(
    state: ReturnType<typeof ledger>,
    status: number,
    code: string
  ) {
    await act(async () =>
      state.gates[0].resolve(
        json({ error: { code, message: "Review the proposal" } }, status)
      )
    )
    expect(
      await screen.findByText("Team change was not confirmed")
    ).toBeVisible()
  }

  it("isolates member and invitation email identity while preserving the review name", async () => {
    ledger()
    const user = userEvent.setup()
    setup()
    const members = await screen.findByRole("list", {
      name: "Business members",
    })
    expect(
      within(members).getByText("member@example.test").closest("bdi")
    ).toHaveAttribute("dir", "ltr")
    expect(within(members).getByText("Member").closest("p")).toHaveAttribute(
      "dir",
      "auto"
    )
    const invitations = screen.getByRole("list", {
      name: "Business invitations",
    })
    expect(
      within(invitations).getByText(invitation.email).closest("bdi")
    ).toHaveAttribute("dir", "ltr")
    const expires = formatQatar(invitation.expires_at)
    expect(expires).toContain("31 Dec 2026")
    expect(expires).toContain("13:00")
    expect(within(invitations).getByText(`Expires ${expires}`)).toBeVisible()
    await user.click(
      screen.getByRole("button", {
        name: "Change access for member@example.test",
      })
    )
    const heading = screen.getByRole("heading", {
      name: "Change access for member@example.test",
    })
    expect(within(heading).getByText("member@example.test")).toHaveAttribute(
      "dir",
      "ltr"
    )
    expect(
      screen.getByRole("form", {
        name: "Change access for member@example.test",
      })
    ).toBeVisible()
  })

  it.each([
    { status: 400, code: "validation_failed" },
    { status: 409, code: "conflict" },
    { status: 409, code: "last_active_admin" },
  ])(
    "first $status $code retains an editable proposal and creates a new corrected command",
    async ({ status, code }) => {
      const state = ledger()
      const user = userEvent.setup()
      setup()
      await editMember(user)
      await confirm(user, state)
      expectOriginalMember(state)
      await rejectFirst(state, status, code)
      expect(screen.getByLabelText("Role")).toHaveValue("accountant")
      expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
      expect(screen.getByLabelText("Role")).toBeEnabled()
      expect(screen.getByLabelText("Access status")).toBeEnabled()
      expect(screen.getByRole("button", { name: "Close review" })).toBeEnabled()
      expect(
        screen.queryByText(/Retry uses the same request/)
      ).not.toBeInTheDocument()
      await user.selectOptions(
        screen.getByLabelText("Access status"),
        "revoked"
      )
      await user.type(
        screen.getByLabelText("Your current password"),
        "corrected-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Confirm change" }))
      await waitFor(() => expect(state.writes).toHaveLength(2))
      expect(state.writes[1].body).toMatchObject({
        role: "accountant",
        status: "revoked",
        expected_membership_version: 7,
        current_password: "corrected-step-up",
      })
      expect(state.writes[1].body.idempotency_key).not.toBe(
        state.writes[0].body.idempotency_key
      )
      await act(async () =>
        state.gates[1].resolve(
          json({
            ...team.members[0],
            role: "accountant",
            status: "revoked",
            membership_version: 8,
          })
        )
      )
      expect(
        await screen.findByText(
          "Access change saved. Affected sessions are revoked."
        )
      ).toBeVisible()
    }
  )

  it("explicitly reloads current target/version and retains proposed access without automatic POST", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await editMember(user)
    await confirm(user, state)
    await rejectFirst(state, 409, "version_conflict")
    state.team = {
      ...state.team,
      members: [
        {
          ...team.members[0],
          role: "admin",
          status: "active",
          membership_version: 11,
        },
        admin,
      ],
    }
    const readCount = state.reads.length
    await user.click(screen.getByRole("button", { name: "Reload and review" }))
    expect(await screen.findByText(/Current access loaded/)).toBeVisible()
    expect(state.reads.slice(readCount)).toEqual([
      { path: "/api/business/team", business: "business-a" },
    ])
    expect(state.writes).toHaveLength(1)
    expect(screen.getByLabelText("Role")).toHaveValue("accountant")
    expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    expect(screen.getByRole("button", { name: "Confirm change" })).toBeEnabled()
    await user.type(
      screen.getByLabelText("Your current password"),
      "refreshed-step-up"
    )
    await user.click(screen.getByRole("button", { name: "Confirm change" }))
    await waitFor(() => expect(state.writes).toHaveLength(2))
    expect(state.writes[1].body).toMatchObject({
      role: "accountant",
      status: "suspended",
      expected_membership_version: 11,
      current_password: "refreshed-step-up",
    })
    expect(state.writes[1].body.idempotency_key).not.toBe(
      state.writes[0].body.idempotency_key
    )
    await act(async () =>
      state.gates[1].resolve(
        json({
          ...team.members[0],
          role: "accountant",
          status: "suspended",
          membership_version: 12,
        })
      )
    )
    expect(
      await screen.findByText(
        "Access change saved. Affected sessions are revoked."
      )
    ).toBeVisible()
  })

  it("keeps failed refresh recoverable and blocks a missing target without substituting another member", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await editMember(user)
    await confirm(user, state)
    await rejectFirst(state, 409, "version_conflict")
    state.failRead = true
    await user.click(screen.getByRole("button", { name: "Reload and review" }))
    const proposal = screen.getByRole("form", {
      name: "Change access for member@example.test",
    })
    expect(
      await within(proposal).findByText(/Service unavailable/)
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Review required" })
    ).toBeDisabled()
    expect(screen.getByLabelText("Role")).toHaveValue("accountant")
    expect(screen.getByLabelText("Access status")).toHaveValue("suspended")
    state.failRead = false
    state.team = { members: [admin], invitations: [invitation] }
    await user.click(
      within(proposal).getByRole("button", { name: "Retry reload" })
    )
    expect(
      await screen.findByText(
        /This member is unavailable for the proposed change/
      )
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Review required" })
    ).toBeDisabled()
    expect(state.writes).toHaveLength(1)
    expect(screen.getByLabelText("Role")).toHaveValue("accountant")
    state.team = {
      ...state.team,
      members: [{ ...team.members[0], membership_version: 9 }, admin],
    }
    await user.click(
      within(proposal).getByRole("button", { name: "Retry reload" })
    )
    expect(await screen.findByText(/Current access loaded/)).toBeVisible()
    expect(state.writes).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Confirm change" })).toBeEnabled()
  })

  it.each([
    { name: "transport", status: 0, code: "" },
    { name: "server error", status: 500, code: "internal" },
    { name: "unrecognized 400", status: 400, code: "unexpected" },
    { name: "idempotency mismatch", status: 409, code: "idempotency_mismatch" },
    { name: "malformed error", status: 409, code: "" },
    { name: "malformed success", status: 200, code: "" },
    { name: "wrong member success", status: 200, code: "foreign" },
  ])(
    "$name freezes the original member command through later 400/409 and retries with fresh step-up only",
    async ({ status, code }) => {
      const state = ledger()
      const user = userEvent.setup()
      setup()
      await editMember(user)
      await confirm(user, state)
      expectOriginalMember(state)
      await act(async () => {
        if (!status) state.gates[0].reject(new TypeError("response lost"))
        else
          state.gates[0].resolve(
            json(
              status === 200
                ? code === "foreign"
                  ? {
                      ...team.members[0],
                      identity_id: "another-member",
                      role: "accountant",
                      status: "suspended",
                      membership_version: 8,
                    }
                  : {}
                : code
                  ? { error: { code, message: "Unconfirmed" } }
                  : {},
              status
            )
          )
      })
      await screen.findByText(/Retry uses the same request/)
      expectUnknown()
      fireEvent.change(screen.getByLabelText("Role"), {
        target: { value: "admin" },
      })
      expect(screen.getByLabelText("Role")).toHaveValue("accountant")
      for (const [laterStatus, laterCode] of [
        [400, "validation_failed"],
        [409, "version_conflict"],
      ] as const) {
        await user.type(
          screen.getByLabelText("Your current password"),
          `fresh-${laterStatus}`
        )
        await user.click(screen.getByRole("button", { name: "Retry change" }))
        const writeIndex = state.writes.length - 1
        expect(state.writes[writeIndex]).toEqual({
          ...state.writes[0],
          body: {
            ...state.writes[0].body,
            current_password: `fresh-${laterStatus}`,
          },
        })
        await act(async () =>
          state.gates[writeIndex].resolve(
            json(
              {
                error: {
                  code: laterCode,
                  message: "Does not resolve earlier uncertainty",
                },
              },
              laterStatus
            )
          )
        )
        expectUnknown()
        expect(
          screen.queryByRole("button", { name: "Review required" })
        ).not.toBeInTheDocument()
        await user.click(screen.getByRole("button", { name: "Close review" }))
        expect(
          screen.getByRole("form", {
            name: "Change access for member@example.test",
          })
        ).toBeVisible()
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      }
      await user.type(
        screen.getByLabelText("Your current password"),
        "final-fresh-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Retry change" }))
      expect(state.writes[3].body).toEqual({
        ...state.writes[0].body,
        current_password: "final-fresh-step-up",
      })
      await act(async () =>
        state.gates[3].resolve(
          json({
            ...team.members[0],
            role: "accountant",
            status: "suspended",
            membership_version: 8,
          })
        )
      )
      expect(
        await screen.findByText(
          "Access change saved. Affected sessions are revoked."
        )
      ).toBeVisible()
    }
  )

  it("claims same-render confirmation once and local stale Close cannot discard pending access", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await editMember(user)
    const confirmButton = screen.getByRole("button", { name: "Confirm change" })
    const close = screen.getByRole("button", { name: "Close review" })
    act(() => {
      fireEvent.click(confirmButton)
      fireEvent.click(confirmButton)
      fireEvent.click(close)
    })
    await waitFor(() => expect(state.writes).toHaveLength(1))
    expect(screen.getByLabelText("Role")).toBeDisabled()
    expect(screen.getByLabelText("Your current password")).toBeDisabled()
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
    expect(close).toBeDisabled()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    await act(async () =>
      state.gates[0].resolve(
        json({
          ...team.members[0],
          role: "accountant",
          status: "suspended",
          membership_version: 8,
        })
      )
    )
    expect(
      await screen.findByText(
        "Access change saved. Affected sessions are revoked."
      )
    ).toBeVisible()
  })

  it.each(["invite", "resend", "revoke", "leave"] as const)(
    "%s rejects malformed outcome and completes only the canonical invitation/member identity",
    async (kind) => {
      const state = ledger()
      const user = userEvent.setup()
      setup()
      await screen.findByText("Member")
      await user.click(
        screen.getByRole("button", {
          name:
            kind === "invite"
              ? "Invite member"
              : kind === "leave"
                ? "Leave business"
                : `${kind === "resend" ? "Resend" : "Revoke"} invitation to ${invitation.email}`,
        })
      )
      if (kind === "invite")
        await user.type(
          screen.getByLabelText("Email address"),
          "new@example.test"
        )
      await user.type(
        screen.getByLabelText("Your current password"),
        "initial-step-up"
      )
      await user.click(
        screen.getByRole("button", {
          name: kind === "invite" ? "Send invitation" : "Confirm change",
        })
      )
      await waitFor(() => expect(state.writes).toHaveLength(1))
      await act(async () =>
        state.gates[0].resolve(json(kind === "leave" ? { left: true } : {}))
      )
      expect(
        await screen.findByText(/Retry uses the same request/)
      ).toBeVisible()
      expect(
        screen.getByRole("button", { name: "Close review" })
      ).toBeDisabled()
      await user.type(
        screen.getByLabelText("Your current password"),
        "new-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Retry change" }))
      expect(state.writes[1]).toEqual({
        ...state.writes[0],
        body: { ...state.writes[0].body, current_password: "new-step-up" },
      })
      const outcome: BusinessMember | BusinessInvitation =
        kind === "leave"
          ? { ...admin, status: "revoked", membership_version: 4 }
          : {
              ...invitation,
              invitation_id:
                kind === "invite" ? "new-invite" : invitation.invitation_id,
              email: kind === "invite" ? "new@example.test" : invitation.email,
              status: kind === "revoke" ? "revoked" : "pending",
              version: kind === "invite" ? 1 : 6,
            }
      await act(async () => state.gates[1].resolve(json(outcome)))
      expect(
        await screen.findByText(
          kind === "leave"
            ? "You left this business. Sign in again to continue."
            : kind === "revoke"
              ? "Access change saved. Affected sessions are revoked."
              : "Invitation request saved. Email delivery is separate."
        )
      ).toBeVisible()
      expect(screen.queryByText(/Email delivered/)).not.toBeInTheDocument()
    }
  )
})
