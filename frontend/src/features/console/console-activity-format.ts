import type { MessageKey, Translate } from "@/lib/i18n/i18n"

import {
  CONSOLE_ACTIVITY_KINDS,
  type ConsoleActivityEntry,
  type ConsoleActivityFilter,
  type ConsoleActivityKind,
} from "./console-api"
import { readableValue } from "./console-format"

/** Each recorded Console action's plain name. */
const ACTION_KEYS: Record<string, MessageKey> = {
  "email.test": "console.activity.action.email.test",
  "plan.assign": "console.activity.action.plan.assign",
  "plan.create": "console.activity.action.plan.create",
  "plan.update": "console.activity.action.plan.update",
  "profile.email_change_start":
    "console.activity.action.profile.email_change_start",
  "profile.notifications": "console.activity.action.profile.notifications",
  "profile.photo_remove": "console.activity.action.profile.photo_remove",
  "profile.photo_set": "console.activity.action.profile.photo_set",
  "profile.update": "console.activity.action.profile.update",
  "security.authenticator_replace":
    "console.activity.action.security.authenticator_replace",
  "security.authenticator_start":
    "console.activity.action.security.authenticator_start",
  "security.password_change":
    "console.activity.action.security.password_change",
  "security.recovery_codes": "console.activity.action.security.recovery_codes",
  "security.session_revoke": "console.activity.action.security.session_revoke",
  "security.sessions_revoke_others":
    "console.activity.action.security.sessions_revoke_others",
  "shop.allowance": "console.activity.action.shop.allowance",
  "shop.approve": "console.activity.action.shop.approve",
  "shop.ask_details": "console.activity.action.shop.ask_details",
  "shop.decline": "console.activity.action.shop.decline",
  "shop.note": "console.activity.action.shop.note",
  "shop.note_pin": "console.activity.action.shop.note_pin",
  "shop.plan": "console.activity.action.shop.plan",
  "shop.reactivate": "console.activity.action.shop.reactivate",
  "shop.resend_approver": "console.activity.action.shop.resend_approver",
  "shop.retry_creation": "console.activity.action.shop.retry_creation",
  "shop.set_internal": "console.activity.action.shop.set_internal",
  "shop.sign_out": "console.activity.action.shop.sign_out",
  "shop.suspend": "console.activity.action.shop.suspend",
  "shop.close": "console.activity.action.shop.close",
  "shop.offer_export": "console.activity.action.shop.offer_export",
  "support.done": "console.activity.action.support.done",
  "person.email_change": "console.activity.action.person.email_change",
  "person.reactivate": "console.activity.action.person.reactivate",
  "person.resend_setup": "console.activity.action.person.resend_setup",
  "person.reset_password": "console.activity.action.person.reset_password",
  "person.reset_two_factor": "console.activity.action.person.reset_two_factor",
  "person.sign_out": "console.activity.action.person.sign_out",
  "person.suspend": "console.activity.action.person.suspend",
  "person.unlock": "console.activity.action.person.unlock",
  "member.make_owner": "console.activity.action.member.make_owner",
  "member.permissions": "console.activity.action.member.permissions",
  "member.remove": "console.activity.action.member.remove",
  "member.role": "console.activity.action.member.role",
  "invite.resend": "console.activity.action.invite.resend",
  "invite.revoke": "console.activity.action.invite.revoke",
  "operator.create": "console.activity.action.operator.create",
  "operator.disable": "console.activity.action.operator.disable",
  "operator.enable": "console.activity.action.operator.enable",
  "operator.reset_two_factor":
    "console.activity.action.operator.reset_two_factor",
  "operator.setup_link_sent":
    "console.activity.action.operator.setup_link_sent",
  "setup.finish": "console.activity.action.setup.finish",
  "setup.password": "console.activity.action.setup.password",
  sign_in: "console.activity.action.sign_in",
  "sign_in.failed": "console.activity.action.sign_in.failed",
  sign_out: "console.activity.action.sign_out",
  step_up: "console.activity.action.step_up",
  "step_up.failed": "console.activity.action.step_up.failed",
  "settings.update": "console.activity.action.settings.update",
  "announcement.create": "console.activity.action.announcement.create",
  "announcement.end": "console.activity.action.announcement.end",
  "team.invite": "console.activity.action.team.invite",
  "team.role": "console.activity.action.team.role",
  "team.disable": "console.activity.action.team.disable",
  "team.enable": "console.activity.action.team.enable",
}

export const ACTIVITY_KIND_KEYS = {
  shops: "console.activity.kind.shops",
  people: "console.activity.kind.people",
  plans: "console.activity.kind.plans",
  console: "console.activity.kind.console",
} as const satisfies Record<ConsoleActivityKind, MessageKey>

/** What happened, such as "Shop approved"; an action added later reads as its code. */
export function activityAction(
  entry: Pick<ConsoleActivityEntry, "action">,
  t: Translate
): string {
  const key = ACTION_KEYS[entry.action]
  return key ? t(key) : readableValue(entry.action.replaceAll(".", "_"))
}

/** Who did it: the operator's name, the command line or Kawave itself. */
export function activityActor(
  entry: ConsoleActivityEntry,
  t: Translate
): string {
  if (entry.actor_kind === "command") return t("console.activity.actor.command")
  if (entry.actor_kind === "system") return t("console.activity.actor.system")
  return entry.actor_name?.trim() || entry.actor_id || ""
}

/** Who or what it was for: the person or plan, then the shop. */
export function activityTarget(entry: ConsoleActivityEntry): string {
  const parts = [entry.target_name, entry.shop_name]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
  return [...new Set(parts)].join(" · ")
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const ID_MAX_CHARS = 64

function idParam(value: unknown): string | undefined {
  return typeof value === "string" && value && value.length <= ID_MAX_CHARS
    ? value
    : undefined
}

function dateParam(value: unknown): string | undefined {
  return typeof value === "string" && DATE_ONLY.test(value) ? value : undefined
}

/** The Activity log's filters as the URL keeps them; anything else is dropped. */
export function validateActivitySearch(
  search: Record<string, unknown>
): ConsoleActivityFilter {
  return {
    operator: idParam(search.operator),
    shop: idParam(search.shop),
    person: idParam(search.person),
    kind: CONSOLE_ACTIVITY_KINDS.find((kind) => kind === search.kind),
    from: dateParam(search.from),
    to: dateParam(search.to),
  }
}
