import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog"
import { Spinner } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  BusinessScopeController,
  BusinessScopeChangedError,
} from "@/lib/business-scope"
import {
  businessAccessClient,
  type BusinessTeam,
  type BusinessMember,
  type BusinessInvitation,
  type BusinessRole,
  type MemberStatus,
  type TeamCommand,
} from "@/lib/business-access"
import { formatQatar } from "@/lib/qatar"
import { sessionRuntime } from "@/lib/session-runtime"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { newIdempotencyKey } from "@/lib/idempotency"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"

type Selection =
  | { kind: "invite" }
  | { kind: "member"; member: BusinessMember }
  | { kind: "leave"; member: BusinessMember }
  | { kind: "resend"; invitation: BusinessInvitation }
  | { kind: "revoke"; invitation: BusinessInvitation }
const roles: BusinessRole[] = ["admin", "accountant", "cashier"]
const roleLabels: Record<BusinessRole, string> = {
  admin: "Owner",
  accountant: "Accountant",
  cashier: "Cashier",
}

export type TeamTaskState = Readonly<{ dirty: boolean; locked: boolean }>
const memberStatusLabels: Record<string, string> = {
  active: "Active",
  suspended: "Suspended",
  revoked: "Access removed",
}
const invitationStatusLabels: Record<string, string> = {
  pending: "Waiting to accept",
  accepted: "Accepted",
  revoked: "Cancelled",
  expired: "Expired",
}
const idleTask: TeamTaskState = { dirty: false, locked: false }

export function TeamDiscardDialog({
  open,
  onOpenChange,
  onDiscard,
  finalFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onDiscard: () => void
  finalFocus?: ComponentProps<typeof AlertDialogContent>["finalFocus"]
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard team changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your proposed team changes have not been saved.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            Discard changes
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}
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
    record(value) &&
    validIdentity(value.identity_id) &&
    typeof value.email === "string" &&
    typeof value.display_name === "string" &&
    roles.includes(value.role as BusinessRole) &&
    ["active", "suspended", "revoked"].includes(String(value.status)) &&
    validVersion(value.membership_version)
  )
}
function validInvitation(value: unknown): value is BusinessInvitation {
  return (
    record(value) &&
    validIdentity(value.invitation_id) &&
    typeof value.email === "string" &&
    roles.includes(value.role as BusinessRole) &&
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
  selection: Selection
): boolean {
  if (command.kind === "member" || command.kind === "leave") {
    if (!validMember(value)) return false
    if (command.kind === "member")
      return (
        value.identity_id === command.identity_id &&
        value.role === command.role &&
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
      value.role === command.role &&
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

/** Mounted with a business/staff key so changing authority discards the editor. */
export function BusinessTeamSection({
  businessId,
  staffId,
  currentEmail,
  canManage,
  onTaskStateChange,
}: {
  businessId: string
  staffId: string
  currentEmail: string | null
  canManage: boolean
  onTaskStateChange?: (state: TeamTaskState) => void
}) {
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
  const [message, setMessage] = useState("")
  const lastTrigger = useRef<HTMLButtonElement | null>(null)
  const inviteTrigger = useRef<HTMLButtonElement | null>(null)
  function openReview(next: Selection, trigger: HTMLButtonElement) {
    if (!isCurrent()) return
    lastTrigger.current = trigger
    setSelection(next)
  }
  function restoreFocus() {
    requestAnimationFrame(() => {
      if (!isCurrent()) return
      const target = lastTrigger.current?.isConnected
        ? lastTrigger.current
        : inviteTrigger.current
      target?.focus()
    })
  }
  function closeReview() {
    if (!isCurrent() || task.current.locked) return
    reportTask(idleTask)
    setSelection(null)
    restoreFocus()
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="business-team-heading"
    >
      <SectionHeader
        id="business-team-heading"
        title="Team"
        description="Staff and invitations for this shop."
        action={
          canManage ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (!isCurrent() || task.current.locked) return
                  if (reloadReview.current) void reloadReview.current()
                  else void team.refetch()
                }}
                disabled={team.isFetching || taskState.locked}
              >
                Reload team
              </Button>
              {!selection ? (
                <Button
                  ref={inviteTrigger}
                  onClick={(event) =>
                    openReview({ kind: "invite" }, event.currentTarget)
                  }
                >
                  Invite staff member
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {!canManage ? (
        <SettingsPermissionNotice>
          Only an owner can view and manage this team.
        </SettingsPermissionNotice>
      ) : (
        <>
          {message ? (
            <p role="status" className="text-sm">
              {message}
            </p>
          ) : null}
          {selection ? (
            <TeamChangeForm
              key={JSON.stringify(selection)}
              selection={selection}
              change={client.change}
              reload={async () => {
                mountedAuthority.assertCurrent()
                const result = await team.refetch()
                mountedAuthority.assertCurrent()
                if (!isCurrent()) throw new BusinessScopeChangedError()
                if (result.error) throw result.error
                if (!result.data)
                  throw new Error(
                    "The current team could not be loaded. Reload and try again."
                  )
                return result.data
              }}
              onTaskStateChange={reportTask}
              registerReload={registerReload}
              onCancel={closeReview}
              onSaved={async (kind) => {
                if (!isCurrent()) return
                reportTask(idleTask)
                setSelection(null)
                setMessage(
                  kind === "invite" || kind === "resend"
                    ? "Invitation saved. The email is sent separately."
                    : kind === "leave"
                      ? "You left this shop. Sign in again to continue."
                      : "Access updated. That person is logged out everywhere."
                )
                await team.refetch()
                if (isCurrent()) restoreFocus()
              }}
            />
          ) : null}
          <QueryGate
            isPending={team.isPending}
            error={team.error}
            errorTitle="Team is unavailable"
            onRetry={() => void team.refetch()}
            isRetrying={team.isFetching}
          >
            {team.data ? (
              <>
                <RecordPanel>
                  <ul className="divide-y" aria-label="Team members">
                    {team.data.members.length === 0 ? (
                      <li className="p-4 text-sm text-muted-foreground">
                        No staff were returned.
                      </li>
                    ) : (
                      team.data.members.map((member) => (
                        <li
                          key={member.identity_id}
                          className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3"
                        >
                          <div className="min-w-0 text-sm">
                            <p className="font-medium" dir="auto">
                              {member.display_name || member.email}
                            </p>
                            <p className="break-all text-muted-foreground">
                              <bdi dir="ltr">{member.email}</bdi>
                            </p>
                            <p>
                              {roleLabels[member.role]} ·{" "}
                              {memberStatusLabels[member.status] ?? "Unknown"}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={Boolean(selection)}
                              aria-label={`Change access for ${member.email}`}
                              onClick={(event) =>
                                openReview(
                                  { kind: "member", member },
                                  event.currentTarget
                                )
                              }
                            >
                              Change access
                            </Button>
                            {currentEmail?.toLowerCase() ===
                              member.email.toLowerCase() &&
                            member.status === "active" ? (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={Boolean(selection)}
                                onClick={(event) =>
                                  openReview(
                                    { kind: "leave", member },
                                    event.currentTarget
                                  )
                                }
                              >
                                Leave shop
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </RecordPanel>
                <h3 className="font-medium">Invitations</h3>
                <RecordPanel>
                  <ul className="divide-y" aria-label="Invitations">
                    {team.data.invitations.length === 0 ? (
                      <li className="p-4 text-sm text-muted-foreground">
                        No invitations yet. Invite a staff member to give them
                        access.
                      </li>
                    ) : (
                      team.data.invitations.map((invitation) => (
                        <li
                          key={invitation.invitation_id}
                          className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3"
                        >
                          <div className="min-w-0 text-sm">
                            <p className="font-medium break-all">
                              <bdi dir="ltr">{invitation.email}</bdi>
                            </p>
                            <p>
                              {roleLabels[invitation.role]} ·{" "}
                              {invitationStatusLabels[invitation.status] ??
                                "Unknown"}
                            </p>
                            <p className="text-muted-foreground">
                              Expires {formatQatar(invitation.expires_at)}
                            </p>
                          </div>
                          {invitation.status === "pending" ? (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={Boolean(selection)}
                                aria-label={`Resend invitation to ${invitation.email}`}
                                onClick={(event) =>
                                  openReview(
                                    { kind: "resend", invitation },
                                    event.currentTarget
                                  )
                                }
                              >
                                Resend
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={Boolean(selection)}
                                aria-label={`Cancel invitation to ${invitation.email}`}
                                onClick={(event) =>
                                  openReview(
                                    { kind: "revoke", invitation },
                                    event.currentTarget
                                  )
                                }
                              >
                                Cancel invitation
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      ))
                    )}
                  </ul>
                </RecordPanel>
              </>
            ) : null}
          </QueryGate>
        </>
      )}
    </section>
  )
}

function TeamChangeForm({
  selection,
  change,
  reload,
  onSaved,
  onCancel,
  onTaskStateChange,
  registerReload,
}: {
  selection: Selection
  change: ReturnType<typeof businessAccessClient>["change"]
  reload: () => Promise<BusinessTeam>
  onSaved: (kind: TeamCommand["kind"]) => Promise<void>
  onCancel: () => void
  onTaskStateChange: (state: TeamTaskState) => void
  registerReload: (reload: (() => Promise<void>) | null) => void
}) {
  const [mountedEpoch] = useState(() => sessionRuntime.getSnapshot().epoch)
  const [currentSelection, setCurrentSelection] = useState(selection)
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<BusinessRole>(
    selection.kind === "member" ? selection.member.role : "cashier"
  )
  const [status, setStatus] = useState<MemberStatus>(
    selection.kind === "member" ? selection.member.status : "active"
  )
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
  const form = useRef<HTMLFormElement>(null)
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
    form.current?.querySelector<HTMLInputElement>("input")?.focus()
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
        !record(fresh) ||
        !Array.isArray(fresh.members) ||
        !Array.isArray(fresh.invitations)
      )
        throw new Error(
          "The team could not be loaded properly. Reload and try again."
        )
      let next: Selection = currentSelection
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
          throw new Error(
            "This staff member is unavailable for this change. Reload and try again, or close this review."
          )
        next = { kind: currentSelection.kind, member }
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
          throw new Error(
            "This invitation is missing or is no longer pending. Reload and try again, or close this review."
          )
        next = { kind: currentSelection.kind, invitation }
      }
      setCurrentSelection(next)
      reviewLock.current = false
      setReviewRequired(false)
      setRefreshFailed(false)
      setError(null)
      setReviewMessage(
        "Current access loaded. Check your change and confirm it; nothing has been sent yet."
      )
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
  }, [currentSelection, reload, onTaskStateChange, isCurrent])
  useEffect(() => {
    registerReload(refreshReview)
    return () => registerReload(null)
  }, [refreshReview, registerReload])
  const name =
    selection.kind === "invite"
      ? "Invite staff member"
      : selection.kind === "member"
        ? `Change access for ${selection.member.email}`
        : selection.kind === "leave"
          ? "Leave shop"
          : `${selection.kind === "resend" ? "Resend" : "Cancel"} invitation to ${selection.invitation.email}`
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!isCurrent() || lock.current || reviewLock.current) return
    if (
      currentSelection.kind === "member" &&
      !attemptRef.current &&
      role === currentSelection.member.role &&
      status === currentSelection.member.status
    ) {
      setError(new Error("Choose a different role or access status."))
      return
    }
    let command = attemptRef.current
    if (!command) {
      const key = newIdempotencyKey("team")
      if (currentSelection.kind === "invite")
        command = {
          kind: "invite",
          email: email.trim(),
          role,
          idempotency_key: key,
        }
      else if (currentSelection.kind === "member")
        command = {
          kind: "member",
          identity_id: currentSelection.member.identity_id,
          role,
          status,
          expected_membership_version:
            currentSelection.member.membership_version,
          idempotency_key: key,
        }
      else if (currentSelection.kind === "leave")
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
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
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
  return (
    <form
      ref={form}
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
      aria-label={name}
    >
      <h3 className="font-medium">
        {selection.kind === "member" ? (
          <>
            Change access for <bdi dir="ltr">{selection.member.email}</bdi>
          </>
        ) : selection.kind === "resend" || selection.kind === "revoke" ? (
          <>
            {selection.kind === "resend" ? "Resend" : "Cancel"} invitation to{" "}
            <bdi dir="ltr">{selection.invitation.email}</bdi>
          </>
        ) : (
          name
        )}
      </h3>
      <p className="text-sm text-muted-foreground">
        {selection.kind === "invite" || selection.kind === "resend"
          ? selection.kind === "invite"
            ? "The recipient must accept before joining with the selected role."
            : "Resending invalidates the previous link. The recipient must accept the new invitation before joining."
          : selection.kind === "revoke"
            ? "The invitation link will stop working."
            : "Changing a role or access logs that person out. The shop must keep at least one active owner."}
      </p>
      <FieldGroup density="form-compact">
        {selection.kind === "invite" ? (
          <Field>
            <FieldLabel htmlFor="member-email">Email address</FieldLabel>
            <Input
              id="member-email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              disabled={pending || refreshing || Boolean(attempt)}
              onChange={(event) => {
                if (!isCurrent() || lock.current || attemptRef.current) return
                markDirty()
                setEmail(event.target.value)
              }}
            />
          </Field>
        ) : null}
        {selection.kind === "invite" || selection.kind === "member" ? (
          <Field>
            <FieldLabel htmlFor="member-role">Role</FieldLabel>
            <NativeSelect
              id="member-role"
              value={role}
              disabled={pending || refreshing || Boolean(attempt)}
              onChange={(event) => {
                if (!isCurrent() || lock.current || attemptRef.current) return
                markDirty()
                const next = event.target.value
                if (roles.includes(next as BusinessRole))
                  setRole(next as BusinessRole)
              }}
            >
              {roles.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {roleLabels[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>
              Owners have equal rights and can manage shop settings and team
              access.
            </FieldDescription>
          </Field>
        ) : null}
        {selection.kind === "member" ? (
          <Field>
            <FieldLabel htmlFor="member-status">Access status</FieldLabel>
            <NativeSelect
              id="member-status"
              value={status}
              disabled={pending || refreshing || Boolean(attempt)}
              onChange={(event) => {
                if (!isCurrent() || lock.current || attemptRef.current) return
                markDirty()
                const next = event.target.value
                if (
                  next === "active" ||
                  next === "suspended" ||
                  next === "revoked"
                )
                  setStatus(next)
              }}
            >
              <NativeSelectOption value="active">Active</NativeSelectOption>
              <NativeSelectOption value="suspended">
                Suspended
              </NativeSelectOption>
              <NativeSelectOption value="revoked">
                Access removed
              </NativeSelectOption>
            </NativeSelect>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="team-current-password">
            Your current password
          </FieldLabel>
          <AccountPasswordInput
            id="team-current-password"
            autoComplete="current-password"
            required
            maxLength={200}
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
          title="We couldn’t confirm the team change"
          onRetry={refreshFailed ? () => void refreshReview() : undefined}
          isRetrying={refreshing}
          retryLabel="Reload"
          recovery={
            reviewRequired && !refreshFailed
              ? "Someone else changed the team. Reload to see the latest, then check your change."
              : undefined
          }
        />
      ) : null}
      {attempt && error ? (
        <p role="status" className="text-sm">
          Trying again sends the same change once. Enter your password to
          confirm.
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
          {refreshing ? "Reloading team" : "Reload and review"}
        </Button>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={pending || refreshing || reviewRequired}
        >
          {pending ? <Spinner data-icon="inline-start" /> : null}
          {reviewRequired
            ? "Review required"
            : pending
              ? "Saving"
              : attempt && error
                ? "Try again"
                : selection.kind === "invite"
                  ? "Send invitation"
                  : "Confirm change"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending || refreshing || Boolean(attempt)}
          onClick={closeReview}
        >
          Close review
        </Button>
      </div>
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
    </form>
  )
}
