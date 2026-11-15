import {
  CheckmarkCircle02Icon,
  Clock01Icon,
  LockPasswordIcon,
  Mail01Icon,
  UserBlock01Icon,
  UserCheck01Icon,
  UserEdit01Icon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useMemo, useState } from "react"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  DatabaseReadCell,
  DatabaseTextCell,
  OptionChip,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { MessageKey, Translate } from "@/lib/i18n/i18n"
import { characterCount, hasControlCharacter } from "@/lib/profile-api"
import type { StatusTone } from "@/lib/status-tones"

import {
  CONSOLE_ROLES,
  consoleGone,
  consoleKeys,
  disableConsoleMember,
  enableConsoleMember,
  fetchConsoleTeam,
  inviteConsoleMember,
  setConsoleMemberRole,
  type ConsoleOperator,
  type ConsoleRole,
  type ConsoleTableAction,
  type ConsoleTeamMember,
} from "./console-api"
import {
  formatRelativeTime,
  operatorRoleLabel,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import {
  toneOption,
  toneOptions,
  type ConsoleFilter,
} from "./console-database-model"
import { ConsoleList } from "./console-list"
import { ConsoleChipButton, ConsoleChips } from "./console-peek"
import { useConsoleEnded } from "./console-session"
import {
  ConsoleActionDialog,
  ConsoleActionSheet,
  type ConsoleActionWords,
} from "./console-action"
import { useNow } from "./use-now"

/** Matches `parse_name` in `auth/console/operators.rs`. */
const NAME_MAX_CHARS = 120
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const STATUS_KEYS = {
  pending: "console.team.status.pending",
  active: "console.team.status.active",
  disabled: "console.team.status.disabled",
} as const satisfies Record<ConsoleTeamMember["status"], MessageKey>

const STATUS_TONE = {
  pending: "warning",
  active: "success",
  disabled: "muted",
} as const satisfies Record<ConsoleTeamMember["status"], StatusTone>

const STATUSES = ["pending", "active", "disabled"] as const

const ROLE_HINT_KEYS = {
  super_admin: "console.team.roleHint.super_admin",
  support: "console.team.roleHint.support",
  viewer: "console.team.roleHint.viewer",
} as const satisfies Record<ConsoleRole, MessageKey>

const TEAM_VIEWS_STORAGE_KEY = "kawave.console.team.views.v1"

type Chosen =
  | { kind: "invite" }
  | { kind: "role" | "disable" | "enable"; member: ConsoleTeamMember }

function statusOptions(t: Translate): DatabaseOption[] {
  return toneOptions(STATUSES, (status) => t(STATUS_KEYS[status]), STATUS_TONE)
}

function defaultTeamViews(t: Translate): readonly DatabaseView[] {
  return [
    makeView({ id: "all", name: t("console.team.caption"), layout: "table" }),
    makeView({
      id: "board",
      name: t("console.team.status"),
      layout: "board",
      group: "status",
      hidden: ["email", "status"],
    }),
  ]
}

function teamFilters(t: Translate): ConsoleFilter<ConsoleTeamMember>[] {
  return [
    {
      id: "role",
      label: t("console.team.role"),
      icon: UserEdit01Icon,
      multiple: true,
      options: CONSOLE_ROLES.map((role) => ({
        value: role,
        label: operatorRoleLabel(role, t),
      })),
      matches: (member, chosen) => chosen.includes(member.role),
    },
    {
      id: "status",
      label: t("console.team.status"),
      icon: CheckmarkCircle02Icon,
      multiple: true,
      options: statusOptions(t),
      matches: (member, chosen) => chosen.includes(member.status),
    },
  ]
}

function teamGroups(t: Translate): DatabaseGroup<ConsoleTeamMember>[] {
  return [
    {
      id: "status",
      label: t("console.team.status"),
      icon: CheckmarkCircle02Icon,
      options: statusOptions(t),
      of: (member) => member.status,
      locked: "An account is turned off or on through its actions",
    },
  ]
}

function memberTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={UserIcon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

function teamFace(member: ConsoleTeamMember): DatabaseFace {
  return {
    title: member.display_name,
    leading: memberTile(),
    subtitle: <bdi>{member.email}</bdi>,
    muted: member.status === "disabled",
  }
}

/** Every Team column; an account changes only through the ⋯ menu's actions. */
function teamColumns(
  words: ConsoleWords,
  now: number,
  operatorId: string
): DatabaseColumn<ConsoleTeamMember>[] {
  const { t } = words
  const statusOption = (member: ConsoleTeamMember) =>
    toneOption(member.status, (status) => t(STATUS_KEYS[status]), STATUS_TONE)
  const signedIn = (member: ConsoleTeamMember) =>
    member.last_sign_in_at
      ? formatRelativeTime(member.last_sign_in_at, now, words)
      : t("console.team.neverSignedIn")
  return [
    {
      id: "name",
      type: "text",
      label: t("console.team.person"),
      icon: UserIcon,
      width: 240,
      title: true,
      sortable: true,
      value: (member) => member.display_name,
      cell: (member, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {memberTile()}
          <DatabaseTextCell
            title
            value={member.display_name}
            label={t("console.team.person")}
            wrapped={wrapped}
          />
          {member.operator_id === operatorId ? (
            <Badge variant="secondary">{t("console.team.you")}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: "email",
      type: "email",
      label: t("console.team.email"),
      icon: Mail01Icon,
      width: 240,
      sortable: true,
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
      options: CONSOLE_ROLES.map((role) => ({
        value: role,
        label: operatorRoleLabel(role, t),
      })),
      label: t("console.team.role"),
      icon: UserEdit01Icon,
      width: 160,
      sortable: true,
      filter: "role",
      value: (member) => operatorRoleLabel(member.role, t),
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {operatorRoleLabel(member.role, t)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      type: "status",
      options: statusOptions(t),
      label: t("console.team.status"),
      icon: CheckmarkCircle02Icon,
      width: 150,
      filter: "status",
      group: "status",
      value: (member) => t(STATUS_KEYS[member.status]),
      preview: (member) => <OptionChip option={statusOption(member)} />,
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <OptionChip option={statusOption(member)} />
        </DatabaseReadCell>
      ),
    },
    {
      id: "authenticator",
      type: "select",
      label: t("console.team.authenticator"),
      icon: LockPasswordIcon,
      width: 170,
      value: (member) =>
        t(
          member.has_authenticator
            ? "console.team.authenticatorOn"
            : "console.team.authenticatorOff"
        ),
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {t(
            member.has_authenticator
              ? "console.team.authenticatorOn"
              : "console.team.authenticatorOff"
          )}
        </DatabaseReadCell>
      ),
    },
    {
      id: "signedIn",
      type: "date",
      label: t("console.team.lastSignIn"),
      icon: Clock01Icon,
      width: 170,
      sortable: true,
      value: (member) => member.last_sign_in_at,
      preview: signedIn,
      cell: (member, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {signedIn(member)}
        </DatabaseReadCell>
      ),
    },
  ]
}

/**
 * Console › Team: everyone with a Console account, their role, whether
 * their authenticator is set and when they last signed in, as a shared
 * database register (DESIGN.md "Database views"). A Super admin invites
 * people (New) and, from a member's side peek or its ⋯ menu, changes roles
 * and turns accounts off or on, never their own; the last active Super
 * admin stays. Every cell only shows; each change asks why.
 */
export function ConsoleTeam({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const ended = useConsoleEnded()
  const canChange = operator.role === "super_admin"
  const [chosen, setChosen] = useState<Chosen | null>(null)
  const team = useQuery({
    queryKey: consoleKeys.team,
    queryFn: ({ signal }) => fetchConsoleTeam(signal),
    retry: false,
  })
  const gone = consoleGone(team.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])

  const defaults = useMemo(() => defaultTeamViews(t), [t])
  const columns = useMemo(
    () => teamColumns(words, now, operator.operator_id),
    [words, now, operator.operator_id]
  )
  const filters = useMemo(() => teamFilters(t), [t])
  const groups = useMemo(() => teamGroups(t), [t])
  const rows = useMemo(() => team.data?.members ?? [], [team.data])
  const canAct = (member: ConsoleTeamMember) =>
    canChange && member.operator_id !== operator.operator_id

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ConsoleList<ConsoleTeamMember>
        label="Console team"
        title={t("console.nav.team")}
        titleIcon={UserGroupIcon}
        noun={["member", "members"]}
        storageKey={TEAM_VIEWS_STORAGE_KEY}
        defaults={defaults}
        firstGroup="status"
        columns={columns}
        filters={filters}
        groups={groups}
        rows={rows}
        rowId={(member) => member.operator_id}
        rowLabel={(member) => `${member.display_name}, ${member.email}`}
        face={teamFace}
        rowMuted={(member) => member.status === "disabled"}
        searchText={(member) =>
          `${member.display_name} ${member.email} ${operatorRoleLabel(member.role, t)}`
        }
        state={
          team.isPending || gone ? (
            <LoadingBlock label={t("console.team.loading")} />
          ) : team.isError ? (
            <ErrorAlert
              error={team.error}
              title={t("console.team.loadFailed")}
              onRetry={() => void team.refetch()}
              isRetrying={team.isFetching}
            />
          ) : undefined
        }
        emptyIcon={UserGroupIcon}
        emptyTitle={t("console.team.caption")}
        moreLabel={t("console.team.more")}
        refresh={{
          label: t("console.team.refresh"),
          onSelect: () => void team.refetch(),
        }}
        primaryAction={
          canChange
            ? {
                label: t("console.team.invite"),
                shortLabel: t("console.team.inviteShort"),
                disabled: !team.data,
                onClick: () => setChosen({ kind: "invite" }),
              }
            : null
        }
        peek={{
          noun: "member",
          label: (member) =>
            `${member.display_name}, ${t("console.team.caption")}`,
          title: (member) => member.display_name,
          titleLabel: t("console.team.person"),
          propertiesLabel: t("console.team.caption"),
          leading: memberTile(),
          chips: (member) =>
            canAct(member) ? (
              <ConsoleChips
                label={t("console.team.menu", { name: member.display_name })}
              >
                <ConsoleChipButton
                  icon={UserEdit01Icon}
                  label={t("console.team.role.action")}
                  onClick={() => setChosen({ kind: "role", member })}
                />
                <ConsoleChipButton
                  icon={
                    member.status === "disabled"
                      ? UserCheck01Icon
                      : UserBlock01Icon
                  }
                  label={t(
                    member.status === "disabled"
                      ? "console.team.enable.action"
                      : "console.team.disable.action"
                  )}
                  onClick={() =>
                    setChosen({
                      kind: member.status === "disabled" ? "enable" : "disable",
                      member,
                    })
                  }
                />
              </ConsoleChips>
            ) : undefined,
          menuLabel: (member) =>
            t("console.team.menu", { name: member.display_name }),
          menu: (member) =>
            canAct(member) ? (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setChosen({ kind: "role", member })}
                  >
                    <HugeiconsIcon icon={UserEdit01Icon} aria-hidden="true" />
                    {t("console.team.role.action")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuGroup>
                  {member.status === "disabled" ? (
                    <DropdownMenuItem
                      onClick={() => setChosen({ kind: "enable", member })}
                    >
                      <HugeiconsIcon
                        icon={UserCheck01Icon}
                        aria-hidden="true"
                      />
                      {t("console.team.enable.action")}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setChosen({ kind: "disable", member })}
                    >
                      <HugeiconsIcon
                        icon={UserBlock01Icon}
                        aria-hidden="true"
                      />
                      {t("console.team.disable.action")}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </>
            ) : undefined,
        }}
      />
      <InviteDialog
        open={chosen?.kind === "invite"}
        onClose={() => setChosen(null)}
      />
      <RoleDialog
        member={chosen?.kind === "role" ? chosen.member : null}
        onClose={() => setChosen(null)}
      />
      <SwitchDialog
        chosen={
          chosen?.kind === "disable" || chosen?.kind === "enable"
            ? { kind: chosen.kind, member: chosen.member }
            : null
        }
        onClose={() => setChosen(null)}
      />
    </div>
  )
}

const SHARED_WORDS = {
  reason: "console.approve.reason",
  reasonRequired: "console.person.reasonRequired",
  pending: "console.saving",
  failed: "console.person.failed",
} as const

const ACTION_WORDS = {
  invite: {
    ...SHARED_WORDS,
    title: "console.team.invite.title",
    description: "console.team.invite.description",
    submit: "console.team.invite.submit",
  },
  role: {
    ...SHARED_WORDS,
    title: "console.team.role.title",
    description: "console.team.role.description",
    submit: "console.team.role.submit",
  },
  disable: {
    ...SHARED_WORDS,
    title: "console.team.disable.title",
    description: "console.team.disable.description",
    submit: "console.team.disable.submit",
    destructive: true,
  },
  enable: {
    ...SHARED_WORDS,
    title: "console.team.enable.title",
    description: "console.team.enable.description",
    submit: "console.team.enable.submit",
  },
} as const satisfies Record<string, ConsoleActionWords>

function useRefreshTeam() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: consoleKeys.team })
}

function RoleSelect({
  id,
  value,
  locked,
  problem = null,
  onChange,
}: {
  id: string
  value: ConsoleRole
  locked: boolean
  /** Why the chosen role cannot be saved, read out with the select. */
  problem?: string | null
  onChange: (role: ConsoleRole) => void
}) {
  const { t } = useConsoleWords()
  return (
    <Field data-invalid={problem ? true : undefined}>
      <FieldLabel htmlFor={id}>{t("console.team.role")}</FieldLabel>
      <AppSelect
        id={id}
        value={value}
        disabled={locked}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-hint ${id}-error` : `${id}-hint`}
        onChange={(role) => onChange(role as ConsoleRole)}
        placeholder={t("console.team.role")}
        options={CONSOLE_ROLES.map((role) => ({
          value: role,
          label: operatorRoleLabel(role, t),
        }))}
      />
      <FieldDescription id={`${id}-hint`}>
        {t(ROLE_HINT_KEYS[value])}
      </FieldDescription>
      <FieldError id={`${id}-error`}>{problem}</FieldError>
    </Field>
  )
}

/** Invite someone: their email, name and role. They get a setup link. */
function InviteDialog({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshTeam()
  const id = useId().replace(/[^\w-]/g, "")
  const words = ACTION_WORDS.invite
  const [email, setEmail] = useState("")
  const [name, setName] = useState("")
  const [role, setRole] = useState<ConsoleRole>("support")
  const [problems, setProblems] = useState<
    Partial<Record<"email" | "name", string>>
  >({})
  const [wasOpen, setWasOpen] = useState(open)
  // Each opening starts empty.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setEmail("")
      setName("")
      setRole("support")
      setProblems({})
    }
  }

  function check(): boolean {
    const next: Partial<Record<"email" | "name", string>> = {}
    if (!EMAIL.test(email.trim())) next.email = t("console.team.emailInvalid")
    const trimmed = name.trim()
    if (!trimmed) next.name = t("console.team.nameRequired")
    else if (
      characterCount(trimmed) > NAME_MAX_CHARS ||
      hasControlCharacter(trimmed)
    )
      next.name = t("console.team.nameTooLong")
    setProblems(next)
    return Object.keys(next).length === 0
  }

  async function run(action: ConsoleTableAction) {
    await inviteConsoleMember(
      { email: email.trim(), display_name: name.trim(), role },
      action
    )
    toast.success(t("console.team.invite.done"))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionSheet
      icon={UserGroupIcon}
      words={words}
      title={t(words.title)}
      description={t(words.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={{ email, name, role }}
      fields={(locked) => (
        <>
          <Field data-invalid={problems.email ? true : undefined}>
            <FieldLabel htmlFor={`${id}-email`}>
              {t("console.team.email")}
            </FieldLabel>
            <Input
              id={`${id}-email`}
              type="email"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              value={email}
              readOnly={locked}
              aria-invalid={problems.email ? true : undefined}
              aria-describedby={
                problems.email ? `${id}-email-error` : undefined
              }
              onChange={(event) => {
                setEmail(event.target.value)
                setProblems((value) => ({ ...value, email: undefined }))
              }}
            />
            <FieldError id={`${id}-email-error`}>{problems.email}</FieldError>
          </Field>
          <Field data-invalid={problems.name ? true : undefined}>
            <FieldLabel htmlFor={`${id}-name`}>
              {t("console.team.name")}
            </FieldLabel>
            <Input
              id={`${id}-name`}
              autoComplete="off"
              value={name}
              readOnly={locked}
              aria-invalid={problems.name ? true : undefined}
              aria-describedby={problems.name ? `${id}-name-error` : undefined}
              onChange={(event) => {
                setName(event.target.value)
                setProblems((value) => ({ ...value, name: undefined }))
              }}
            />
            <FieldError id={`${id}-name-error`}>{problems.name}</FieldError>
          </Field>
          <RoleSelect
            id={`${id}-role`}
            value={role}
            locked={locked}
            onChange={setRole}
          />
        </>
      )}
    />
  )
}

/** Change another person's role. */
function RoleDialog({
  member,
  onClose,
}: {
  member: ConsoleTeamMember | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshTeam()
  const id = useId().replace(/[^\w-]/g, "")
  const words = ACTION_WORDS.role
  const key = member?.operator_id ?? ""
  const [role, setRole] = useState<ConsoleRole>(member?.role ?? "viewer")
  const [shownKey, setShownKey] = useState(key)
  const [problem, setProblem] = useState<string | null>(null)
  // Each person starts from their own role.
  let current = role
  if (shownKey !== key) {
    current = member?.role ?? "viewer"
    setRole(current)
    setShownKey(key)
    setProblem(null)
  }

  function check(): boolean {
    const same = member !== null && current === member.role
    setProblem(same ? t("console.team.role.same") : null)
    return !same
  }

  async function run(action: ConsoleTableAction) {
    if (!member) return
    await setConsoleMemberRole(member.operator_id, current, action)
    toast.success(t("console.team.role.done", { name: member.display_name }))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionDialog
      words={words}
      title={t(words.title, { name: member?.display_name ?? "" })}
      description={t(words.description)}
      open={member !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={current}
      fields={(locked) => (
        <RoleSelect
          id={`${id}-role`}
          value={current}
          locked={locked}
          problem={problem}
          onChange={(next) => {
            setRole(next)
            setProblem(null)
          }}
        />
      )}
    />
  )
}

/** Turn another person's account off, or back on. */
function SwitchDialog({
  chosen,
  onClose,
}: {
  chosen: { kind: "disable" | "enable"; member: ConsoleTeamMember } | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshTeam()
  const kind = chosen?.kind ?? "disable"
  const words = ACTION_WORDS[kind]
  const name = chosen?.member.display_name ?? ""

  async function run(action: ConsoleTableAction) {
    if (!chosen) return
    const { operator_id } = chosen.member
    if (chosen.kind === "disable") {
      await disableConsoleMember(operator_id, action)
      toast.success(t("console.team.disable.done", { name }))
    } else {
      const { status } = await enableConsoleMember(operator_id, action)
      toast.success(
        t(
          status === "active"
            ? "console.team.enable.done"
            : "console.team.enable.doneSetup",
          { name }
        )
      )
    }
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionDialog
      words={words}
      title={t(words.title, { name })}
      description={t(words.description)}
      open={chosen !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
    />
  )
}
