/// <reference types="vite/client" />
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { BusinessTeamSection } from "../src/features/settings/settings-business-team"
import type { BusinessTeam } from "../src/lib/business-access"
import "../src/index.css"

const team: BusinessTeam = {
  members: [
    {
      identity_id: "fixture-admin",
      email: "admin@example.test",
      display_name: "Fixture Admin",
      role: "admin",
      status: "active",
      membership_version: 4,
    },
    {
      identity_id: "fixture-cashier",
      email: "cashier@example.test",
      display_name: "Fixture Cashier",
      role: "cashier",
      status: "active",
      membership_version: 2,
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
window.fetch = async (_input, options) => {
  const body =
    options?.method === "GET"
      ? team
      : {
          error: {
            code: "version_conflict",
            message: "Synthetic conflict: reload and review access.",
            details: { current_version: 5 },
          },
        }
  return new Response(JSON.stringify(body), {
    status: options?.method === "GET" ? 200 : 409,
    headers: { "Content-Type": "application/json" },
  })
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
