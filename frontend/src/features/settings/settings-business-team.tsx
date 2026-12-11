import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Logout01Icon,
  MailSend01Icon,
  MoreHorizontalIcon,
  Shield01Icon,
  UserBlock01Icon,
  UserCheck01Icon,
  UserEdit01Icon,
  UserRemove01Icon,
  ArrowDown01Icon,
  Cancel01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { SearchField } from "@/components/search-field"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  BusinessScopeController,
  BusinessScopeChangedError,
} from "@/lib/business-scope"
import {
  businessAccessClient,
  type BusinessTeam,
  type BusinessMember,
  type BusinessInvitation,
  type MemberStatus,
  type PlanLimitUse,
  type TeamCommand,
} from "@/lib/business-access"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { formatShop } from "@/lib/shop-time"
import { sessionRuntime } from "@/lib/session-runtime"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { isJob, jobBusinessRole, jobChoices, jobLabel, jobOf } from "@/lib/jobs"
import type { Job } from "@/lib/types"
import { useShop } from "@/lib/business-type"
import { isRecord } from "@/lib/utils"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { TeamJobsList } from "./settings-team-jobs"
import { countJobs } from "./settings-team-jobs-model"
import {
  PersonAvatar,
  PersonSummary,
  RoleChoice,
  RolesSheet,
  StaffPermissionsSheet,
  TeamDiscardDialog,
  TeamTaskSheet,
} from "./staff-permissions-sheet"
import { type PermissionTarget, type TeamTaskState } from "./team-access"

export { TeamDiscardDialog } from "./staff-permissions-sheet"
export type { TeamTaskState } from "./team-access"

/** What a member row's menu item asks for. */
type MemberIntent = "role" | "suspend" | "reactivate" | "remove"
type ChangeSelection =
  | { kind: "invite" }
  | {
      kind: "member"
      member: BusinessMember
      intent: MemberIntent
      /** The role picked from the row's role menu, if any. */
      role?: Job
    }
  | { kind: "leave"; member: BusinessMember }
  | { kind: "resend"; invitation: BusinessInvitation }
  | { kind: "revoke"; invitation: BusinessInvitation }
type Selection =
  | ChangeSelection
  | { kind: "permissions"; member: BusinessMember }

/** Both the membership role and the job, when one is named. */
function validRole(value: Record<string, unknown>): boolean {
  return (
    ["admin", "accountant", "cashier"].includes(String(value.role)) &&
    (value.job === undefined || isJob(value.job))
  )
}

const INTENT_STATUS: Record<Exclude<MemberIntent, "role">, MemberStatus> = {
  suspend: "suspended",
  reactivate: "active",
  remove: "revoked",
}

const memberStatusLabels: Record<MemberStatus, MessageKey> = {
  active: "settings.team.business.member.active",
  suspended: "settings.team.business.member.suspended",
  revoked: "settings.team.business.member.revoked",
}
const memberStatusVariants: Record<
  MemberStatus,
  "secondary" | "warning" | "outline"
> = {
  active: "secondary",
  suspended: "warning",
  revoked: "outline",
}

const idleTask: TeamTaskState = { dirty: false, locked: false }

function validVersion(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 2147483647
  )
}
function validIdentity(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value === value.trim()
  )
}
function validMember(value: unknown): value is BusinessMember {
  return (
    isRecord(value) &&
    validIdentity(value.identity_id) &&
    typeof value.email === "string" &&
    typeof value.display_name === "string" &&
    validRole(value) &&
    ["active", "suspended", "revoked"].includes(String(value.status)) &&
    validVersion(value.membership_version)
  )
}
function validInvitation(value: unknown): value is BusinessInvitation {
  return (
    isRecord(value) &&
    validIdentity(value.invitation_id) &&
    typeof value.email === "string" &&
    validRole(value) &&
    typeof value.status === "string" &&
    validVersion(value.version) &&
    typeof value.expires_at === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value.expires_at
    ) &&
    Number.isFinite(Date.parse(value.expires_at))
  )
}
function confirmedOutcome(
  value: unknown,
  command: TeamCommand,
  selection: ChangeSelection
): boolean {
  if (command.kind === "member" || command.kind === "leave") {
    if (!validMember(value)) return false
    if (command.kind === "member")
      return (
        value.identity_id === command.identity_id &&
        jobOf(value) === command.job &&
        value.status === command.status &&
        value.membership_version === command.expected_membership_version + 1
      )
    return (
      selection.kind === "leave" &&
      value.identity_id === selection.member.identity_id &&
      value.role === selection.member.role &&
      value.status === "revoked" &&
      value.membership_version === command.expected_membership_version + 1
    )
  }
  if (!validInvitation(value)) return false
  if (command.kind === "invite")
    return (
      value.email.toLowerCase() === command.email.toLowerCase() &&
      jobOf(value) === command.job &&
      value.status === "pending" &&
      value.version === 1
    )
  return (
    (selection.kind === "resend" || selection.kind === "revoke") &&
    value.invitation_id === command.invitation_id &&
    value.email === selection.invitation.email &&
    value.role === selection.invitation.role &&
    value.version === command.expected_version + 1 &&
    value.status === (command.kind === "resend" ? "pending" : "revoked")
  )
}

function memberName(member: BusinessMember): string {
  return member.display_name || member.email
}

function memberTarget(member: BusinessMember): PermissionTarget {
  return {
    id: member.identity_id,
    name: memberName(member),
    email: member.email,
    role: jobOf(member),
    permissions: member.permissions,
    permissions_version: member.permissions_version,
  }
}

/** Mounted with a business/staff key so changing authority discards the editor. */
export function BusinessTeamSection({
  businessId,
  staffId,
  currentEmail,
  canManage,
  onTaskStateChange,
  createRequested = false,
  onCreateHandled,
  onOpenRoles,
}: {
  businessId: string
  staffId: string
  currentEmail: string | null
  canManage: boolean
  onTaskStateChange?: (state: TeamTaskState) => void
  /** Opens the invite once the team loads (the sidebar's Add team member). */
  createRequested?: boolean
  onCreateHandled?: () => void
  /** Opens Roles & permissions from a job row. */
  onOpenRoles?: () => void
}) {
  const t = useT()
  const features = useShop({ enabled: canManage }).features
  const [mountedEpoch] = useState(() => sessionRuntime.getSnapshot().epoch)
  const mounted = useRef(true)
  const isCurrent = useCallback(
    () =>
      mounted.current && sessionRuntime.getSnapshot().epoch === mountedEpoch,
    [mountedEpoch]
  )
  const [mountedAuthority] = useState(() => sessionRuntime.capture(true))
  const [controller] = useState(() => {
    const scope = new BusinessScopeController()
    scope.activate({ businessId, membershipId: staffId })
    return scope
  })
  const [client] = useState(() => businessAccessClient(controller.capture()))
  useEffect(() => {
    mounted.current = true
    controller.setAvailable(true)
    return () => {
      mounted.current = false
      controller.setAvailable(false)
    }
  }, [controller])
  const team = useQuery({
    queryKey: client.queryKey,
    queryFn: ({ signal }) => client.team(signal),
    enabled: canManage,
    retry: false,
  })
  const task = useRef<TeamTaskState>(idleTask)
  const reloadReview = useRef<(() => Promise<void>) | null>(null)
  const [taskState, setTaskState] = useState<TeamTaskState>(idleTask)
  const reportTask = useCallback(
    (next: TeamTaskState) => {
      if (sessionRuntime.getSnapshot().epoch !== mountedEpoch) return
      task.current = next
      setTaskState(next)
      onTaskStateChange?.(next)
    },
    [onTaskStateChange, mountedEpoch]
  )
  const registerReload = useCallback((reload: (() => Promise<void>) | null) => {
    reloadReview.current = reload
  }, [])
  useEffect(() => () => onTaskStateChange?.(idleTask), [onTaskStateChange])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [open, setOpen] = useState(false)
  const [sheetKey, setSheetKey] = useState(0)
  const [message, setMessage] = useState("")
  const [rolesOpen, setRolesOpen] = useState(false)
  const lastTrigger = useRef<HTMLButtonElement | null>(null)
  const inviteLabel = t("settings.team.business.invite")
  /** The header's Invite teammate button, where focus returns after a review. */
  const inviteButton = useRef<HTMLButtonElement | null>(null)
  function openReview(next: Selection, trigger: HTMLButtonElement | null) {
    if (!isCurrent() || task.current.locked) return
    lastTrigger.current = trigger
    setSheetKey((key) => key + 1)
    setSelection(next)
    setOpen(true)
  }
  const openRequestedInvite = useEffectEvent(() => {
    if (canManage) openReview({ kind: "invite" }, inviteButton.current)
    onCreateHandled?.()
  })
  const teamLoaded = team.data !== undefined
  useEffect(() => {
    if (!createRequested || (canManage && !teamLoaded)) return
    let active = true
    queueMicrotask(() => {
      if (active) openRequestedInvite()
    })
    return () => {
      active = false
    }
  }, [canManage, createRequested, teamLoaded])
  function restoreFocus() {
    requestAnimationFrame(() => {
      if (!isCurrent()) return
      const target = lastTrigger.current?.isConnected
        ? lastTrigger.current
        : inviteButton.current
      target?.focus()
    })
  }
  function closeReview() {
    if (!isCurrent() || task.current.locked) return
    reportTask(idleTask)
    setOpen(false)
    restoreFocus()
  }
  async function reloadTeam(): Promise<BusinessTeam> {
    mountedAuthority.assertCurrent()
    const result = await team.refetch()
    mountedAuthority.assertCurrent()
    if (!isCurrent()) throw new BusinessScopeChangedError()
    if (result.error) throw result.error
    if (!result.data) throw new Error(t("settings.team.business.loadFailed"))
    return result.data
  }
  async function finish(text: string) {
    if (!isCurrent()) return
    reportTask(idleTask)
    setOpen(false)
    setMessage(text)
    await team.refetch()
    if (isCurrent()) restoreFocus()
  }

  const [show, setShow] = useState<TeamShow>("all")
  const [search, setSearch] = useState("")
  const members = team.data?.members ?? []
  const waiting = (team.data?.invitations ?? []).filter(
    (invitation) => invitation.status === "pending"
  )
  const activeMembers = members.filter((member) => member.status === "active")
  const query = search.trim().toLocaleLowerCase()
  const matches = (...words: string[]) =>
    !query || words.some((word) => word.toLocaleLowerCase().includes(query))
  const shownMembers =
    show === "invited"
      ? []
      : (show === "active" ? activeMembers : members).filter((member) =>
          matches(member.display_name, member.email)
        )
  const shownInvitations =
    show === "active"
      ? []
      : waiting.filter((invitation) => matches(invitation.email))
  const nothingShown =
    shownMembers.length === 0 && shownInvitations.length === 0
  const headerLine = team.data
    ? t("settings.team.business.summary", {
        people: String(members.length),
        waiting: String(waiting.length),
      })
    : undefined

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="business-team-heading"
    >
      <SectionHeader
        section="team"
        id="business-team-heading"
        title={t("settings.section.team")}
        description={headerLine}
        moreActions={[
          ...(canManage
            ? [
                {
                  label: t("settings.team.business.reload"),
                  onSelect: () => {
                    if (!isCurrent() || task.current.locked) return
                    if (reloadReview.current) void reloadReview.current()
                    else void team.refetch()
                  },
                  disabled: team.isFetching || taskState.locked,
                },
              ]
            : []),
          {
            label: t("settings.team.roles.compare"),
            onSelect: () => setRolesOpen(true),
          },
        ]}
        primaryActionRef={inviteButton}
        primaryAction={
          canManage
            ? {
                label: inviteLabel,
                shortLabel: t("settings.team.business.inviteShort"),
                disabled: open || !team.data,
                onClick: () =>
                  openReview({ kind: "invite" }, inviteButton.current),
              }
            : null
        }
      />
      {!canManage ? (
        <SettingsPermissionNotice>
          {t("settings.team.business.ownerOnly")}
        </SettingsPermissionNotice>
      ) : (
        <>
          {message ? (
            <p role="status" className="text-sm">
              {message}
            </p>
          ) : null}
          <QueryGate
            isPending={team.isPending}
            error={team.error}
            errorTitle={t("settings.team.business.unavailable")}
            onRetry={() => void team.refetch()}
            isRetrying={team.isFetching}
          >
            {team.data ? (
              <>
                <SettingsGroup title={t("settings.team.business.members")}>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Tabs
                      value={show}
                      onValueChange={(value) => {
                        if (isTeamShow(value)) setShow(value)
                      }}
                    >
                      <TabsList aria-label={t("settings.team.business.show")}>
                        {TEAM_SHOWS.map((value) => (
                          <TabsTab key={value} value={value}>
                            {t(`settings.team.business.show.${value}`)}
                            <span className="text-muted-foreground tabular-nums">
                              {value === "all"
                                ? members.length + waiting.length
                                : value === "active"
                                  ? activeMembers.length
                                  : waiting.length}
                            </span>
                          </TabsTab>
                        ))}
                      </TabsList>
                    </Tabs>
                    <SearchField
                      type="search"
                      className="w-full sm:w-56"
                      aria-label={t("settings.team.business.searchLabel")}
                      placeholder={t(
                        "settings.team.business.searchPlaceholder"
                      )}
                      value={search}
                      onValueChange={setSearch}
                      clearLabel={t("settings.team.members.clearSearch")}
                    />
                  </div>
                  <SettingsList
                    aria-label={t("settings.team.business.membersList")}
                  >
                    {nothingShown ? (
                      <div
                        role="listitem"
                        className="px-4 py-4 text-sm text-muted-foreground"
                      >
                        {query
                          ? t("settings.team.business.noMatch")
                          : show === "invited"
                            ? t("settings.team.business.noInvites")
                            : t("settings.team.business.noStaff")}
                      </div>
                    ) : null}
                    {shownMembers.map((member) => (
                      <MemberRow
                        key={member.identity_id}
                        member={member}
                        isSelf={
                          currentEmail?.toLowerCase() ===
                          member.email.toLowerCase()
                        }
                        disabled={open}
                        onSelect={openReview}
                      />
                    ))}
                    {shownInvitations.map((invitation) => (
                      <InvitationRow
                        key={invitation.invitation_id}
                        invitation={invitation}
                        disabled={open}
                        onSelect={openReview}
                      />
                    ))}
                  </SettingsList>
                  <PeopleLimit limit={team.data.people_limit} />
                </SettingsGroup>
                <TeamJobsList
                  counts={countJobs(activeMembers, (member) => jobOf(member))}
                  onOpenRoles={onOpenRoles}
                />
              </>
            ) : null}
          </QueryGate>
          {selection?.kind === "permissions" ? (
            <StaffPermissionsSheet
              key={sheetKey}
              open={open}
              target={memberTarget(selection.member)}
              save={(body) =>
                client.updatePermissions(selection.member.identity_id, body)
              }
              reload={async () => {
                const fresh = await reloadTeam()
                const member = Array.isArray(fresh.members)
                  ? fresh.members.find(
                      (row) =>
                        validMember(row) &&
                        row.identity_id === selection.member.identity_id &&
                        row.status === "active"
                    )
                  : undefined
                return member ? memberTarget(member) : null
              }}
              onSaved={() =>
                void finish(
                  t("settings.team.permissions.saved", {
                    name: memberName(selection.member),
                  })
                )
              }
              onClose={closeReview}
              onTaskStateChange={reportTask}
              returnFocusRef={lastTrigger}
            />
          ) : selection ? (
            <TeamChangeSheet
              key={sheetKey}
              open={open}
              selection={selection}
              change={client.change}
              reload={reloadTeam}
              onTaskStateChange={reportTask}
              registerReload={registerReload}
              onCancel={closeReview}
              returnFocusRef={lastTrigger}
              onSaved={(kind) =>
                finish(
                  kind === "invite" || kind === "resend"
                    ? t("settings.team.business.savedInvitation")
                    : kind === "leave"
                      ? t("settings.team.business.savedLeave")
                      : t("settings.team.business.savedAccess")
                )
              }
            />
          ) : null}
        </>
      )}
      <RolesSheet
        jobs={jobChoices(features)}
        open={rolesOpen}
        onOpenChange={setRolesOpen}
      />
    </section>
  )
}

/** Team's member tabs: everyone, active people, or invitations waiting. */
const TEAM_SHOWS = ["all", "active", "invited"] as const
type TeamShow = (typeof TEAM_SHOWS)[number]

function isTeamShow(value: unknown): value is TeamShow {
  return TEAM_SHOWS.includes(value as TeamShow)
}

function RowMenuTrigger({
  label,
  disabled,
  triggerRef,
}: {
  label: string
  disabled: boolean
  triggerRef: RefObject<HTMLButtonElement | null>
}) {
  return (
    <DropdownMenuTrigger
      render={
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled}
          aria-label={label}
        />
      }
    >
      <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
    </DropdownMenuTrigger>
  )
}

function MemberRow({
  member,
  isSelf,
  disabled,
  onSelect,
}: {
  member: BusinessMember
  isSelf: boolean
  disabled: boolean
  onSelect: (selection: Selection, trigger: HTMLButtonElement | null) => void
}) {
  const t = useT()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const name = memberName(member)
  const role = jobOf(member)
  const features = useShop().features
  const choose = (next: Selection) => onSelect(next, trigger.current)
  const current = member.status !== "revoked"
  return (
    <SettingsListItem
      media={<PersonAvatar name={name} userId={member.identity_id} />}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span dir="auto">{name}</span>
          {isSelf ? (
            <Badge variant="secondary">{t("settings.team.list.you")}</Badge>
          ) : null}
        </span>
      }
      description={
        // One line on a phone: an email split mid-word reads as two.
        <span className="block truncate" title={member.email}>
          <bdi dir="ltr">{member.email}</bdi>
        </span>
      }
      actions={
        <>
          {member.status === "active" ? null : (
            <Badge variant={memberStatusVariants[member.status] ?? "outline"}>
              {t(
                memberStatusLabels[member.status] ??
                  "settings.team.business.unknown"
              )}
            </Badge>
          )}
          {current ? (
            // A role menu like a select: choosing another role opens the
            // reviewed role change with that role already picked.
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    aria-label={t("settings.team.business.changeRoleFor", {
                      name,
                      role: t(jobLabel(role)),
                    })}
                  />
                }
              >
                {t(jobLabel(role))}
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  data-icon="inline-end"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuRadioGroup
                  value={role}
                  onValueChange={(next) => {
                    if (!isJob(next) || next === role) return
                    choose({
                      kind: "member",
                      member,
                      intent: "role",
                      role: next,
                    })
                  }}
                >
                  {jobChoices(features, role).map((job) => (
                    <DropdownMenuRadioItem key={job} value={job}>
                      {t(jobLabel(job))}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="text-sm text-muted-foreground">
              {t(jobLabel(role))}
            </span>
          )}
          <DropdownMenu>
            <RowMenuTrigger
              label={t("settings.team.actions.menuFor", {
                username: member.email,
              })}
              disabled={disabled}
              triggerRef={trigger}
            />
            <DropdownMenuContent align="end" className="w-56">
              {current ? (
                <>
                  {member.status === "active" ? (
                    // The server only adjusts active members' permissions.
                    <DropdownMenuItem
                      onClick={() => choose({ kind: "permissions", member })}
                    >
                      <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
                      {t("settings.team.menu.permissions")}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onClick={() =>
                      choose({ kind: "member", member, intent: "role" })
                    }
                  >
                    <HugeiconsIcon icon={UserEdit01Icon} aria-hidden="true" />
                    {t("settings.team.menu.changeRole")}
                  </DropdownMenuItem>
                </>
              ) : null}
              {member.status === "active" ? (
                <DropdownMenuItem
                  onClick={() =>
                    choose({ kind: "member", member, intent: "suspend" })
                  }
                >
                  <HugeiconsIcon icon={UserBlock01Icon} aria-hidden="true" />
                  {t("settings.team.menu.suspend")}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onClick={() =>
                    choose({ kind: "member", member, intent: "reactivate" })
                  }
                >
                  <HugeiconsIcon icon={UserCheck01Icon} aria-hidden="true" />
                  {t("settings.team.menu.reactivate")}
                </DropdownMenuItem>
              )}
              {current ? (
                <>
                  <DropdownMenuSeparator />
                  {isSelf && member.status === "active" ? (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => choose({ kind: "leave", member })}
                    >
                      <HugeiconsIcon icon={Logout01Icon} aria-hidden="true" />
                      {t("settings.team.menu.leave")}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() =>
                      choose({ kind: "member", member, intent: "remove" })
                    }
                  >
                    <HugeiconsIcon icon={UserRemove01Icon} aria-hidden="true" />
                    {t("settings.team.menu.remove")}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}

function InvitationRow({
  invitation,
  disabled,
  onSelect,
}: {
  invitation: BusinessInvitation
  disabled: boolean
  onSelect: (selection: Selection, trigger: HTMLButtonElement | null) => void
}) {
  const t = useT()
  const trigger = useRef<HTMLButtonElement | null>(null)
  return (
    <SettingsListItem
      media={<PersonAvatar name={invitation.email} />}
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate" title={invitation.email}>
            <bdi dir="ltr">{invitation.email}</bdi>
          </span>
          <Badge variant="warning">{t("settings.team.business.invited")}</Badge>
        </span>
      }
      description={t("settings.team.list.invited", {
        date: formatShop(invitation.expires_at),
      })}
      actions={
        <>
          <span className="text-sm text-muted-foreground">
            {t(jobLabel(jobOf(invitation)))}
          </span>
          <DropdownMenu>
            <RowMenuTrigger
              label={t("settings.team.actions.menuFor", {
                username: invitation.email,
              })}
              disabled={disabled}
              triggerRef={trigger}
            />
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                onClick={() =>
                  onSelect({ kind: "resend", invitation }, trigger.current)
                }
              >
                <HugeiconsIcon icon={MailSend01Icon} aria-hidden="true" />
                {t("settings.team.menu.resend")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() =>
                  onSelect({ kind: "revoke", invitation }, trigger.current)
                }
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                {t("settings.team.menu.cancelInvitation")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}

function changeTitleKey(selection: ChangeSelection): MessageKey {
  switch (selection.kind) {
    case "invite":
      return "settings.team.business.invite"
    case "leave":
      return "settings.team.business.leave"
    case "resend":
      return "settings.team.sheet.resendTitle"
    case "revoke":
      return "settings.team.sheet.revokeTitle"
    case "member":
      return selection.intent === "role"
        ? "settings.team.sheet.roleTitle"
        : selection.intent === "suspend"
          ? "settings.team.sheet.suspendTitle"
          : selection.intent === "reactivate"
            ? "settings.team.sheet.reactivateTitle"
            : "settings.team.sheet.removeTitle"
  }
}

function changeHintKey(selection: ChangeSelection): MessageKey | null {
  switch (selection.kind) {
    case "invite":
      return null
    case "leave":
      return "settings.team.change.hint.leave"
    case "resend":
      return "settings.team.change.hint.resend"
    case "revoke":
      return "settings.team.change.hint.revoke"
    case "member":
      return selection.intent === "role"
        ? "settings.team.change.hint.member"
        : selection.intent === "suspend"
          ? "settings.team.change.hint.suspend"
          : selection.intent === "reactivate"
            ? "settings.team.change.hint.reactivate"
            : "settings.team.change.hint.remove"
  }
}

function submitKey(selection: ChangeSelection): MessageKey {
  switch (selection.kind) {
    case "invite":
      return "settings.team.change.send"
    case "leave":
      return "settings.team.business.leave"
    case "resend":
      return "settings.team.sheet.resendTitle"
    case "revoke":
      return "settings.team.sheet.revokeTitle"
    case "member":
      return selection.intent === "role"
        ? "settings.team.change.submit.role"
        : selection.intent === "suspend"
          ? "settings.team.change.submit.suspend"
          : selection.intent === "reactivate"
            ? "settings.team.change.submit.reactivate"
            : "settings.team.change.submit.remove"
  }
}

function TeamChangeSheet({
  open,
  selection,
  change,
  reload,
  onSaved,
  onCancel,
  onTaskStateChange,
  registerReload,
  returnFocusRef,
}: {
  open: boolean
  selection: ChangeSelection
  change: ReturnType<typeof businessAccessClient>["change"]
  reload: () => Promise<BusinessTeam>
  onSaved: (kind: TeamCommand["kind"]) => Promise<void>
  onCancel: () => void
  onTaskStateChange: (state: TeamTaskState) => void
  registerReload: (reload: (() => Promise<void>) | null) => void
  returnFocusRef: RefObject<HTMLButtonElement | null>
}) {
  const t = useT()
  const formId = useId()
  const [mountedEpoch] = useState(() => sessionRuntime.getSnapshot().epoch)
  const [currentSelection, setCurrentSelection] = useState(selection)
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<Job>(
    selection.kind === "member"
      ? (selection.role ?? jobOf(selection.member))
      : "cashier"
  )
  const features = useShop().features
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [reviewRequired, setReviewRequired] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [reviewMessage, setReviewMessage] = useState("")
  const [discardOpen, setDiscardOpen] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState<TeamCommand | null>(null)
  const attemptRef = useRef<TeamCommand | null>(null)
  const uncertain = useRef(false)
  const dirty = useRef(false)
  const lock = useRef(false)
  const reviewLock = useRef(false)
  const active = useRef(true)
  const isCurrent = useCallback(
    () => active.current && sessionRuntime.getSnapshot().epoch === mountedEpoch,
    [mountedEpoch]
  )
  function reportTask() {
    if (!isCurrent()) return
    onTaskStateChange({
      dirty: dirty.current,
      locked: lock.current || uncertain.current,
    })
  }
  function markDirty() {
    dirty.current = true
    reportTask()
  }
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const refreshReview = useCallback(async () => {
    if (!isCurrent() || lock.current || uncertain.current) return
    lock.current = true
    onTaskStateChange({ dirty: dirty.current, locked: true })
    setRefreshing(true)
    try {
      const fresh = await reload()
      if (!isCurrent()) return
      if (
        !isRecord(fresh) ||
        !Array.isArray(fresh.members) ||
        !Array.isArray(fresh.invitations)
      )
        throw new Error(t("settings.team.change.badTeam"))
      let next: ChangeSelection = currentSelection
      if (
        currentSelection.kind === "member" ||
        currentSelection.kind === "leave"
      ) {
        const member = fresh.members.find(
          (row) =>
            validMember(row) &&
            row.identity_id === currentSelection.member.identity_id
        )
        if (
          !member ||
          (currentSelection.kind === "leave" && member.status !== "active")
        )
          throw new Error(t("settings.team.change.memberUnavailable"))
        next =
          currentSelection.kind === "member"
            ? { kind: "member", member, intent: currentSelection.intent }
            : { kind: "leave", member }
      } else if (
        currentSelection.kind === "resend" ||
        currentSelection.kind === "revoke"
      ) {
        const invitation = fresh.invitations.find(
          (row) =>
            validInvitation(row) &&
            row.invitation_id === currentSelection.invitation.invitation_id
        )
        if (!invitation || invitation.status !== "pending")
          throw new Error(t("settings.team.change.invitationUnavailable"))
        next = { kind: currentSelection.kind, invitation }
      }
      setCurrentSelection(next)
      reviewLock.current = false
      setReviewRequired(false)
      setRefreshFailed(false)
      setError(null)
      setReviewMessage(t("settings.team.change.loaded"))
    } catch (failure) {
      if (isCurrent()) {
        setError(failure)
        setRefreshFailed(true)
        reviewLock.current = true
        setReviewRequired(true)
      }
    } finally {
      lock.current = false
      if (isCurrent()) {
        setRefreshing(false)
        onTaskStateChange({ dirty: dirty.current, locked: uncertain.current })
      }
    }
  }, [currentSelection, reload, onTaskStateChange, isCurrent, t])
  useEffect(() => {
    if (!open) return
    registerReload(refreshReview)
    return () => registerReload(null)
  }, [open, refreshReview, registerReload])
  const name =
    selection.kind === "invite"
      ? t("settings.team.business.invite")
      : selection.kind === "member"
        ? t(
            selection.intent === "role"
              ? "settings.team.sheet.roleFor"
              : selection.intent === "suspend"
                ? "settings.team.sheet.suspendFor"
                : selection.intent === "reactivate"
                  ? "settings.team.sheet.reactivateFor"
                  : "settings.team.sheet.removeFor",
            { email: selection.member.email }
          )
        : selection.kind === "leave"
          ? t("settings.team.business.leave")
          : t(
              selection.kind === "resend"
                ? "settings.team.business.resendTo"
                : "settings.team.business.cancelTo",
              { email: selection.invitation.email }
            )
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!isCurrent() || lock.current || reviewLock.current) return
    if (currentSelection.kind === "member" && !attemptRef.current) {
      const target =
        currentSelection.intent === "role"
          ? null
          : INTENT_STATUS[currentSelection.intent]
      if (target === null && role === jobOf(currentSelection.member)) {
        setError(new Error(t("settings.team.change.sameRole")))
        return
      }
      if (target !== null && target === currentSelection.member.status) {
        setError(new Error(t("settings.team.change.sameStatus")))
        return
      }
    }
    let command = attemptRef.current
    if (!command) {
      const key = newIdempotencyKey("team")
      if (currentSelection.kind === "invite")
        command = {
          kind: "invite",
          email: email.trim(),
          role: jobBusinessRole(role),
          job: role,
          idempotency_key: key,
        }
      else if (currentSelection.kind === "member") {
        const job =
          currentSelection.intent === "role"
            ? role
            : jobOf(currentSelection.member)
        command = {
          kind: "member",
          identity_id: currentSelection.member.identity_id,
          role: jobBusinessRole(job),
          job,
          status:
            currentSelection.intent === "role"
              ? currentSelection.member.status
              : INTENT_STATUS[currentSelection.intent],
          expected_membership_version:
            currentSelection.member.membership_version,
          idempotency_key: key,
        }
      } else if (currentSelection.kind === "leave")
        command = {
          kind: "leave",
          expected_membership_version:
            currentSelection.member.membership_version,
          idempotency_key: key,
        }
      else
        command = {
          kind: currentSelection.kind,
          invitation_id: currentSelection.invitation.invitation_id,
          expected_version: currentSelection.invitation.version,
          idempotency_key: key,
        }
    }
    lock.current = true
    reportTask()
    setPending(true)
    setError(null)
    setReviewMessage("")
    command = Object.freeze(command)
    attemptRef.current = command
    setAttempt(command)
    try {
      const result: unknown = await change(command, password)
      if (!isCurrent()) return
      if (!confirmedOutcome(result, command, currentSelection))
        throw new Error(t("settings.team.uncertainOutcome"))
      uncertain.current = false
      dirty.current = false
      await onSaved(command.kind)
    } catch (failure) {
      if (isCurrent()) {
        setError(failure)
        if (
          !uncertain.current &&
          isDefiniteRejection(failure, { 409: ["last_active_admin"] })
        ) {
          attemptRef.current = null
          setAttempt(null)
          if (
            failure instanceof ApiRequestError &&
            (failure.code === "version_conflict" ||
              failure.code === "not_found" ||
              (failure.code === "conflict" &&
                (command.kind === "resend" || command.kind === "revoke")))
          ) {
            reviewLock.current = true
            setReviewRequired(true)
          }
        } else uncertain.current = true
      }
    } finally {
      lock.current = false
      if (isCurrent()) {
        setPending(false)
        setPassword("")
        setVisible(false)
        reportTask()
      }
    }
  }
  function closeReview() {
    if (!isCurrent() || lock.current || uncertain.current) return
    if (dirty.current) setDiscardOpen(true)
    else onCancel()
  }
  const editable = !(pending || refreshing || Boolean(attempt))
  const shownMember =
    currentSelection.kind === "member" || currentSelection.kind === "leave"
      ? currentSelection.member
      : null
  const hintKey = changeHintKey(selection)
  const destructive =
    selection.kind === "revoke" ||
    selection.kind === "leave" ||
    (selection.kind === "member" && selection.intent === "remove")
  return (
    <>
      <TeamTaskSheet
        open={open}
        title={t(changeTitleKey(selection))}
        description={hintKey ? t(hintKey) : undefined}
        locked={!editable}
        onRequestClose={closeReview}
        returnFocusRef={returnFocusRef}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!editable}
              onClick={closeReview}
            >
              {t("settings.team.change.close")}
            </Button>
            <Button
              type="submit"
              form={formId}
              variant={destructive ? "destructive" : "default"}
              disabled={pending || refreshing || reviewRequired}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {reviewRequired
                ? t("settings.team.change.reviewRequired")
                : pending
                  ? t("settings.team.change.saving")
                  : attempt && error
                    ? t("settings.team.change.tryAgain")
                    : t(submitKey(selection))}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
          aria-label={name}
        >
          {shownMember ? (
            <PersonSummary
              name={memberName(shownMember)}
              email={shownMember.email}
              role={jobOf(shownMember)}
            />
          ) : selection.kind === "resend" || selection.kind === "revoke" ? (
            <PersonSummary
              name={selection.invitation.email}
              role={jobOf(selection.invitation)}
            />
          ) : null}
          <FieldGroup density="form-compact">
            {selection.kind === "invite" ? (
              <Field>
                <FieldLabel htmlFor="member-email">
                  {t("settings.team.change.email")}
                </FieldLabel>
                <Input
                  id="member-email"
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  disabled={!editable}
                  onChange={(event) => {
                    if (!isCurrent() || lock.current || attemptRef.current)
                      return
                    markDirty()
                    setEmail(event.target.value)
                  }}
                />
              </Field>
            ) : null}
            {selection.kind === "invite" ||
            (selection.kind === "member" && selection.intent === "role") ? (
              <RoleChoice
                id="member-role"
                value={role}
                options={jobChoices(
                  features,
                  shownMember ? jobOf(shownMember) : undefined
                )}
                disabled={!editable}
                onChange={(next) => {
                  if (!isCurrent() || lock.current || attemptRef.current) return
                  markDirty()
                  setRole(next)
                }}
                description={
                  selection.kind === "member" ? (
                    <>
                      <span className="block">
                        {t("settings.team.change.roleHelp")}
                      </span>
                      <span className="block">
                        {t("settings.team.change.hint.roleReset")}
                      </span>
                    </>
                  ) : (
                    t("settings.team.change.roleHelp")
                  )
                }
              />
            ) : null}
            <Field>
              <FieldLabel htmlFor="team-current-password">
                {t("settings.team.change.currentPassword")}
              </FieldLabel>
              <AccountPasswordInput
                id="team-current-password"
                autoComplete="current-password"
                required
                maxLength={256}
                value={password}
                disabled={pending || refreshing || reviewRequired}
                visible={visible}
                onVisibilityChange={(next) => {
                  if (isCurrent() && !lock.current) setVisible(next)
                }}
                onChange={(event) => {
                  if (!isCurrent() || lock.current) return
                  markDirty()
                  setPassword(event.target.value)
                }}
              />
            </Field>
          </FieldGroup>
          {error ? (
            <ErrorAlert
              error={error}
              title={t("settings.team.change.errorTitle")}
              onRetry={refreshFailed ? () => void refreshReview() : undefined}
              isRetrying={refreshing}
              retryLabel={t("settings.team.change.reload")}
              recovery={
                reviewRequired && !refreshFailed
                  ? t("settings.team.change.conflict")
                  : undefined
              }
            />
          ) : null}
          {attempt && error ? (
            <p role="status" className="text-sm">
              {t("settings.team.change.retryNote")}
            </p>
          ) : null}
          {reviewMessage ? (
            <p role="status" className="text-sm">
              {reviewMessage}
            </p>
          ) : null}
          {reviewRequired && !refreshFailed ? (
            <Button
              type="button"
              variant="outline"
              disabled={refreshing}
              onClick={() => void refreshReview()}
            >
              {refreshing
                ? t("settings.team.change.reloading")
                : t("settings.team.change.reloadReview")}
            </Button>
          ) : null}
        </form>
      </TeamTaskSheet>
      <TeamDiscardDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        onDiscard={() => {
          if (!isCurrent() || lock.current || uncertain.current) return
          setDiscardOpen(false)
          dirty.current = false
          onCancel()
        }}
      />
    </>
  )
}

/** The plan's people limit, shown only when the plan sets one. */
function PeopleLimit({ limit }: { limit: PlanLimitUse | undefined }) {
  const t = useT()
  if (!limit || limit.allowed === null) return null
  const values = { used: limit.used, allowed: limit.allowed }
  return (
    <p className="pt-3 text-sm text-muted-foreground">
      {limit.used >= limit.allowed
        ? t("settings.team.business.seatsFull", values)
        : t("settings.team.business.seats", values)}
    </p>
  )
}
