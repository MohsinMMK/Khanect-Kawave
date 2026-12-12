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
import { formatShop } from "@/lib/shop-time"
import { BusinessTeamSection } from "./settings-business-team"
import type {
  BusinessInvitation,
  BusinessMember,
  BusinessTeam,
  StaffPermission,
} from "@/lib/business-access"
import { PERMISSIONS, isAdjustable, jobDefault } from "@/lib/permissions"
import type { Role } from "@/lib/types"

function permissionsFor(
  role: Role,
  overrides: Readonly<Record<string, boolean>> = {}
): StaffPermission[] {
  return PERMISSIONS.map(({ key }) => {
    const adjustable = isAdjustable(role, key)
    const fallback = jobDefault(role, key)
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
  it("opens the reviewed role change with the role picked from the row's role menu", async () => {
    const writes: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, options: RequestInit) => {
        if (url.includes("/api/staff/avatars"))
          return Promise.resolve(json({ avatars: [] }))
        if (options.method === "GET") return Promise.resolve(json(team))
        writes.push(JSON.parse(options.body as string))
        return Promise.resolve(json(team.members[0]))
      })
    )
    const user = userEvent.setup()
    setup()
    await user.click(
      await screen.findByRole("button", {
        name: "Change the role of Member (Cashier)",
      })
    )
    expect(
      await screen.findByRole("menuitemradio", { name: "Cashier" })
    ).toHaveAttribute("aria-checked", "true")
    await user.click(screen.getByRole("menuitemradio", { name: "Accountant" }))
    const form = await screen.findByRole("form", {
      name: "Change role for member@example.test",
    })
    expect(
      within(form).getByRole("radio", { name: "Accountant" })
    ).toBeChecked()
    expect(writes).toHaveLength(0)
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
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    const discard = await screen.findByRole("alertdialog", {
      name: "Discard team changes?",
    })
    await user.click(
      within(discard).getByRole("button", { name: "Keep editing" })
    )
    expect(
      screen.getByRole("form", { name: "Suspend member@example.test" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Cancel" }))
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
  async function expectUnknown() {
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
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    // Reload team sits in the header's More menu, under the sheet.
    fireEvent.click(screen.getByRole("button", { name: "More", hidden: true }))
    expect(
      await screen.findByRole("menuitem", { name: "Reload team", hidden: true })
    ).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(screen.getByRole("button", { name: "More", hidden: true }))
    await waitFor(() =>
      expect(
        screen.queryByRole("menuitem", { name: "Reload team", hidden: true })
      ).not.toBeInTheDocument()
    )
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

  it("filters people by tab and search and counts each job", async () => {
    ledger()
    const user = userEvent.setup()
    setup()
    const members = await screen.findByRole("list", { name: "Staff" })
    expect(
      screen.getByText(
        "2 people · 1 waiting to accept. Each person’s job sets what they can do."
      )
    ).toBeVisible()
    expect(within(members).getByText("invited@example.test")).toBeVisible()
    await user.click(screen.getByRole("tab", { name: /Active/ }))
    expect(
      within(members).queryByText("invited@example.test")
    ).not.toBeInTheDocument()
    expect(within(members).getByText("Member")).toBeVisible()
    await user.click(screen.getByRole("tab", { name: /Invited/ }))
    expect(within(members).queryByText("Member")).not.toBeInTheDocument()
    expect(within(members).getByText("invited@example.test")).toBeVisible()
    await user.click(screen.getByRole("tab", { name: /All/ }))
    await user.type(screen.getByRole("searchbox"), "admin")
    expect(within(members).getByText("Admin")).toBeVisible()
    expect(within(members).queryByText("Member")).not.toBeInTheDocument()
    await user.clear(screen.getByRole("searchbox"))
    await user.type(screen.getByRole("searchbox"), "nobody")
    expect(screen.getByText("No one matches this search.")).toBeVisible()
    expect(
      screen.queryByRole("list", { name: "Staff" })
    ).not.toBeInTheDocument()
    // Jobs: one owner and one cashier among active people; read-only here.
    const jobs = screen.getByRole("list", { name: "Jobs" })
    expect(
      within(jobs).getByText("Owner").closest("[role=listitem]")
    ).toHaveTextContent("1")
    expect(
      within(jobs).getByText("Cashier").closest("[role=listitem]")
    ).toHaveTextContent("1")
  })

  it("keeps email identity left-to-right and a first last-admin refusal leaves an editable proposal for a new command", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    const members = await screen.findByRole("list", {
      name: "Staff",
    })
    expect(
      within(members).getByText("member@example.test").closest("bdi")
    ).toHaveAttribute("dir", "ltr")
    expect(within(members).getByText("Member")).toHaveAttribute("dir", "auto")
    // Invitations share the member list, marked Invited (12 Dec designs).
    const invitations = members
    expect(within(invitations).getByText("Invited")).toBeVisible()
    expect(
      within(invitations).getByText(invitation.email).closest("bdi")
    ).toHaveAttribute("dir", "ltr")
    const expires = formatShop(invitation.expires_at)
    expect(expires).toContain("31 Dec 2026")
    expect(expires).toContain("13:00")
    expect(within(invitations).getByText(`Expires ${expires}`)).toBeVisible()
    await editMember(user)
    const form = screen.getByRole("form", {
      name: "Change role for member@example.test",
    })
    expect(within(form).getByText("member@example.test")).toHaveAttribute(
      "dir",
      "ltr"
    )
    await confirm(user, state)
    expectOriginalMember(state)
    await rejectFirst(state, 409, "last_active_admin")
    expect(screen.getByRole("radio", { name: "Accountant" })).toBeChecked()
    expect(
      screen.getByRole("radio", { name: "Accountant" })
    ).not.toHaveAttribute("aria-disabled")
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled()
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
  })

  it("reloads the current target and version on request, recovers a failed read and never substitutes another member", async () => {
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
    await user.click(within(proposal).getByRole("button", { name: "Reload" }))
    expect(await screen.findByText(/Current access loaded/)).toBeVisible()
    expect(
      state.reads
        .slice(readCount)
        .filter((read) => read.path !== "/api/settings")
    ).toEqual([{ path: "/api/business/team", business: "business-a" }])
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

  it("a success for another member freezes the original command through later 400/409 and retries with fresh step-up only", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await editMember(user)
    await confirm(user, state)
    expectOriginalMember(state)
    await act(async () =>
      state.gates[0].resolve(
        json({
          ...team.members[0],
          identity_id: "another-member",
          role: "accountant",
          status: "active",
          membership_version: 8,
        })
      )
    )
    await screen.findByText(/Trying again sends the same change once/)
    await expectUnknown()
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
      await expectUnknown()
      expect(
        screen.queryByRole("button", { name: "Review required" })
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Cancel" }))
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
  })

  it("claims same-render confirmation once and local stale Close cannot discard pending access", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await editMember(user)
    const confirmButton = screen.getByRole("button", { name: "Change role" })
    const close = screen.getByRole("button", { name: "Cancel" })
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

  it("an invitation with a malformed outcome retries the same command and completes only for the canonical invitation", async () => {
    const state = ledger()
    const user = userEvent.setup()
    setup()
    await screen.findByText("Member")
    await user.click(screen.getByRole("button", { name: "Invite teammate" }))
    await user.type(screen.getByLabelText("Email address"), "new@example.test")
    await user.type(
      screen.getByLabelText("Your current password"),
      "initial-step-up"
    )
    await user.click(screen.getByRole("button", { name: "Send invitation" }))
    await waitFor(() => expect(state.writes).toHaveLength(1))
    await act(async () => state.gates[0].resolve(json({})))
    expect(
      await screen.findByText(/Trying again sends the same change once/)
    ).toBeVisible()
    expect(screen.getByLabelText("Email address")).toBeDisabled()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    await user.type(
      screen.getByLabelText("Your current password"),
      "new-step-up"
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(state.writes[1]).toEqual({
      ...state.writes[0],
      body: { ...state.writes[0].body, current_password: "new-step-up" },
    })
    await act(async () =>
      state.gates[1].resolve(
        json({
          ...invitation,
          invitation_id: "new-invite",
          email: "new@example.test",
          status: "pending",
          version: 1,
        })
      )
    )
    expect(
      await screen.findByText("Invitation saved. The email is sent separately.")
    ).toBeVisible()
    expect(screen.queryByText(/Email delivered/)).not.toBeInTheDocument()
  })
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

  it("puts Invite teammate in the header and the role comparison under More", async () => {
    server(() => json({}))
    const user = userEvent.setup()
    setup()
    await screen.findByRole("button", {
      name: "Actions for member@example.test",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Invite teammate" })
      ).toBeEnabled()
    )
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("list", { name: "Waiting to join" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "More" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Compare roles" })
    )
    const sheet = await screen.findByRole("dialog", {
      name: "What each role can do",
    })
    expect(within(sheet).getByRole("list", { name: "Roles" })).toBeVisible()
    expect(within(sheet).getByRole("table")).toBeInTheDocument()
  })

  it("lists the actions each row allows and refuses an unchanged role", async () => {
    const state = server(() => json({}))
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
    await user.keyboard("{Escape}")
    // Keeping the same role is refused before anything is sent.
    await chooseRowAction(user, "member@example.test", "Change role…")
    expect(screen.getByRole("radio", { name: "Cashier" })).toBeChecked()
    await user.type(
      screen.getByLabelText("Your current password"),
      "fixture-password"
    )
    await user.click(screen.getByRole("button", { name: "Change role" }))
    expect(await screen.findByText("Choose a different role.")).toBeVisible()
    expect(state.writes).toHaveLength(0)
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

  it("shows owners and members without server permissions read-only", async () => {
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
    await user.click(screen.getAllByRole("button", { name: "Close" })[0])
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: "Permissions for Member" })
      ).not.toBeInTheDocument()
    )
    await chooseRowAction(user, "admin@example.test", "Permissions…")
    expect(screen.getByText("Owners can do everything")).toBeVisible()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save permissions" })
    ).not.toBeInTheDocument()
    expect(state.writes).toHaveLength(0)
  })
})
