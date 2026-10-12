/// <reference types="vite/client" />
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { BusinessTeamSection } from "../src/features/settings/settings-business-team"
import type { BusinessTeam, StaffPermission } from "../src/lib/business-access"
import { PERMISSIONS, isAdjustable, roleDefault } from "../src/lib/permissions"
import type { Role } from "../src/lib/types"
import "../src/index.css"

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
      identity_id: "fixture-admin",
      email: "admin@example.test",
      display_name: "Fixture Admin",
      role: "admin",
      status: "active",
      membership_version: 4,
      permissions: permissionsFor("owner"),
      permissions_version: 1,
    },
    {
      identity_id: "fixture-cashier",
      email: "cashier@example.test",
      display_name: "Fixture Cashier",
      role: "cashier",
      status: "active",
      membership_version: 2,
      permissions: permissionsFor("cashier", { price_override: true }),
      permissions_version: 3,
    },
  ],
  invitations: [
    {
      invitation_id: "fixture-invitation",
      email: "new-staff@example.test",
      role: "accountant",
      status: "pending",
      version: 1,
      expires_at: "2026-10-04T09:00:00Z",
    },
  ],
}
// This synthetic endpoint never falls through to the Vite API proxy.
// Permission saves succeed (and update the fixture); every other change
// answers with a version conflict so the review path can be checked.
window.fetch = async (input, options) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  const method = options?.method ?? "GET"
  const reply = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })
  if (method === "GET") return reply(team, 200)
  const permissionsMatch = /\/api\/business\/staff\/([^/]+)\/permissions$/.exec(
    url
  )
  if (method === "PUT" && permissionsMatch) {
    const userId = decodeURIComponent(permissionsMatch[1] ?? "")
    const member = team.members.find((row) => row.identity_id === userId)
    const request = JSON.parse(
      typeof options?.body === "string" ? options.body : "{}"
    ) as {
      overrides?: Record<string, boolean>
    }
    if (!member || member.role === "admin")
      return reply(
        { error: { code: "not_found", message: "Synthetic: not found." } },
        404
      )
    member.permissions = permissionsFor(member.role, request.overrides ?? {})
    member.permissions_version = (member.permissions_version ?? 1) + 1
    return reply(
      {
        user_id: userId,
        permissions: member.permissions,
        permissions_version: member.permissions_version,
      },
      200
    )
  }
  return reply(
    {
      error: {
        code: "version_conflict",
        message: "Synthetic conflict: reload and review access.",
        details: { current_version: 5 },
      },
    },
    409
  )
}
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
export function BusinessTeamPreview() {
  return (
    <main className="@container/settings mx-auto flex max-w-5xl min-w-0 flex-col gap-6 p-4 md:p-8">
      <p className="text-sm text-muted-foreground">
        Synthetic managed team fixture. No account, backend change or email is
        created.
      </p>
      <BusinessTeamSection
        businessId="fixture-business"
        staffId="fixture-admin"
        currentEmail="admin@example.test"
        canManage
      />
    </main>
  )
}
const root = window.document.getElementById("root")
if (!root) throw new Error("Missing fixture root")
createRoot(root).render(
  <QueryClientProvider client={client}>
    <BusinessTeamPreview />
  </QueryClientProvider>
)
