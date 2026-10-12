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
  StaffPermission,
} from "@/lib/business-access"
import { PERMISSIONS, isAdjustable, roleDefault } from "@/lib/permissions"
import type { Role } from "@/lib/types"

function permissionsFor(
  role: Role,
  overrides: Readonly<Record<string, boolean>> = {}
): StaffPermission[] {
  return PERMISSIONS.map(({ key }) => {
    const adjustable = isAdjustable(role, key)
    const fallback = roleDefault(role, key)
    return {
      key,
      allowed: adjustable ? (overrides[key] ?? fallback) : fallback,
      default: fallback,
      adjustable,
    }
  })
}

const team: BusinessTeam = {
  members: [
    {
      identity_id: "member-1",
      email: "member@example.test",
      display_name: "Member",
      role: "cashier",
      status: "active",
      membership_version: 7,
      permissions: permissionsFor("cashier", { price_override: true }),
      permissions_version: 4,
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

type User = ReturnType<typeof userEvent.setup>
/** Opens a row's actions menu and chooses one item. */
async function chooseRowAction(user: User, email: string, item: string) {
  await user.click(
    await screen.findByRole("button", { name: `Actions for ${email}` })
  )
  await user.click(await screen.findByRole("menuitem", { name: item }))
}

describe("managed business team", () => {
  it("does not request the team without the managed permission", () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup(false)
    expect(
      screen.getByText("Only an owner can view and manage this team.")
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
    await chooseRowAction(user, "member@example.test", "Suspend…")
    expect(
      screen.getByRole("form", { name: "Suspend member@example.test" })
    ).toBeVisible()
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Suspend" }))
    await screen.findByText(/Someone else changed the team/)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      expected_membership_version: 7,
      status: "suspended",
      role: "cashier",
    })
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
    expect(
      screen.getByRole("form", { name: "Suspend member@example.test" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Close review" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard changes",
      })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: "Suspend member@example.test" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Actions for member@example.test",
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
    await user.click(screen.getByRole("button", { name: "Invite teammate" }))
    await user.type(screen.getByLabelText("Email address"), "new@example.test")
    await user.click(screen.getByRole("radio", { name: "Cashier" }))
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Send invitation" }))
    await screen.findByText(
      "Trying again sends the same change once. Enter your password to confirm."
    )
    expect(screen.getByLabelText("Email address")).toBeDisabled()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText("Invitation saved. The email is sent separately.")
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
    await chooseRowAction(user, "member@example.test", "Suspend…")
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.dblClick(screen.getByRole("button", { name: "Suspend" }))
    await waitFor(() => expect(writes).toBe(1))
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
    release?.(
      json({ ...team.members[0], status: "suspended", membership_version: 8 })
    )
    await screen.findByText(
      "Access updated. That person is logged out everywhere."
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
  async function editMember(user: User) {
    await chooseRowAction(user, "member@example.test", "Change role…")
    await user.click(screen.getByRole("radio", { name: "Accountant" }))
    await user.type(
      screen.getByLabelText("Your current password"),
      "initial-step-up"
    )
  }
  async function confirm(
    user: ReturnType<typeof userEvent.setup>,
    state: ReturnType<typeof ledger>
  ) {
    await user.click(screen.getByRole("button", { name: "Change role" }))
    await waitFor(() => expect(state.writes).toHaveLength(1))
  }
  function expectOriginalMember(state: ReturnType<typeof ledger>) {
    expect(state.writes[0]).toMatchObject({
      method: "PATCH",
      path: "/api/business/members/member-1",
      business: "business-a",
      body: {
        role: "accountant",
        status: "active",
        expected_membership_version: 7,
        current_password: "initial-step-up",
      },
    })
    expect(state.writes[0].body.idempotency_key).toMatch(/^team-/)
  }
  function expectUnknown() {
    expect(
      screen.getByText(
        "Trying again sends the same change once. Enter your password to confirm."
      )
    ).toBeVisible()
    expect(screen.getByRole("radio", { name: "Accountant" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    expect(screen.getByLabelText("Your current password")).toBeEnabled()
    expect(screen.getByRole("button", { name: "Close review" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Reload team", hidden: true })
    ).toBeDisabled()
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
      await screen.findByText("We couldn’t confirm the team change")
    ).toBeVisible()
  }

  it("isolates member and invitation email identity while preserving the review name", async () => {
    ledger()
    const user = userEvent.setup()
    setup()
    const members = await screen.findByRole("list", {
      name: "Staff",
    })
    expect(
      within(members).getByText("member@example.test").closest("bdi")
    ).toHaveAttribute("dir", "ltr")
    expect(within(members).getByText("Member")).toHaveAttribute("dir", "auto")
    const invitations = screen.getByRole("list", {
      name: "Waiting to join",
    })
    expect(
      within(invitations).getByText(invitation.email).closest("bdi")
    ).toHaveAttribute("dir", "ltr")
    const expires = formatQatar(invitation.expires_at)
    expect(expires).toContain("31 Dec 2026")
    expect(expires).toContain("13:00")
    expect(
      within(invitations).getByText(`Invited · expires ${expires}`)
    ).toBeVisible()
    await chooseRowAction(user, "member@example.test", "Change role…")
    expect(screen.getByRole("heading", { name: "Change role" })).toBeVisible()
    const form = screen.getByRole("form", {
      name: "Change role for member@example.test",
    })
    expect(within(form).getByText("member@example.test")).toHaveAttribute(
      "dir",
      "ltr"
    )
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
      expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
      expect(
        screen.getByRole("radio", { name: "Accountant" })
      ).not.toHaveAttribute("aria-disabled")
      expect(screen.getByRole("button", { name: "Close review" })).toBeEnabled()
      expect(
        screen.queryByText(/Trying again sends the same change once/)
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("radio", { name: "Owner" }))
      await user.type(
        screen.getByLabelText("Your current password"),
        "corrected-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Change role" }))
      await waitFor(() => expect(state.writes).toHaveLength(2))
      expect(state.writes[1].body).toMatchObject({
        role: "admin",
        status: "active",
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
            role: "admin",
            status: "active",
            membership_version: 8,
          })
        )
      )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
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
    expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    expect(screen.getByRole("button", { name: "Change role" })).toBeEnabled()
    await user.type(
      screen.getByLabelText("Your current password"),
      "refreshed-step-up"
    )
    await user.click(screen.getByRole("button", { name: "Change role" }))
    await waitFor(() => expect(state.writes).toHaveLength(2))
    expect(state.writes[1].body).toMatchObject({
      role: "accountant",
      status: "active",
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
          status: "active",
          membership_version: 12,
        })
      )
    )
    expect(
      await screen.findByText(
        "Access updated. That person is logged out everywhere."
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
      name: "Change role for member@example.test",
    })
    expect(
      await within(proposal).findByText(/Service unavailable/)
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Review required" })
    ).toBeDisabled()
    expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
    state.failRead = false
    state.team = { members: [admin], invitations: [invitation] }
    await user.click(within(proposal).getByRole("button", { name: "Reload" }))
    expect(
      await screen.findByText(
        /This staff member is unavailable for this change/
      )
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Review required" })
    ).toBeDisabled()
    expect(state.writes).toHaveLength(1)
    expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
    state.team = {
      ...state.team,
      members: [{ ...team.members[0], membership_version: 9 }, admin],
    }
    await user.click(within(proposal).getByRole("button", { name: "Reload" }))
    expect(await screen.findByText(/Current access loaded/)).toBeVisible()
    expect(state.writes).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Change role" })).toBeEnabled()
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
                      status: "active",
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
      await screen.findByText(/Trying again sends the same change once/)
      expectUnknown()
      fireEvent.click(screen.getByRole("radio", { name: "Owner" }))
      expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
      for (const [laterStatus, laterCode] of [
        [400, "validation_failed"],
        [409, "version_conflict"],
      ] as const) {
        await user.type(
          screen.getByLabelText("Your current password"),
          `fresh-${laterStatus}`
        )
        await user.click(screen.getByRole("button", { name: "Try again" }))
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
            name: "Change role for member@example.test",
          })
        ).toBeVisible()
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      }
      await user.type(
        screen.getByLabelText("Your current password"),
        "final-fresh-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Try again" }))
      expect(state.writes[3].body).toEqual({
        ...state.writes[0].body,
        current_password: "final-fresh-step-up",
      })
      await act(async () =>
        state.gates[3].resolve(
          json({
            ...team.members[0],
            role: "accountant",
            status: "active",
            membership_version: 8,
          })
        )
      )
      expect(
        await screen.findByText(
          "Access updated. That person is logged out everywhere."
        )
      ).toBeVisible()
    }
  )

  it("claims same-render confirmation once and local stale Close cannot discard pending access", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await editMember(user)
    const confirmButton = screen.getByRole("button", { name: "Change role" })
    const close = screen.getByRole("button", { name: "Close review" })
    act(() => {
      fireEvent.click(confirmButton)
      fireEvent.click(confirmButton)
      fireEvent.click(close)
    })
    await waitFor(() => expect(state.writes).toHaveLength(1))
    expect(screen.getByRole("radio", { name: "Accountant" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getByLabelText("Your current password")).toBeDisabled()
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
    expect(close).toBeDisabled()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    await act(async () =>
      state.gates[0].resolve(
        json({
          ...team.members[0],
          role: "accountant",
          status: "active",
          membership_version: 8,
        })
      )
    )
    expect(
      await screen.findByText(
        "Access updated. That person is logged out everywhere."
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
      if (kind === "invite")
        await user.click(
          screen.getByRole("button", { name: "Invite teammate" })
        )
      else
        await chooseRowAction(
          user,
          kind === "leave" ? admin.email : invitation.email,
          kind === "leave"
            ? "Leave shop…"
            : kind === "resend"
              ? "Resend invitation…"
              : "Cancel invitation…"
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
          name:
            kind === "invite"
              ? "Send invitation"
              : kind === "leave"
                ? "Leave shop"
                : kind === "resend"
                  ? "Resend invitation"
                  : "Cancel invitation",
        })
      )
      await waitFor(() => expect(state.writes).toHaveLength(1))
      await act(async () =>
        state.gates[0].resolve(json(kind === "leave" ? { left: true } : {}))
      )
      expect(
        await screen.findByText(/Trying again sends the same change once/)
      ).toBeVisible()
      expect(
        screen.getByRole("button", { name: "Close review" })
      ).toBeDisabled()
      await user.type(
        screen.getByLabelText("Your current password"),
        "new-step-up"
      )
      await user.click(screen.getByRole("button", { name: "Try again" }))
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
            ? "You left this shop. Sign in again to continue."
            : kind === "revoke"
              ? "Access updated. That person is logged out everywhere."
              : "Invitation saved. The email is sent separately."
        )
      ).toBeVisible()
      expect(screen.queryByText(/Email delivered/)).not.toBeInTheDocument()
    }
  )
})

describe("managed team menus, roles and permissions", () => {
  type Write = { method: string; path: string; body: Record<string, unknown> }
  const owner: BusinessMember = {
    identity_id: "admin-1",
    email: "admin@example.test",
    display_name: "Admin",
    role: "admin",
    status: "active",
    membership_version: 3,
    permissions: permissionsFor("owner"),
    permissions_version: 1,
  }
  const suspended: BusinessMember = {
    identity_id: "member-2",
    email: "paused@example.test",
    display_name: "Paused",
    role: "accountant",
    status: "suspended",
    membership_version: 2,
    permissions: permissionsFor("accountant"),
    permissions_version: 1,
  }
  function server(
    respond: (write: Write, count: number) => Response | Promise<Response>
  ) {
    const state = {
      team: {
        members: [team.members[0], owner, suspended],
        invitations: [],
      } as BusinessTeam,
      writes: [] as Write[],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, options?: RequestInit) => {
        if (!options?.method || options.method === "GET")
          return json(state.team)
        const write = {
          method: options.method,
          path: new URL(input, "http://localhost").pathname,
          body: JSON.parse(
            typeof options.body === "string" ? options.body : "{}"
          ) as Record<string, unknown>,
        }
        state.writes.push(write)
        return respond(write, state.writes.length)
      })
    )
    return state
  }
  function savedResult(
    overrides: Record<string, boolean>,
    version: number,
    userId = "member-1"
  ) {
    return {
      user_id: userId,
      permissions: permissionsFor("cashier", overrides),
      permissions_version: version,
    }
  }

  it("lists the actions each row allows", async () => {
    server(() => json({}))
    const user = userEvent.setup()
    setup()
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for member@example.test",
      })
    )
    let menu = await screen.findByRole("menu")
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Permissions…", "Change role…", "Suspend…", "Remove…"])
    await user.keyboard("{Escape}")
    await user.click(
      screen.getByRole("button", { name: "Actions for paused@example.test" })
    )
    menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Reactivate…" })
    ).toBeVisible()
    expect(
      within(menu).queryByRole("menuitem", { name: "Suspend…" })
    ).not.toBeInTheDocument()
    // The server only adjusts an active member's permissions.
    expect(
      within(menu).queryByRole("menuitem", { name: "Permissions…" })
    ).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.click(
      screen.getByRole("button", { name: "Actions for admin@example.test" })
    )
    menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Leave shop…" })
    ).toBeVisible()
  })

  it("explains each role when inviting and on the Roles overview", async () => {
    server(() => json({}))
    const user = userEvent.setup()
    setup()
    await screen.findByText("Member")
    const roles = screen.getByRole("table", { name: "What each role can do" })
    expect(
      within(roles).getByRole("columnheader", { name: "Cashier" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Invite teammate" }))
    const form = screen.getByRole("form", { name: "Invite teammate" })
    expect(
      within(form).getByRole("radio", { name: "Owner" })
    ).toHaveAccessibleDescription(
      "Everything, including the team, settings and price overrides."
    )
    expect(
      within(form).getByRole("radio", { name: "Accountant" })
    ).toHaveAccessibleDescription(
      "Sales, purchases, supplier payments, corrections and reports. Can’t change settings or the team."
    )
    expect(
      within(form).getByRole("radio", { name: "Cashier" })
    ).toHaveAccessibleDescription(
      "Sells, takes payments, makes quotes and sends documents. Can’t see costs, purchases or the books."
    )
    expect(
      within(form).getByRole("button", { name: "See what this role can do" })
    ).toBeVisible()
  })

  it("warns that changing the role resets that person's permissions", async () => {
    server(() => json({}))
    const user = userEvent.setup()
    setup()
    await chooseRowAction(user, "member@example.test", "Change role…")
    expect(
      screen.getByText(
        "Changing the role also resets any permissions you changed for this person."
      )
    ).toBeVisible()
    expect(screen.getByRole("radio", { name: "Cashier" })).toBeChecked()
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Change role" }))
    expect(await screen.findByText("Choose a different role.")).toBeVisible()
  })

  it("saves only differences from the role defaults with the version and password", async () => {
    const state = server(() =>
      json(savedResult({ price_override: true, sale_return: false }, 5))
    )
    const user = userEvent.setup()
    setup()
    await chooseRowAction(user, "member@example.test", "Permissions…")
    const form = screen.getByRole("form", { name: "Permissions for Member" })
    const prices = within(form).getByRole("switch", {
      name: /Change item prices on a sale/,
    })
    expect(prices).toBeChecked()
    expect(within(form).getByText("Default for Cashier: off.")).toBeVisible()
    expect(
      within(form).getByRole("switch", { name: /Issue credit notes/ })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      within(form).getAllByText("Cashiers can’t be given this.").length
    ).toBeGreaterThan(0)
    expect(
      screen.getByRole("button", { name: "Save permissions" })
    ).toBeDisabled()
    await user.click(
      within(form).getByRole("switch", {
        name: /Take returns and refund customers/,
      })
    )
    expect(within(form).getByText("1 change not saved")).toBeVisible()
    await user.type(
      within(form).getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Save permissions" }))
    expect(
      await screen.findByText(
        "Permissions saved for Member. They apply on their next action."
      )
    ).toBeVisible()
    expect(state.writes).toEqual([
      {
        method: "PUT",
        path: "/api/business/staff/member-1/permissions",
        body: {
          overrides: { price_override: true, sale_return: false },
          expected_permissions_version: 4,
          current_password: "fixture-password",
        },
      },
    ])
  })

  it("reloads after a version conflict, keeps the draft and shows what changed", async () => {
    const state = server((_write, count) =>
      count === 1
        ? json(
            {
              error: {
                code: "version_conflict",
                message: "Changed",
                details: { current_version: 5 },
              },
            },
            409
          )
        : json(
            savedResult(
              { price_override: true, backdate: true, sale_return: false },
              6
            )
          )
    )
    const user = userEvent.setup()
    setup()
    await chooseRowAction(user, "member@example.test", "Permissions…")
    await user.click(
      screen.getByRole("switch", { name: /Take returns and refund customers/ })
    )
    state.team = {
      ...state.team,
      members: [
        {
          ...team.members[0],
          permissions: permissionsFor("cashier", {
            price_override: true,
            backdate: true,
          }),
          permissions_version: 5,
        },
        owner,
        suspended,
      ],
    }
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Save permissions" }))
    expect(
      await screen.findByText("Someone else changed these permissions")
    ).toBeVisible()
    expect(
      screen.getByText("Record sales and payments on an earlier date: now on")
    ).toBeVisible()
    expect(
      screen.getByRole("switch", { name: /Take returns and refund customers/ })
    ).not.toBeChecked()
    expect(
      screen.getByRole("switch", {
        name: /Record sales and payments on an earlier date/,
      })
    ).toBeChecked()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    await user.type(
      screen.getByLabelText("Your current password"),
      "second-step-up"
    )
    await user.click(screen.getByRole("button", { name: "Save permissions" }))
    await waitFor(() => expect(state.writes).toHaveLength(2))
    expect(state.writes[1].body).toEqual({
      overrides: { price_override: true, backdate: true, sale_return: false },
      expected_permissions_version: 5,
      current_password: "second-step-up",
    })
    expect(
      await screen.findByText(
        "Permissions saved for Member. They apply on their next action."
      )
    ).toBeVisible()
  })

  it("retries an unconfirmed save with the identical request", async () => {
    const state = server((_write, count) =>
      count === 1
        ? Promise.reject(new TypeError("connection lost"))
        : json(savedResult({ price_override: false }, 5))
    )
    const user = userEvent.setup()
    setup()
    await chooseRowAction(user, "member@example.test", "Permissions…")
    await user.click(
      screen.getByRole("switch", { name: /Change item prices on a sale/ })
    )
    await user.type(screen.getByLabelText("Your current password"), "first")
    await user.click(screen.getByRole("button", { name: "Save permissions" }))
    await screen.findByText(/Trying again sends the same change once/)
    expect(
      screen.getByRole("switch", { name: /Change item prices on a sale/ })
    ).toHaveAttribute("aria-disabled", "true")
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    await user.type(screen.getByLabelText("Your current password"), "second")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText(
      "Permissions saved for Member. They apply on their next action."
    )
    expect(state.writes[1].body).toEqual({
      ...state.writes[0].body,
      current_password: "second",
    })
    expect(state.writes[0].body.overrides).toEqual({})
  })

  it("shows owners as read-only with everything allowed", async () => {
    const state = server(() => json({}))
    const user = userEvent.setup()
    setup()
    await chooseRowAction(user, "admin@example.test", "Permissions…")
    expect(screen.getByText("Owners can do everything")).toBeVisible()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save permissions" })
    ).not.toBeInTheDocument()
    expect(state.writes).toHaveLength(0)
  })

  it("falls back to read-only role defaults when the server sends no permissions", async () => {
    const state = server(() => json({}))
    state.team = {
      ...state.team,
      members: [
        {
          ...team.members[0],
          permissions: undefined,
          permissions_version: undefined,
        },
        owner,
      ],
    }
    const user = userEvent.setup()
    setup()
    await chooseRowAction(user, "member@example.test", "Permissions…")
    expect(screen.getByText("Showing the role’s defaults")).toBeVisible()
    const prices = screen.getByRole("switch", {
      name: /Change item prices on a sale/,
    })
    expect(prices).not.toBeChecked()
    expect(prices).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.getByRole("switch", { name: /Take returns and refund customers/ })
    ).toBeChecked()
    expect(
      screen.queryByRole("button", { name: "Save permissions" })
    ).not.toBeInTheDocument()
  })
})
