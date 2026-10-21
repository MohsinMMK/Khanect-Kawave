import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import type { StaffPermission } from "@/lib/business-access"
import { PERMISSIONS, isAdjustable, roleDefault } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { Role, UserRecord } from "@/lib/types"
import { TeamSection } from "./settings-team"
import type { TeamTaskState } from "./team-access"

type StaffRow = UserRecord & {
  permissions?: StaffPermission[]
  permissions_version?: number
}
type Write = { method: string; path: string; body: Record<string, unknown> }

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

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function server(
  rows: StaffRow[],
  respond: (write: Write) => Response | Promise<Response>
) {
  const state = { rows, writes: [] as Write[] }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, options?: RequestInit) => {
      if (!options?.method || options.method === "GET") return json(state.rows)
      const write = {
        method: options.method,
        path: new URL(input, "http://localhost").pathname,
        body: JSON.parse(
          typeof options.body === "string" ? options.body : "{}"
        ) as Record<string, unknown>,
      }
      state.writes.push(write)
      return respond(write)
    })
  )
  return state
}

function LegacyTeam({
  canManage,
  onTaskStateChange,
  createRequested,
  onCreateHandled,
}: {
  canManage: boolean
  onTaskStateChange?: (state: TeamTaskState) => void
  createRequested?: boolean
  onCreateHandled?: () => void
}) {
  const users = useQuery({
    queryKey: keys.users,
    queryFn: async () =>
      (await (await fetch("/api/users")).json()) as UserRecord[],
  })
  return (
    <TeamSection
      canManage={canManage}
      users={users}
      onTaskStateChange={onTaskStateChange}
      createRequested={createRequested}
      onCreateHandled={onCreateHandled}
    />
  )
}

function setup(
  canManage = true,
  onTaskStateChange?: (state: TeamTaskState) => void
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <div className="@container/settings">
        <LegacyTeam
          canManage={canManage}
          onTaskStateChange={onTaskStateChange}
        />
      </div>
    </QueryClientProvider>
  )
}

const owner: StaffRow = {
  id: "u-owner",
  username: "owner",
  role: "owner",
  is_active: true,
  permissions: permissionsFor("owner"),
  permissions_version: 1,
}
const sara: StaffRow = {
  id: "u-sara",
  username: "sara",
  role: "cashier",
  is_active: true,
  permissions: permissionsFor("cashier"),
  permissions_version: 2,
}

afterEach(() => vi.unstubAllGlobals())

describe("legacy team", () => {
  it("protects the owner row and saves a staff member's permissions with one PUT of the differences", async () => {
    const state = server([owner, sara], () =>
      json({
        user_id: "u-sara",
        permissions: permissionsFor("cashier", { backdate: true }),
        permissions_version: 3,
      })
    )
    const user = userEvent.setup()
    setup()
    // The owner row is protected; staff actions sit in a menu.
    const list = await screen.findByRole("list", { name: "Staff accounts" })
    expect(within(list).getByText("Protected")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Actions for owner" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Actions for sara" }))
    const menu = await screen.findByRole("menu")
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Permissions…", "Reset password", "Disable account"])
    await user.click(
      within(menu).getByRole("menuitem", { name: "Permissions…" })
    )
    const form = screen.getByRole("form", { name: "Permissions for sara" })
    await user.click(
      within(form).getByRole("switch", {
        name: /Record sales and payments on an earlier date/,
      })
    )
    expect(within(form).getByText("Changed")).toBeVisible()
    await user.type(
      within(form).getByLabelText("Your current password"),
      "owner-password"
    )
    await user.click(screen.getByRole("button", { name: "Save permissions" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: "Permissions for sara" })
      ).not.toBeInTheDocument()
    )
    expect(state.writes).toEqual([
      {
        method: "PUT",
        path: "/api/business/staff/u-sara/permissions",
        body: {
          overrides: { backdate: true },
          expected_permissions_version: 2,
          current_password: "owner-password",
        },
      },
    ])
  })

  it("reports an edited or saving permissions change so Settings guards leaving", async () => {
    let finish: (response: Response) => void = () => {}
    server(
      [owner, sara],
      () => new Promise<Response>((resolve) => (finish = resolve))
    )
    const reports: TeamTaskState[] = []
    const user = userEvent.setup()
    setup(true, (state) => reports.push(state))
    await user.click(
      await screen.findByRole("button", { name: "Actions for sara" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Permissions…" })
    )
    const form = screen.getByRole("form", { name: "Permissions for sara" })
    await user.click(
      within(form).getByRole("switch", {
        name: /Record sales and payments on an earlier date/,
      })
    )
    expect(reports.at(-1)).toEqual({ dirty: true, locked: false })
    await user.type(
      within(form).getByLabelText("Your current password"),
      "owner-password"
    )
    await user.click(screen.getByRole("button", { name: "Save permissions" }))
    await waitFor(() => expect(reports.at(-1)?.locked).toBe(true))
    finish(
      json({
        user_id: "u-sara",
        permissions: permissionsFor("cashier", { backdate: true }),
        permissions_version: 3,
      })
    )
    await waitFor(() =>
      expect(reports.at(-1)).toEqual({ dirty: false, locked: false })
    )
  })

  it("resets the draft to the role defaults", async () => {
    server(
      [
        owner,
        {
          ...sara,
          permissions: permissionsFor("cashier", {
            price_override: true,
            sale_return: false,
          }),
        },
      ],
      () => json({})
    )
    const user = userEvent.setup()
    setup()
    await user.click(
      await screen.findByRole("button", { name: "Actions for sara" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Permissions…" })
    )
    const prices = screen.getByRole("switch", {
      name: /Change item prices on a sale/,
    })
    expect(prices).toBeChecked()
    await user.click(
      screen.getByRole("button", { name: "Reset to role defaults" })
    )
    expect(prices).not.toBeChecked()
    expect(
      screen.getByRole("switch", { name: /Take returns and refund customers/ })
    ).toBeChecked()
    expect(screen.getByText("2 changes not saved")).toBeVisible()
  })

  it("offers only staff roles, with descriptions, when adding a staff member", async () => {
    server([owner, sara], () => json({}))
    const user = userEvent.setup()
    setup()
    await user.click(
      await screen.findByRole("button", { name: "Add staff member" })
    )
    expect(
      screen.queryByRole("radio", { name: "Owner" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("radio", { name: "Cashier" })
    ).toHaveAccessibleDescription(
      "Sells, takes payments and sends quotes. No costs or books."
    )
    expect(screen.getByRole("radio", { name: "Accountant" })).toBeVisible()
  })

  it("opens the add form when the shop menu asks for it, then clears the request", async () => {
    server([owner, sara], () => json({}))
    const handled = vi.fn()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <div className="@container/settings">
          <LegacyTeam canManage createRequested onCreateHandled={handled} />
        </div>
      </QueryClientProvider>
    )
    expect(
      await screen.findByRole("radio", { name: "Cashier" })
    ).toBeInTheDocument()
    expect(handled).toHaveBeenCalledOnce()
  })

  it("keeps the role comparison out of the page and opens it from More", async () => {
    server([owner, sara], () => json({}))
    const user = userEvent.setup()
    setup()
    await screen.findByRole("button", { name: "Actions for sara" })
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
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

  it("shows the role's defaults to someone who cannot manage the team", () => {
    const fetch = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetch)
    setup(false)
    expect(
      screen.getByRole("list", { name: "What a Cashier can do" })
    ).toBeVisible()
  })
})
