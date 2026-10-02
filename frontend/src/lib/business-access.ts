import { apiRequest } from "./http"
import type { BusinessScopeController } from "./business-scope"

export type BusinessRole = "admin" | "accountant" | "cashier"
export type MemberStatus = "active" | "suspended" | "revoked"
export type BusinessMember = {
  identity_id: string
  email: string
  display_name: string
  role: BusinessRole
  status: MemberStatus
  membership_version: number
}
export type BusinessInvitation = {
  invitation_id: string
  email: string
  role: BusinessRole
  status: string
  version: number
  expires_at: string
}
export type BusinessTeam = {
  members: BusinessMember[]
  invitations: BusinessInvitation[]
}
export type TeamCommand =
  | {
      kind: "invite"
      email: string
      role: BusinessRole
      idempotency_key: string
    }
  | {
      kind: "member"
      identity_id: string
      role: BusinessRole
      status: MemberStatus
      expected_membership_version: number
      idempotency_key: string
    }
  | {
      kind: "leave"
      expected_membership_version: number
      idempotency_key: string
    }
  | {
      kind: "resend" | "revoke"
      invitation_id: string
      expected_version: number
      idempotency_key: string
    }

/** Server must compare the expectation against session authority; the hint grants no access. */
export function businessAccessClient(
  capture: ReturnType<BusinessScopeController["capture"]>
) {
  if (!capture.scope) throw new Error("Select an authorized business first.")
  const headers = { "X-Kawave-Expected-Business": capture.scope.businessId }
  const options = { headers, assertCurrent: capture.assertCurrent }
  return {
    queryKey: capture.queryKey(["team"]),
    team: (signal?: AbortSignal) =>
      apiRequest<BusinessTeam>("GET", "/api/business/team", {
        ...options,
        signal,
      }),
    change: (command: TeamCommand, currentPassword: string) => {
      const kind = command.kind
      let body: Record<string, unknown> = {
        idempotency_key: command.idempotency_key,
      }
      let method = "POST"
      let path = "/api/business/invitations"
      if (command.kind === "member") {
        method = "PATCH"
        path = `/api/business/members/${encodeURIComponent(command.identity_id)}`
        body = {
          ...body,
          role: command.role,
          status: command.status,
          expected_membership_version: command.expected_membership_version,
        }
      } else if (command.kind === "leave") {
        path = "/api/business/leave"
        body = {
          ...body,
          expected_membership_version: command.expected_membership_version,
        }
      } else if (command.kind === "resend" || command.kind === "revoke") {
        path = `/api/business/invitations/${encodeURIComponent(command.invitation_id)}/${kind}`
        body = { ...body, expected_version: command.expected_version }
      } else if (command.kind === "invite")
        body = { ...body, email: command.email, role: command.role }
      return apiRequest<
        BusinessMember | BusinessInvitation | { left: boolean }
      >(method, path, {
        ...options,
        body: { ...body, current_password: currentPassword },
      })
    },
  }
}
