import { describe, expect, it } from "vite-plus/test"

import { consoleRoleMay, type ConsoleChange } from "./console-role"

/** The Support list in `backend/src/auth/console/session.rs`. */
const SUPPORT: ConsoleChange[] = [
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
]

const SUPER_ADMIN_ONLY: ConsoleChange[] = [
  "shop.approve",
  "shop.suspend",
  "shop.close",
  "shop.sign_out",
  "person.suspend",
  "person.reset_two_factor",
  "person.email_change",
  "member.role",
  "member.remove",
  "member.make_owner",
  "team.invite",
  "plan.assign",
  "settings.update",
  "announcement.create",
]

describe("consoleRoleMay", () => {
  it("lets a Super admin make every change", () => {
    for (const change of [...SUPPORT, ...SUPER_ADMIN_ONLY])
      expect(consoleRoleMay("super_admin", change)).toBe(true)
  })

  it("lets Support make only the server's Support list", () => {
    for (const change of SUPPORT)
      expect(consoleRoleMay("support", change)).toBe(true)
    for (const change of SUPER_ADMIN_ONLY)
      expect(consoleRoleMay("support", change)).toBe(false)
  })

  it("lets a Viewer, or an unknown role, make none", () => {
    for (const change of [...SUPPORT, ...SUPER_ADMIN_ONLY]) {
      expect(consoleRoleMay("viewer", change)).toBe(false)
      expect(consoleRoleMay(undefined, change)).toBe(false)
    }
  })
})
