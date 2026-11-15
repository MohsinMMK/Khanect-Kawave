import { useId, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CrownIcon,
  Key01Icon,
  Logout01Icon,
  Mail01Icon,
  MailSend01Icon,
  Shield01Icon,
  SquareUnlock02Icon,
  TwoFactorAccessIcon,
  UserBlock01Icon,
  UserCheck01Icon,
  UserEdit01Icon,
  UserIcon,
  UserRemove01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  DatabaseReadCell,
  DatabaseStatusChip,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type {
  DatabaseColumn,
  DatabaseOption,
} from "@/components/database/database-model"
import { SheetMoreMenu } from "@/components/record-sheet-parts"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { SectionTitle } from "@/components/workspace-heading"
import {
  businessRoleToRole,
  readStaffPermissions,
  permissionOverrides,
  type PermissionSnapshot,
} from "@/features/settings/team-access"
import type { MessageKey, Translate } from "@/lib/i18n/i18n"
import { PERMISSIONS, type PermissionKey } from "@/lib/permissions"
import type { StatusTone } from "@/lib/status-tones"

import {
  changeConsoleMemberRole,
  changeConsolePersonEmail,
  makeConsoleMemberOwner,
  removeConsoleMember,
  runConsoleAccountAction,
  runConsoleInvitationAction,
  setConsoleMemberPermissions,
  type ConsoleAccountAction,
  type ConsoleInvitation,
  type ConsoleMember,
  type ConsoleMemberRole,
  type ConsoleTableAction,
} from "./console-api"
import {
  formatConsoleDate,
  lastActiveLabel,
  memberRoleLabel,
  memberStatusLabel,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { toneOptions } from "./console-database-model"
import { useRefreshShops } from "./console-shop-hooks"
import { ConsoleActionDialog, type ConsoleActionWords } from "./console-action"
import { useNow } from "./use-now"

/** What the Console can do for one person, or one pending invitation. */
type PersonActionKind =
  | "resetPassword"
  | "resendSetup"
  | "unlock"
  | "signOut"
  | "resetAuthenticator"
  | "suspendAccount"
  | "reactivateAccount"
  | "changeEmail"
  | "changeRole"
  | "permissions"
  | "remove"
  | "makeOwner"

type InvitationActionKind = "resendInvitation" | "revokeInvitation"

type Chosen =
  | { kind: PersonActionKind; member: ConsoleMember }
  | { kind: InvitationActionKind; invitation: ConsoleInvitation }

/** The account actions that only send a reason, by their path. */
const ACCOUNT_PATHS: Partial<Record<PersonActionKind, ConsoleAccountAction>> = {
  resetPassword: "reset-password",
  resendSetup: "resend-setup",
  unlock: "unlock",
  signOut: "sign-out",
  resetAuthenticator: "reset-authenticator",
  suspendAccount: "suspend",
  reactivateAccount: "reactivate",
}

type ActionText = {
  title: MessageKey
  description: MessageKey
  submit: MessageKey
  pending: MessageKey
  done: MessageKey
  destructive?: boolean
}

const ACTION_TEXT: Record<PersonActionKind | InvitationActionKind, ActionText> =
  {
    resetPassword: {
      title: "console.person.resetPassword.title",
      description: "console.person.resetPassword.description",
      submit: "console.person.resetPassword.submit",
      pending: "console.sending",
      done: "console.person.resetPassword.done",
    },
    resendSetup: {
      title: "console.person.resendSetup.title",
      description: "console.person.resendSetup.description",
      submit: "console.person.resendSetup.submit",
      pending: "console.sending",
      done: "console.person.resendSetup.done",
    },
    unlock: {
      title: "console.person.unlock.title",
      description: "console.person.unlock.description",
      submit: "console.person.unlock.submit",
      pending: "console.saving",
      done: "console.person.unlock.done",
    },
    signOut: {
      title: "console.person.signOut.title",
      description: "console.person.signOut.description",
      submit: "console.person.signOut.submit",
      pending: "console.saving",
      done: "console.person.signOut.done",
    },
    resetAuthenticator: {
      title: "console.person.resetAuthenticator.title",
      description: "console.person.resetAuthenticator.description",
      submit: "console.person.resetAuthenticator.submit",
      pending: "console.saving",
      done: "console.person.resetAuthenticator.done",
      destructive: true,
    },
    suspendAccount: {
      title: "console.person.suspendAccount.title",
      description: "console.person.suspendAccount.description",
      submit: "console.person.suspendAccount.submit",
      pending: "console.saving",
      done: "console.person.suspendAccount.done",
      destructive: true,
    },
    reactivateAccount: {
      title: "console.person.reactivateAccount.title",
      description: "console.person.reactivateAccount.description",
      submit: "console.person.reactivateAccount.submit",
      pending: "console.saving",
      done: "console.person.reactivateAccount.done",
    },
    changeEmail: {
      title: "console.person.changeEmail.title",
      description: "console.person.changeEmail.description",
      submit: "console.person.changeEmail.submit",
      pending: "console.sending",
      done: "console.person.changeEmail.done",
    },
    changeRole: {
      title: "console.person.changeRole.title",
      description: "console.person.changeRole.description",
      submit: "console.person.changeRole.submit",
      pending: "console.saving",
      done: "console.person.changeRole.done",
    },
    permissions: {
      title: "console.person.permissions.title",
      description: "console.person.permissions.description",
      submit: "console.person.permissions.submit",
      pending: "console.saving",
      done: "console.person.permissions.done",
    },
    remove: {
      title: "console.person.remove.title",
      description: "console.person.remove.description",
      submit: "console.person.remove.submit",
      pending: "console.saving",
      done: "console.person.remove.done",
      destructive: true,
    },
    makeOwner: {
      title: "console.person.makeOwner.title",
      description: "console.person.makeOwner.description",
      submit: "console.person.makeOwner.submit",
      pending: "console.saving",
      done: "console.person.makeOwner.done",
    },
    resendInvitation: {
      title: "console.invitation.resend.title",
      description: "console.invitation.resend.description",
      submit: "console.invitation.resend.submit",
      pending: "console.sending",
      done: "console.invitation.resend.done",
    },
    revokeInvitation: {
      title: "console.invitation.revoke.title",
      description: "console.invitation.revoke.description",
      submit: "console.invitation.revoke.submit",
      pending: "console.saving",
      done: "console.invitation.revoke.done",
      destructive: true,
    },
  }

function dialogWords(text: ActionText): ConsoleActionWords {
  return {
    title: text.title,
    description: text.description,
    reason: "console.approve.reason",
    reasonRequired: "console.person.reasonRequired",
    submit: text.submit,
    pending: text.pending,
    failed: "console.person.failed",
    destructive: text.destructive,
  }
}

function personName(member: ConsoleMember): string {
  return member.display_name || member.email
}

/** A shop member's status as the Status column's choices. */
function memberStatusOptions(t: Translate): DatabaseOption[] {
  return toneOptions(
    Object.keys(MEMBER_TONE) as ConsoleMember["status"][],
    (status) => memberStatusLabel(status, t),
    MEMBER_TONE
  )
}

const MEMBER_TONE: Record<ConsoleMember["status"], StatusTone> = {
  active: "success",
  suspended: "destructive",
  revoked: "muted",
}

/** Where this browser keeps the shop's people and invitation tables. */
const PEOPLE_STORAGE_KEY = "kawave.console.shop-people.v1"
const INVITATIONS_STORAGE_KEY = "kawave.console.shop-invitations.v1"

/**
 * The shop's people, each with the Console's actions in a More menu: their
 * place in this shop (role, permissions, owner, remove) and their account
 * everywhere (sign-in help, sessions, suspension, email). Pending
 * invitations follow, with Resend and Cancel. Every action asks why. Both
 * are read-only tables on the shared database (each table's frame is the
 * named region); the More menu sits in the name cell.
 */
export function ShopPeople({
  businessId,
  shopName,
  members,
  invitations,
}: {
  businessId: string
  shopName: string
  members: ConsoleMember[]
  invitations: ConsoleInvitation[]
}) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const [chosen, setChosen] = useState<Chosen | null>(null)
  const pending = invitations.filter(
    (invitation) => invitation.status === "pending"
  )
  const title = t("console.detail.users")
  const memberColumns = personColumns({
    words,
    now,
    onChoose: (kind, member) => setChosen({ kind, member }),
  })
  const pendingColumns = invitationColumns({
    words,
    onChoose: (kind, invitation) => setChosen({ kind, invitation }),
  })
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-1">
        <SectionTitle size="sm" level={3}>
          {title}
        </SectionTitle>
        <DatabaseInlineTable
          label={title}
          storageKey={PEOPLE_STORAGE_KEY}
          columns={memberColumns}
          rows={members}
          rowId={(member) => member.identity_id}
          rowLabel={personName}
          empty={t("console.detail.noUsers")}
        />
      </div>
      {pending.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-1">
          <SectionTitle size="sm" level={3}>
            {t("console.invitation.title")}
          </SectionTitle>
          <DatabaseInlineTable
            label={t("console.invitation.title")}
            storageKey={INVITATIONS_STORAGE_KEY}
            columns={pendingColumns}
            rows={pending}
            rowId={(invitation) => invitation.invitation_id}
            rowLabel={(invitation) => invitation.email}
            empty={null}
          />
        </div>
      ) : null}
      <PersonActionFlow
        businessId={businessId}
        shopName={shopName}
        members={members}
        chosen={chosen}
        onClose={() => setChosen(null)}
      />
    </div>
  )
}

/**
 * The people table's columns: the person with their More menu, email,
 * role, status (with the account's suspended, setup and locked marks) and
 * when they joined and were last active. Every cell only shows.
 */
function personColumns({
  words,
  now,
  onChoose,
}: {
  words: ConsoleWords
  now: number
  onChoose: (kind: PersonActionKind, member: ConsoleMember) => void
}): DatabaseColumn<ConsoleMember>[] {
  const { t, language } = words
  const seen = (member: ConsoleMember) =>
    `${t("console.detail.joined", {
      date: formatConsoleDate(member.joined_at, language),
    })} · ${lastActiveLabel(member.last_seen_at, now, words)}`
  return [
    {
      id: "name",
      type: "text",
      label: t("console.team.person"),
      icon: UserIcon,
      width: 240,
      title: true,
      value: personName,
      cell: (member, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <DatabaseReadCell wrapped={wrapped}>
            <bdi className="min-w-0 truncate">{personName(member)}</bdi>
          </DatabaseReadCell>
          <PersonMenu
            member={member}
            words={words}
            onChoose={(kind) => onChoose(kind, member)}
          />
        </span>
      ),
    },
    {
      id: "email",
      type: "email",
      label: t("console.team.email"),
      icon: Mail01Icon,
      width: 240,
      value: (member) => member.email,
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{member.email}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "role",
      type: "select",
      label: t("console.team.role"),
      icon: UserEdit01Icon,
      width: 140,
      value: (member) => memberRoleLabel(member.role, t),
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {memberRoleLabel(member.role, t)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      type: "status",
      options: memberStatusOptions(t),
      label: t("console.team.status"),
      icon: CheckmarkCircle02Icon,
      width: 220,
      value: (member) => memberStatusLabel(member.status, t),
      cell: (member, wrapped) => {
        const locked = member.sign_in_locked || member.two_factor_locked
        return (
          <DatabaseReadCell wrapped={wrapped}>
            <span className="flex min-w-0 items-center gap-1">
              <DatabaseStatusChip tone={MEMBER_TONE[member.status]}>
                {memberStatusLabel(member.status, t)}
              </DatabaseStatusChip>
              {member.account_active ? null : (
                <Badge variant="outline">
                  {t("console.person.badge.suspended")}
                </Badge>
              )}
              {member.setup_pending ? (
                <Badge variant="outline">
                  {t("console.person.badge.setup")}
                </Badge>
              ) : null}
              {locked ? (
                <Badge variant="outline">
                  {t("console.person.badge.locked")}
                </Badge>
              ) : null}
            </span>
          </DatabaseReadCell>
        )
      },
    },
    {
      id: "lastActive",
      type: "date",
      label: t("console.detail.lastActive"),
      icon: Clock01Icon,
      width: 300,
      value: (member) => member.last_seen_at,
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{seen(member)}</DatabaseReadCell>
      ),
    },
  ]
}

/**
 * The invitations table's columns: the email with its More menu (Resend,
 * Cancel), the role it gives, and when it expires.
 */
function invitationColumns({
  words,
  onChoose,
}: {
  words: ConsoleWords
  onChoose: (kind: InvitationActionKind, invitation: ConsoleInvitation) => void
}): DatabaseColumn<ConsoleInvitation>[] {
  const { t, language } = words
  const expires = (invitation: ConsoleInvitation) =>
    t("console.invitation.expires", {
      date: formatConsoleDate(invitation.expires_at, language),
    })
  return [
    {
      id: "email",
      type: "email",
      label: t("console.team.email"),
      icon: Mail01Icon,
      width: 280,
      title: true,
      value: (invitation) => invitation.email,
      cell: (invitation, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <DatabaseReadCell wrapped={wrapped}>
            <bdi dir="ltr" className="min-w-0 truncate">
              {invitation.email}
            </bdi>
          </DatabaseReadCell>
          <SheetMoreMenu
            label={t("console.invitation.menu", { email: invitation.email })}
          >
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => onChoose("resendInvitation", invitation)}
              >
                <HugeiconsIcon icon={MailSend01Icon} aria-hidden="true" />
                {t("console.invitation.resend.action")}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => onChoose("revokeInvitation", invitation)}
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                {t("console.invitation.revoke.action")}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </SheetMoreMenu>
        </span>
      ),
    },
    {
      id: "role",
      type: "select",
      label: t("console.team.role"),
      icon: UserEdit01Icon,
      width: 140,
      value: (invitation) => memberRoleLabel(invitation.role, t),
      cell: (invitation, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {memberRoleLabel(invitation.role, t)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "expires",
      type: "date",
      label: t("console.team.status"),
      icon: Clock01Icon,
      width: 200,
      value: (invitation) => invitation.expires_at,
      cell: (invitation, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {expires(invitation)}
        </DatabaseReadCell>
      ),
    },
  ]
}

/** One person's Console actions, in the More menu of their name cell. */
function PersonMenu({
  member,
  words,
  onChoose,
}: {
  member: ConsoleMember
  words: ConsoleWords
  onChoose: (kind: PersonActionKind) => void
}) {
  const { t } = words
  const name = personName(member)
  const inShop = member.status === "active"
  const locked = member.sign_in_locked || member.two_factor_locked
  return (
    <SheetMoreMenu label={t("console.person.menu", { name })}>
      {inShop ? (
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => onChoose("changeRole")}>
            <HugeiconsIcon icon={UserEdit01Icon} aria-hidden="true" />
            {t("console.person.changeRole.action")}
          </DropdownMenuItem>
          {member.role !== "admin" && member.permissions ? (
            <DropdownMenuItem onClick={() => onChoose("permissions")}>
              <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
              {t("console.person.permissions.action")}
            </DropdownMenuItem>
          ) : null}
          {member.role !== "admin" ? (
            <DropdownMenuItem onClick={() => onChoose("makeOwner")}>
              <HugeiconsIcon icon={CrownIcon} aria-hidden="true" />
              {t("console.person.makeOwner.action")}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
      ) : null}
      <DropdownMenuGroup>
        {member.setup_pending ? (
          <DropdownMenuItem onClick={() => onChoose("resendSetup")}>
            <HugeiconsIcon icon={MailSend01Icon} aria-hidden="true" />
            {t("console.person.resendSetup.action")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onChoose("resetPassword")}>
            <HugeiconsIcon icon={Key01Icon} aria-hidden="true" />
            {t("console.person.resetPassword.action")}
          </DropdownMenuItem>
        )}
        {locked ? (
          <DropdownMenuItem onClick={() => onChoose("unlock")}>
            <HugeiconsIcon icon={SquareUnlock02Icon} aria-hidden="true" />
            {t("console.person.unlock.action")}
          </DropdownMenuItem>
        ) : null}
        {member.sessions_open > 0 ? (
          <DropdownMenuItem onClick={() => onChoose("signOut")}>
            <HugeiconsIcon icon={Logout01Icon} aria-hidden="true" />
            {t("console.person.signOut.action")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => onChoose("changeEmail")}>
          <HugeiconsIcon icon={Mail01Icon} aria-hidden="true" />
          {t("console.person.changeEmail.action")}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuGroup>
        {member.two_factor_on ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("resetAuthenticator")}
          >
            <HugeiconsIcon icon={TwoFactorAccessIcon} aria-hidden="true" />
            {t("console.person.resetAuthenticator.action")}
          </DropdownMenuItem>
        ) : null}
        {member.account_active ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("suspendAccount")}
          >
            <HugeiconsIcon icon={UserBlock01Icon} aria-hidden="true" />
            {t("console.person.suspendAccount.action")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onChoose("reactivateAccount")}>
            <HugeiconsIcon icon={UserCheck01Icon} aria-hidden="true" />
            {t("console.person.reactivateAccount.action")}
          </DropdownMenuItem>
        )}
        {member.status !== "revoked" ? (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onChoose("remove")}
          >
            <HugeiconsIcon icon={UserRemove01Icon} aria-hidden="true" />
            {t("console.person.remove.action")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
    </SheetMoreMenu>
  )
}

/** The roles a person can be moved to; owners are made with Make owner. */
const STAFF_ROLES: readonly ConsoleMemberRole[] = ["accountant", "cashier"]

function PersonActionFlow({
  businessId,
  shopName,
  members,
  chosen,
  onClose,
}: {
  businessId: string
  shopName: string
  members: ConsoleMember[]
  chosen: Chosen | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshShops()
  const text = ACTION_TEXT[chosen?.kind ?? "resetPassword"]
  const member = chosen && "member" in chosen ? chosen.member : null
  const name = member ? personName(member) : ""
  const values = {
    name,
    email:
      member?.email ??
      (chosen && "invitation" in chosen ? chosen.invitation.email : ""),
    shop: shopName,
    count: member?.sessions_open ?? 0,
  }
  const form = useActionFields(chosen, members)

  async function run(action: ConsoleTableAction) {
    if (!chosen) return
    let done = t(text.done, values)
    if ("invitation" in chosen) {
      await runConsoleInvitationAction(
        businessId,
        chosen.invitation,
        chosen.kind === "resendInvitation" ? "resend" : "revoke",
        action
      )
    } else {
      const target = chosen.member
      const path = ACCOUNT_PATHS[chosen.kind]
      if (path) {
        await runConsoleAccountAction(target.identity_id, path, action)
      } else if (chosen.kind === "changeEmail") {
        const email = form.email.trim()
        await changeConsolePersonEmail(target.identity_id, email, action)
        done = t(text.done, { ...values, email })
      } else if (chosen.kind === "changeRole") {
        await changeConsoleMemberRole(businessId, target, form.role, action)
        done = t(text.done, { ...values, role: memberRoleLabel(form.role, t) })
      } else if (chosen.kind === "permissions" && form.snapshot) {
        await setConsoleMemberPermissions(
          businessId,
          target.identity_id,
          permissionOverrides(form.snapshot, form.draft),
          form.snapshot.version,
          action
        )
      } else if (chosen.kind === "remove") {
        await removeConsoleMember(businessId, target, action)
      } else if (chosen.kind === "makeOwner") {
        const former = members.find(
          (other) => other.identity_id === form.formerOwner
        )
        await makeConsoleMemberOwner(
          businessId,
          target,
          former ? { member: former, role: form.formerRole } : null,
          action
        )
      }
    }
    toast.success(done)
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionDialog
      words={dialogWords(text)}
      title={t(text.title, values)}
      description={t(text.description, values)}
      open={chosen !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      run={run}
      fields={form.render}
      check={form.check}
      payload={{
        email: form.email,
        role: form.role,
        draft: form.draft,
        version: form.snapshot?.version ?? null,
        formerOwner: form.formerOwner,
        formerRole: form.formerRole,
      }}
    />
  )
}

type ActionForm = {
  email: string
  role: ConsoleMemberRole
  snapshot: PermissionSnapshot | null
  draft: Record<PermissionKey, boolean>
  formerOwner: string
  formerRole: ConsoleMemberRole
  render?: (locked: boolean) => ReactNode
  check?: () => boolean
}

/**
 * The choices some actions add above the reason: the new email, the role,
 * the permission switches, or which owner steps down. They reset whenever
 * another action or person is chosen.
 */
function useActionFields(
  chosen: Chosen | null,
  members: ConsoleMember[]
): ActionForm {
  const key =
    chosen === null
      ? ""
      : "member" in chosen
        ? `${chosen.kind}:${chosen.member.identity_id}`
        : `${chosen.kind}:${chosen.invitation.invitation_id}`
  const [state, setState] = useState(() => initialFields(chosen))
  const [shownKey, setShownKey] = useState(key)
  const [emailError, setEmailError] = useState<string | null>(null)
  // A different choice starts from its own values (set during render, as
  // React recommends for state derived from a prop).
  let current = state
  if (shownKey !== key) {
    current = initialFields(chosen)
    setShownKey(key)
    setState(current)
    setEmailError(null)
  }
  const { t } = useConsoleWords()
  const id = useId().replace(/[^\w-]/g, "")
  const member = chosen && "member" in chosen ? chosen.member : null
  const kind = chosen?.kind
  const update = (patch: Partial<FieldValues>) =>
    setState((value) => ({ ...value, ...patch }))

  let render: ActionForm["render"]
  let check: ActionForm["check"]
  if (member && kind === "changeEmail") {
    render = (locked) => (
      <Field data-invalid={emailError ? true : undefined}>
        <FieldLabel htmlFor={`${id}-email`}>
          {t("console.person.changeEmail.field")}
        </FieldLabel>
        <Input
          id={`${id}-email`}
          type="email"
          dir="ltr"
          autoComplete="off"
          autoFocus
          value={current.email}
          readOnly={locked}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? `${id}-email-error` : undefined}
          onChange={(event) => {
            update({ email: event.target.value })
            setEmailError(null)
          }}
        />
        <FieldError id={`${id}-email-error`}>{emailError}</FieldError>
      </Field>
    )
    check = () => {
      const email = current.email.trim()
      const problem = !email
        ? t("console.person.changeEmail.required")
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
          ? t("console.person.changeEmail.invalid")
          : email.toLowerCase() === member.email.toLowerCase()
            ? t("console.person.changeEmail.same")
            : null
      setEmailError(problem)
      return problem === null
    }
  } else if (member && kind === "changeRole") {
    render = (locked) => (
      <Field>
        <FieldLabel htmlFor={`${id}-role`}>
          {t("console.person.changeRole.field")}
        </FieldLabel>
        <AppSelect
          id={`${id}-role`}
          value={current.role}
          disabled={locked}
          onChange={(role) => update({ role: role as ConsoleMemberRole })}
          placeholder={t("console.person.changeRole.field")}
          options={STAFF_ROLES.map((role) => ({
            value: role,
            label: memberRoleLabel(role, t),
          }))}
        />
      </Field>
    )
  } else if (member && kind === "permissions" && current.snapshot) {
    const snapshot = current.snapshot
    const adjustable = PERMISSIONS.filter(
      (definition) => snapshot.entries[definition.key].adjustable
    )
    render = (locked) =>
      adjustable.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.person.permissions.none")}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {adjustable.map((definition) => {
            const switchId = `${id}-${definition.key}`
            return (
              <Field key={definition.key} orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor={switchId}>
                    {t(definition.label)}
                  </FieldLabel>
                  <FieldDescription>
                    {t(definition.description)}
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id={switchId}
                  checked={current.draft[definition.key]}
                  disabled={locked}
                  onCheckedChange={(checked) =>
                    update({
                      draft: { ...current.draft, [definition.key]: checked },
                    })
                  }
                />
              </Field>
            )
          })}
        </div>
      )
  } else if (member && kind === "makeOwner") {
    const owners = members.filter(
      (other) =>
        other.identity_id !== member.identity_id &&
        other.role === "admin" &&
        other.status === "active"
    )
    if (owners.length > 0)
      render = (locked) => (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-former`}>
              {t("console.person.makeOwner.former")}
            </FieldLabel>
            <AppSelect
              id={`${id}-former`}
              value={current.formerOwner}
              disabled={locked}
              onChange={(formerOwner) => update({ formerOwner })}
              placeholder={t("console.person.makeOwner.keepOwners")}
              clearLabel={t("console.person.makeOwner.keepOwners")}
              options={owners.map((owner) => ({
                value: owner.identity_id,
                label: personName(owner),
              }))}
            />
          </Field>
          {current.formerOwner ? (
            <Field>
              <FieldLabel htmlFor={`${id}-former-role`}>
                {t("console.person.makeOwner.formerRole")}
              </FieldLabel>
              <AppSelect
                id={`${id}-former-role`}
                value={current.formerRole}
                disabled={locked}
                onChange={(formerRole) =>
                  update({ formerRole: formerRole as ConsoleMemberRole })
                }
                placeholder={t("console.person.makeOwner.formerRole")}
                options={STAFF_ROLES.map((role) => ({
                  value: role,
                  label: memberRoleLabel(role, t),
                }))}
              />
            </Field>
          ) : null}
        </>
      )
  }

  return { ...current, render, check }
}

type FieldValues = Omit<ActionForm, "render" | "check">

function initialFields(chosen: Chosen | null): FieldValues {
  const member = chosen && "member" in chosen ? chosen.member : null
  const snapshot = member?.permissions
    ? readStaffPermissions(
        businessRoleToRole(member.role),
        member.permissions.permissions,
        member.permissions.permissions_version
      )
    : null
  const draft = {} as Record<PermissionKey, boolean>
  for (const definition of PERMISSIONS)
    draft[definition.key] = snapshot?.entries[definition.key].allowed ?? false
  return {
    email: "",
    role:
      member && member.role !== "admin"
        ? member.role === "accountant"
          ? "cashier"
          : "accountant"
        : "accountant",
    snapshot,
    draft,
    formerOwner: "",
    formerRole: "accountant",
  }
}
