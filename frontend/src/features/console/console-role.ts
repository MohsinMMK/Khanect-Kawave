import { useQuery } from "@tanstack/react-query"

import { consoleKeys, fetchConsoleMe, type ConsoleRole } from "./console-api"
import type { ShopActionKind } from "./shop-action-words"

/** A Console change, named as the server's audit and role check name it. */
export type ConsoleChange =
  | "announcement.create"
  | "announcement.end"
  | "email.test"
  | "invite.resend"
  | "invite.revoke"
  | "member.make_owner"
  | "member.permissions"
  | "member.remove"
  | "member.role"
  | "person.email_change"
  | "person.reactivate"
  | "person.resend_setup"
  | "person.reset_password"
  | "person.reset_two_factor"
  | "person.sign_out"
  | "person.suspend"
  | "person.unlock"
  | "plan.assign"
  | "plan.create"
  | "plan.update"
  | "settings.update"
  | "shop.allowance"
  | "shop.approve"
  | "shop.ask_details"
  | "shop.close"
  | "shop.decline"
  | "shop.note"
  | "shop.note_pin"
  | "shop.offer_export"
  | "shop.reactivate"
  | "shop.resend_approver"
  | "shop.retry_creation"
  | "shop.set_internal"
  | "shop.sign_out"
  | "shop.suspend"
  | "support.done"
  | "team.disable"
  | "team.enable"
  | "team.invite"
  | "team.role"

/**
 * The changes a Support operator may make. This mirrors `SUPPORT_ACTIONS`
 * in `backend/src/auth/console/session.rs`; keep the two lists the same.
 */
const SUPPORT_CHANGES: ReadonlySet<ConsoleChange> = new Set<ConsoleChange>([
  "shop.note",
  "shop.note_pin",
  "person.reset_password",
  "person.resend_setup",
  "person.unlock",
  "person.sign_out",
  "invite.resend",
  "invite.revoke",
  "email.test",
  "support.done",
])

/**
 * The server's name for each reason-asking shop action, for its role check.
 * Support makes none of these, so a shop menu offers one only when
 * `useConsoleMay()(SHOP_ACTION_CHANGE[kind])` holds.
 */
export const SHOP_ACTION_CHANGE: Record<ShopActionKind, ConsoleChange> = {
  approve: "shop.approve",
  decline: "shop.decline",
  askDetails: "shop.ask_details",
  resendApprover: "shop.resend_approver",
  suspend: "shop.suspend",
  reactivate: "shop.reactivate",
  markInternal: "shop.set_internal",
  unmarkInternal: "shop.set_internal",
  signOutAll: "shop.sign_out",
  offerExport: "shop.offer_export",
  close: "shop.close",
}

/**
 * Whether an operator with `role` may make `change`, by the server's rule
 * (`role_may`): a Super admin makes every change, Support only its list, a
 * Viewer none. The server still checks every change; this only hides what
 * would be refused.
 */
export function consoleRoleMay(
  role: ConsoleRole | undefined,
  change: ConsoleChange
): boolean {
  switch (role) {
    case "super_admin":
      return true
    case "support":
      return SUPPORT_CHANGES.has(change)
    default:
      return false
  }
}

/**
 * `may(change)` for the signed-in operator, read from the operator the
 * Console frame already loaded (this never asks the server itself). While
 * the role is not known every change shows, and the server decides.
 */
export function useConsoleMay(): (change: ConsoleChange) => boolean {
  const me = useQuery({
    queryKey: consoleKeys.me,
    queryFn: ({ signal }) => fetchConsoleMe(signal),
    enabled: false,
  })
  const role = me.data?.role
  return (change) => role === undefined || consoleRoleMay(role, change)
}
