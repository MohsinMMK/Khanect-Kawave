import { apiRequest } from "./http"
import type { Job } from "./types"
import type { BusinessScopeController } from "./business-scope"
import { stepUpBody, type StepUpBody, type StepUpProof } from "./google-sign-in"

export type BusinessRole = "admin" | "accountant" | "cashier"
export type MemberStatus = "active" | "suspended" | "revoked"
export type BusinessMember = {
  identity_id: string
  email: string
  display_name: string
  role: BusinessRole
  /** Older servers omit it. */
  job?: Job
  status: MemberStatus
  membership_version: number
  /**
   * Per-person permissions (owner decision, 12 Oct 2026): every listed
   * permission with its effective value, the role default and whether the
   * owner may change it. Older servers omit both fields; the screen then
   * shows the role defaults read-only.
   */
  permissions?: StaffPermission[]
  permissions_version?: number
}
export type StaffPermission = {
  key: string
  allowed: boolean
  default: boolean
  adjustable: boolean
}
/** Replaces the whole set; only differences from the role default count. */
export type StaffPermissionsUpdate = {
  overrides: Record<string, boolean>
  expected_permissions_version: number
} & StepUpBody
export type StaffPermissionsResult = {
  user_id: string
  permissions: StaffPermission[]
  permissions_version: number
}
export type BusinessInvitation = {
  invitation_id: string
  email: string
  role: BusinessRole
  job?: Job
  status: string
  version: number
  expires_at: string
}
/** One plan limit as the shop stands against it; `allowed` null is no limit. */
export type PlanLimitUse = {
  limit: string
  allowed: number | null
  used: number
  extra: number | null
  extra_ends_at: string | null
}
export type BusinessTeam = {
  members: BusinessMember[]
  invitations: BusinessInvitation[]
  /** People with or invited to a seat against the plan's people limit. */
  people_limit?: PlanLimitUse
}
export type TeamCommand =
  | {
      kind: "invite"
      email: string
      role: BusinessRole
      job: Job
      idempotency_key: string
    }
  | {
      kind: "member"
      identity_id: string
      role: BusinessRole
      job: Job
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
  if (!capture.scope) throw new Error("Choose a shop you can open first.")
  const headers = { "X-Kawave-Expected-Business": capture.scope.businessId }
  const options = { headers, assertCurrent: capture.assertCurrent }
  return {
    queryKey: capture.queryKey(["team"]),
    team: (signal?: AbortSignal) =>
      apiRequest<BusinessTeam>("GET", "/api/business/team", {
        ...options,
        signal,
      }),
    /** `PUT /api/business/staff/{user_id}/permissions` (member_manage + step-up). */
    updatePermissions: (userId: string, body: StaffPermissionsUpdate) =>
      apiRequest<StaffPermissionsResult>(
        "PUT",
        `/api/business/staff/${encodeURIComponent(userId)}/permissions`,
        { ...options, body }
      ),
    change: (command: TeamCommand, proof: StepUpProof) => {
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
          job: command.job,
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
        body = {
          ...body,
          email: command.email,
          role: command.role,
          job: command.job,
        }
      return apiRequest<
        BusinessMember | BusinessInvitation | { left: boolean }
      >(method, path, {
        ...options,
        body: { ...body, ...stepUpBody(proof) },
      })
    },
  }
}
